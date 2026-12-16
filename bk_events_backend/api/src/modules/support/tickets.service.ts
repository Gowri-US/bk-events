import { Injectable } from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import { AppError } from '../../common/errors/app-error.js';
import { actorTypeOf, AuditService } from '../../infra/audit/audit.service.js';
import { PrismaService } from '../../infra/prisma/prisma.service.js';
import { StorageService } from '../../infra/storage/storage.service.js';
import type { Prisma } from '../../generated/prisma/client.js';
import type { ActorType, TicketCategory, TicketPriority, TicketStatus } from '../../generated/prisma/enums.js';
import type { AuthUser } from '../auth/auth.types.js';
import { MediaService } from '../media/media.service.js';

type Tx = Prisma.TransactionClient;

/** First-response SLA by priority (docs/06 §10.8: disputes answered within 24 h). */
export const SLA_HOURS: Record<TicketPriority, number> = { URGENT: 4, HIGH: 8, MEDIUM: 24, LOW: 48 };
export const REOPEN_DAYS = 7;

/** Money problems and events in the next 3 days jump the queue. */
export function autoPriority(category: TicketCategory, eventStartsAt: Date | null, now = new Date()): TicketPriority {
  const soon = eventStartsAt && eventStartsAt.getTime() - now.getTime() < 3 * 86_400_000 && eventStartsAt.getTime() > now.getTime() - 86_400_000;
  if (soon) return 'URGENT';
  if (category === 'PAYMENT' || category === 'REFUND') return 'HIGH';
  if (category === 'BOOKING') return 'MEDIUM';
  return 'LOW';
}

export function ticketCode(now = new Date()): string {
  const yymm = `${String(now.getUTCFullYear()).slice(2)}${String(now.getUTCMonth() + 1).padStart(2, '0')}`;
  return `TKT-${yymm}-${randomBytes(4).toString('hex').toUpperCase()}`;
}

export interface OpenTicketInput {
  category: TicketCategory;
  subject: string;
  description: string;
  booking_id?: string;
  attachment_ids?: string[];
}

/** Support tickets (docs/03 A12, docs/05 A19). Openers see their own tickets without internal notes. */
@Injectable()
export class TicketsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly media: MediaService,
    private readonly storage: StorageService,
    private readonly audit: AuditService,
  ) {}

  /** `bookingScope` proves the opener may reference the booking (customer id or vendor id). */
  async open(user: AuthUser, input: OpenTicketInput, bookingScope: { customerId?: string; vendorId?: string }, tx?: Tx, priorityOverride?: TicketPriority) {
    const db = tx ?? this.prisma;
    let startsAt: Date | null = null;
    if (input.booking_id) {
      const b = await db.booking.findFirst({ where: { id: input.booking_id, ...bookingScope }, select: { startsAt: true } });
      if (!b) throw AppError.rule('Unknown booking', [{ field: 'booking_id', issue: 'not_found' }]);
      startsAt = b.startsAt;
    }
    const attachments = await this.attachments(user, input.attachment_ids);
    const priority = priorityOverride ?? autoPriority(input.category, startsAt);
    const t = await db.ticket.create({
      data: {
        code: ticketCode(),
        openedBy: user.userId,
        openerType: actorTypeOf(user),
        bookingId: input.booking_id ?? null,
        category: input.category,
        priority,
        subject: input.subject.trim(),
        slaDueAt: new Date(Date.now() + SLA_HOURS[priority] * 3_600_000),
        messages: { create: { authorId: user.userId, authorType: actorTypeOf(user), body: input.description.trim(), attachments: attachments as Prisma.InputJsonValue } },
      },
    });
    return { id: t.id, code: t.code, status: t.status, priority: t.priority, sla_due_at: t.slaDueAt };
  }

  async listMine(user: AuthUser, q: { status?: TicketStatus; cursor?: string; limit: number }) {
    const rows = await this.prisma.ticket.findMany({
      where: { openedBy: user.userId, ...(q.status && { status: q.status }) },
      orderBy: [{ updatedAt: 'desc' }, { id: 'asc' }],
      take: q.limit + 1,
      ...(q.cursor && { cursor: { id: q.cursor }, skip: 1 }),
    });
    const more = rows.length > q.limit;
    return {
      data: rows.slice(0, q.limit).map((t) => ({ id: t.id, code: t.code, subject: t.subject, category: t.category, status: t.status, booking_id: t.bookingId, updated_at: t.updatedAt })),
      page: { next_cursor: more ? rows[q.limit - 1].id : null, has_more: more },
    };
  }

  async detail(id: string, viewer: { userId?: string; admin?: boolean }) {
    const t = await this.prisma.ticket.findFirst({
      where: { id, ...(!viewer.admin && { openedBy: viewer.userId }) },
      include: {
        messages: { where: viewer.admin ? {} : { isInternal: false }, orderBy: { createdAt: 'asc' } },
        disputes: { select: { id: true, status: true, reasonCode: true, resolution: true, refundMinor: true } },
        opener: { select: { id: true, fullName: true, phone: true, email: true } },
      },
    });
    if (!t) throw AppError.notFound('Ticket');
    return {
      id: t.id,
      code: t.code,
      subject: t.subject,
      category: t.category,
      priority: t.priority,
      status: t.status,
      booking_id: t.bookingId,
      sla_due_at: t.slaDueAt,
      created_at: t.createdAt,
      ...(viewer.admin && { opener: { ...t.opener, type: t.openerType }, assignee_id: t.assigneeId }),
      dispute: t.disputes[0] ? { id: t.disputes[0].id, status: t.disputes[0].status, reason: t.disputes[0].reasonCode, resolution: t.disputes[0].resolution, refund_minor: t.disputes[0].refundMinor === null ? null : Number(t.disputes[0].refundMinor) } : null,
      messages: await Promise.all(
        t.messages.map(async (m) => ({
          id: m.id,
          from: m.authorType === 'ADMIN' || m.authorType === 'SYSTEM' ? 'support' : m.authorId === t.openedBy ? 'you' : m.authorType.toLowerCase(),
          body: m.body,
          internal: m.isInternal,
          attachments: await this.signed(m.attachments),
          at: m.createdAt,
        })),
      ),
    };
  }

  /** Opener follow-up. A RESOLVED ticket reopens within 7 days; CLOSED tickets need a new one. */
  async replyAsOpener(user: AuthUser, id: string, body: string, attachmentIds?: string[]) {
    const t = await this.prisma.ticket.findFirst({ where: { id, openedBy: user.userId } });
    if (!t) throw AppError.notFound('Ticket');
    if (t.status === 'CLOSED') throw AppError.rule('This ticket is closed. Please open a new one.');
    if (t.status === 'RESOLVED' && Date.now() - t.updatedAt.getTime() > REOPEN_DAYS * 86_400_000) throw AppError.rule('This ticket can no longer be reopened. Please open a new one.');
    const attachments = await this.attachments(user, attachmentIds);
    await this.prisma.$transaction([
      this.prisma.ticketMessage.create({ data: { ticketId: id, authorId: user.userId, authorType: actorTypeOf(user), body: body.trim(), attachments: attachments as Prisma.InputJsonValue } }),
      this.prisma.ticket.update({ where: { id }, data: { status: t.status === 'OPEN' ? 'OPEN' : 'IN_PROGRESS' } }),
    ]);
    return { id, status: t.status === 'OPEN' ? 'OPEN' : 'IN_PROGRESS' };
  }

  // ── Admin queue ──
  async listForAdmin(q: { status?: TicketStatus | 'ALL'; priority?: TicketPriority; assignee?: 'me' | 'unassigned'; overdue?: boolean; page: number; page_size: number }, me: AuthUser) {
    const where: Prisma.TicketWhereInput = {
      ...(q.status === 'ALL' ? {} : q.status ? { status: q.status } : { status: { notIn: ['RESOLVED', 'CLOSED'] } }),
      ...(q.priority && { priority: q.priority }),
      ...(q.assignee === 'me' && { assigneeId: me.userId }),
      ...(q.assignee === 'unassigned' && { assigneeId: null }),
      ...(q.overdue && { slaDueAt: { lt: new Date() } }),
    };
    const [total, rows] = await Promise.all([
      this.prisma.ticket.count({ where }),
      this.prisma.ticket.findMany({ where, orderBy: [{ slaDueAt: 'asc' }], skip: (q.page - 1) * q.page_size, take: q.page_size, include: { opener: { select: { fullName: true } } } }),
    ]);
    return {
      data: rows.map((t) => ({ id: t.id, code: t.code, subject: t.subject, category: t.category, priority: t.priority, status: t.status, opener: { name: t.opener.fullName, type: t.openerType }, assignee_id: t.assigneeId, sla_due_at: t.slaDueAt, overdue: !!t.slaDueAt && t.slaDueAt < new Date() && !['RESOLVED', 'CLOSED'].includes(t.status) })),
      page: { page: q.page, page_size: q.page_size, total },
    };
  }

  /** Support reply: public (opener notified) or internal note. Answering stops the first-response SLA clock. */
  async replyAsAdmin(actor: AuthUser, id: string, input: { body: string; internal?: boolean; status?: TicketStatus }, tx?: Tx) {
    const db = tx ?? this.prisma;
    const t = await db.ticket.findUnique({ where: { id } });
    if (!t) throw AppError.notFound('Ticket');
    const status = input.status ?? (input.internal ? t.status : 'PENDING_USER');
    await db.ticketMessage.create({ data: { ticketId: id, authorId: actor.userId, authorType: 'ADMIN', body: input.body.trim(), isInternal: !!input.internal } });
    await db.ticket.update({
      where: { id },
      data: { status, assigneeId: t.assigneeId ?? actor.userId, ...(!input.internal && { slaDueAt: null }) },
    });
    if (!input.internal) {
      await db.outboxEvent.create({ data: { aggregate: 'ticket', aggregateId: id, eventType: 'ticket.replied', payload: { status } } });
    }
    return { id, status };
  }


  /** Staff who can work tickets (an ADMIN-scope role holding support:manage) — the assignee picker. */
  async agents() {
    const users = await this.prisma.user.findMany({
      where: { status: 'ACTIVE', deletedAt: null, roles: { some: { role: { scope: 'ADMIN', permissions: { some: { permission: { key: 'support:manage' } } } } } } },
      select: { id: true, fullName: true, email: true },
      orderBy: { fullName: 'asc' },
      take: 200,
    });
    return users.map((u) => ({ id: u.id, name: u.fullName ?? u.email, email: u.email }));
  }
  async update(actor: AuthUser, id: string, input: { status?: TicketStatus; priority?: TicketPriority; assignee_id?: string | null }) {
    const t = await this.prisma.ticket.findUnique({ where: { id } });
    if (!t) throw AppError.notFound('Ticket');
    if (input.assignee_id && !(await this.agents()).some((a) => a.id === input.assignee_id)) {
      throw AppError.rule('Assignee must be active support staff', [{ field: 'assignee_id', issue: 'not_agent' }]);
    }
    if (input.status === 'RESOLVED' || input.status === 'CLOSED') {
      const open = await this.prisma.dispute.count({ where: { ticketId: id, status: { in: ['OPEN', 'UNDER_REVIEW'] } } });
      if (open) throw AppError.rule('Resolve the dispute on this ticket first');
    }
    await this.prisma.ticket.update({
      where: { id },
      data: {
        status: input.status,
        priority: input.priority,
        assigneeId: input.assignee_id,
        ...(input.priority && t.slaDueAt && { slaDueAt: new Date(t.createdAt.getTime() + SLA_HOURS[input.priority] * 3_600_000) }),
      },
    });
    await this.audit.record(actor, 'ticket.update', 'ticket', id, { before: { status: t.status, priority: t.priority, assignee: t.assigneeId }, after: input });
    if (input.status === 'RESOLVED') await this.prisma.outboxEvent.create({ data: { aggregate: 'ticket', aggregateId: id, eventType: 'ticket.resolved', payload: {} } });
    return { id, ...input };
  }

  private async attachments(user: AuthUser, ids?: string[]) {
    if (!ids?.length) return [];
    const files = await Promise.all(ids.map((mid) => this.media.requireReady(mid, user.userId, 'SUPPORT_ATTACHMENT')));
    return files.map((f) => ({ storage_key: f.storageKey, mime: f.mime }));
  }

  private async signed(raw: unknown) {
    const list = Array.isArray(raw) ? (raw as Array<{ storage_key: string; mime: string }>) : [];
    return Promise.all(list.map(async (a) => ({ mime: a.mime, url: await this.storage.presignGet('PRIVATE', a.storage_key, 600) })));
  }
}

export type { ActorType };
