import { HttpStatus, Injectable } from '@nestjs/common';
import { Subject } from 'rxjs';
import { AppError } from '../../common/errors/app-error.js';
import { PrismaService } from '../../infra/prisma/prisma.service.js';
import { StorageService } from '../../infra/storage/storage.service.js';
import type { Prisma } from '../../generated/prisma/client.js';
import type { MsgKind } from '../../generated/prisma/enums.js';
import type { AuthUser } from '../auth/auth.types.js';
import { MediaService } from '../media/media.service.js';
import type { VendorContext } from '../vendors/vendor-access.js';
import { listableVendor } from '../vendors/vendor-visibility.js';

export type Side = 'customer' | 'vendor';

/** Who is acting on a conversation: the customer, or a vendor team member (scoped by vendorId). */
export type ChatActor = { side: 'customer'; user: AuthUser } | { side: 'vendor'; user: AuthUser; vendor: VendorContext };

export interface ChatEvent {
  type: 'message:new' | 'message:read';
  conversationId: string;
  customerId: string;
  vendorId: string;
  payload: Record<string, unknown>;
}

const MASK = '[hidden]';
const PATTERNS: RegExp[] = [
  /\b(?:https?:\/\/|www\.)\S+/gi,
  /\b(?:wa\.me|t\.me|instagram\.com|facebook\.com)\/\S*/gi,
  /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi,
  // 10+ digits, optionally with +country code and spaces/dashes: mobiles (+91 98470 12345), landlines (0471 2345 6789).
  /(?<![\d+])\+?\d(?:[\s-]?\d){9,}(?!\d)/g,
];

/**
 * Anti-disintermediation (docs/01 R-14, docs/12 §17.3): before a confirmed booking exists between the pair,
 * phone numbers, emails and links are hidden so deals stay on-platform (and protected by refunds).
 */
export function maskContacts(text: string): { text: string; masked: boolean } {
  let out = text;
  for (const re of PATTERNS) out = out.replace(re, MASK);
  return { text: out, masked: out !== text };
}

/** Customer ↔ vendor messaging (docs/03 A12, docs/04 V18, docs/11 §16.8). */
@Injectable()
export class ChatService {
  /** Realtime fan-out (ChatGateway subscribes); durable side effects go through the outbox. */
  readonly events$ = new Subject<ChatEvent>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly media: MediaService,
    private readonly storage: StorageService,
  ) {}

  /** Customer starts (or reopens) the single thread with a vendor. */
  async start(user: AuthUser, vendorId: string, serviceId?: string) {
    const v = await this.prisma.vendor.findFirst({ where: { id: vendorId, ...listableVendor() }, select: { id: true } });
    if (!v) throw AppError.notFound('Vendor');
    const c = await this.prisma.conversation.upsert({
      where: { customerId_vendorId: { customerId: user.userId, vendorId } },
      create: { customerId: user.userId, vendorId, serviceId: serviceId ?? null },
      update: serviceId ? { serviceId } : {},
    });
    return { id: c.id };
  }

  async list(actor: ChatActor, q: { cursor?: string; limit: number }) {
    const where: Prisma.ConversationWhereInput = actor.side === 'customer' ? { customerId: actor.user.userId } : { vendorId: actor.vendor.vendorId };
    const rows = await this.prisma.conversation.findMany({
      where: { ...where, lastMessageAt: { not: null } },
      orderBy: [{ lastMessageAt: 'desc' }, { id: 'asc' }],
      take: q.limit + 1,
      ...(q.cursor && { cursor: { id: q.cursor }, skip: 1 }),
      include: {
        vendor: { select: { businessName: true, logoUrl: true } },
        customer: { select: { fullName: true, avatarUrl: true } },
        messages: { orderBy: { createdAt: 'desc' }, take: 1, select: { kind: true, body: true, senderType: true, createdAt: true } },
      },
    });
    const more = rows.length > q.limit;
    return {
      data: rows.slice(0, q.limit).map((c) => ({
        id: c.id,
        counterpart: actor.side === 'customer' ? { name: c.vendor.businessName, avatar_url: c.vendor.logoUrl } : { name: c.customer.fullName?.split(/\s+/)[0] ?? 'Customer', avatar_url: c.customer.avatarUrl },
        last_message: c.messages[0] ? { kind: c.messages[0].kind, preview: preview(c.messages[0].kind, c.messages[0].body), from: c.messages[0].senderType === 'CUSTOMER' ? 'customer' : 'vendor', at: c.messages[0].createdAt } : null,
        unread: actor.side === 'customer' ? c.customerUnread : c.vendorUnread,
        service_id: c.serviceId,
      })),
      page: { next_cursor: more ? rows[q.limit - 1].id : null, has_more: more },
    };
  }

  async messages(actor: ChatActor, conversationId: string, q: { before?: string; limit: number }) {
    await this.access(actor, conversationId);
    const before = q.before ? await this.prisma.message.findFirst({ where: { id: q.before, conversationId }, select: { createdAt: true } }) : null;
    const rows = await this.prisma.message.findMany({
      where: { conversationId, ...(before && { createdAt: { lt: before.createdAt } }) },
      orderBy: { createdAt: 'desc' },
      take: q.limit + 1,
    });
    const more = rows.length > q.limit;
    const data = await Promise.all(rows.slice(0, q.limit).map((m) => this.view(m)));
    return { data, page: { before: more ? data.at(-1)!.id : null, has_more: more } };
  }

  async send(actor: ChatActor, conversationId: string, input: { kind: MsgKind; body?: string; media_id?: string; booking_id?: string }) {
    const c = await this.access(actor, conversationId);
    let body: string | null = null;
    let payload: Record<string, unknown> | null = null;
    let masked = false;

    if (input.kind === 'TEXT') {
      if (!input.body?.trim()) throw AppError.rule('Message is empty', [{ field: 'body', issue: 'required' }]);
      body = input.body.trim();
      if (!(await this.hasConfirmedBooking(c.customerId, c.vendorId))) ({ text: body, masked } = maskContacts(body));
    } else if (input.kind === 'IMAGE') {
      if (!input.media_id) throw AppError.rule('media_id is required', [{ field: 'media_id', issue: 'required' }]);
      const m = await this.media.requireReady(input.media_id, actor.user.userId, 'CHAT_IMAGE');
      payload = { storage_key: m.storageKey, mime: m.mime };
      body = input.body?.trim() || null;
    } else if (input.kind === 'BOOKING_CARD') {
      const b = await this.prisma.booking.findFirst({ where: { id: input.booking_id ?? '', customerId: c.customerId, vendorId: c.vendorId }, select: { id: true, code: true, status: true } });
      if (!b) throw AppError.rule('Booking does not belong to this conversation', [{ field: 'booking_id', issue: 'not_found' }]);
      payload = { booking_id: b.id, code: b.code, status: b.status };
    } else {
      throw new AppError('BUSINESS_RULE', 'Unsupported message kind', HttpStatus.UNPROCESSABLE_ENTITY);
    }

    const toVendor = actor.side === 'customer';
    const msg = await this.prisma.$transaction(async (tx) => {
      const m = await tx.message.create({
        data: { conversationId, senderId: actor.user.userId, senderType: toVendor ? 'CUSTOMER' : 'VENDOR', kind: input.kind, body, payload: payload as Prisma.InputJsonValue | undefined, isMasked: masked },
      });
      await tx.conversation.update({
        where: { id: conversationId },
        data: { lastMessageAt: m.createdAt, ...(toVendor ? { vendorUnread: { increment: 1 } } : { customerUnread: { increment: 1 } }) },
      });
      await tx.outboxEvent.create({
        data: { aggregate: 'conversation', aggregateId: conversationId, eventType: toVendor ? 'chat.message_to_vendor' : 'chat.message_to_customer', payload: { message_id: m.id, preview: preview(m.kind, body) } },
      });
      return m;
    });
    const view = await this.view(msg);
    this.events$.next({ type: 'message:new', conversationId, customerId: c.customerId, vendorId: c.vendorId, payload: view });
    return { ...view, masked };
  }

  async markRead(actor: ChatActor, conversationId: string) {
    const c = await this.access(actor, conversationId);
    const fromOther = actor.side === 'customer' ? 'VENDOR' : 'CUSTOMER';
    const now = new Date();
    await this.prisma.$transaction([
      this.prisma.message.updateMany({ where: { conversationId, senderType: fromOther, readAt: null }, data: { readAt: now } }),
      this.prisma.conversation.update({ where: { id: conversationId }, data: actor.side === 'customer' ? { customerUnread: 0 } : { vendorUnread: 0 } }),
    ]);
    this.events$.next({ type: 'message:read', conversationId, customerId: c.customerId, vendorId: c.vendorId, payload: { by: actor.side, at: now } });
    return { read_at: now };
  }

  /** Both checks matter: a vendor staff member of another business must not read this thread. */
  async access(actor: ChatActor, conversationId: string) {
    const c = await this.prisma.conversation.findUnique({ where: { id: conversationId } });
    const ok = c && (actor.side === 'customer' ? c.customerId === actor.user.userId : c.vendorId === actor.vendor.vendorId);
    if (!ok) throw AppError.notFound('Conversation');
    return c;
  }

  private async hasConfirmedBooking(customerId: string, vendorId: string) {
    return (await this.prisma.booking.count({ where: { customerId, vendorId, status: { in: ['CONFIRMED', 'IN_PROGRESS', 'COMPLETED', 'DISPUTED'] } } })) > 0;
  }

  private async view(m: { id: string; senderType: string; kind: MsgKind; body: string | null; payload: unknown; isMasked: boolean; readAt: Date | null; createdAt: Date }) {
    const p = (m.payload ?? {}) as { storage_key?: string; [k: string]: unknown };
    const image = m.kind === 'IMAGE' && p.storage_key ? await this.storage.presignGet('PRIVATE', p.storage_key, 600) : null;
    const { storage_key: _k, ...publicPayload } = p;
    return {
      id: m.id,
      from: m.senderType === 'CUSTOMER' ? 'customer' : 'vendor',
      kind: m.kind,
      body: m.body,
      ...(image && { image_url: image }),
      ...(Object.keys(publicPayload).length && { payload: publicPayload }),
      masked: m.isMasked,
      read_at: m.readAt,
      at: m.createdAt,
    };
  }
}

function preview(kind: MsgKind, body: string | null): string {
  if (kind === 'IMAGE') return '📷 Photo';
  if (kind === 'BOOKING_CARD') return '📅 Booking';
  if (kind === 'QUOTE_CARD') return '💬 Quote';
  return (body ?? '').slice(0, 80);
}
