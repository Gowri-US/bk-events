import { HttpStatus, Injectable, Logger } from '@nestjs/common';
import { money } from '../../common/business-defaults.js';
import { AppError } from '../../common/errors/app-error.js';
import { isUniqueViolation } from '../../common/errors/prisma-errors.js';
import { actorTypeOf, AuditService } from '../../infra/audit/audit.service.js';
import { PrismaService } from '../../infra/prisma/prisma.service.js';
import type { DisputeStatus } from '../../generated/prisma/enums.js';
import type { AuthUser } from '../auth/auth.types.js';
import { BookingEngineService } from '../bookings/booking-engine.service.js';
import { CommissionsService } from '../payments/commissions.service.js';
import { RefundsService } from '../payments/refunds.service.js';
import { InvoicesService } from '../invoices/invoices.service.js';
import type { VendorContext } from '../vendors/vendor-access.js';
import { TicketsService } from './tickets.service.js';

export const DISPUTE_REASONS = ['NO_SHOW', 'QUALITY', 'OVERCHARGE', 'DAMAGE', 'NOT_AS_DESCRIBED', 'CUSTOMER_MISCONDUCT', 'OTHER'] as const;
export type DisputeReason = (typeof DISPUTE_REASONS)[number];
export type Resolution = 'NO_ACTION' | 'PARTIAL_REFUND' | 'FULL_REFUND' | 'VENDOR_PENALTY';

/**
 * Disputes (docs/06 §10.8): raising one freezes the booking's payout (DISPUTED is excluded from payout
 * eligibility); ops resolve with no action, a partial or full refund, and/or a vendor penalty.
 */
@Injectable()
export class DisputesService {
  private readonly logger = new Logger(DisputesService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly engine: BookingEngineService,
    private readonly tickets: TicketsService,
    private readonly refunds: RefundsService,
    private readonly commissions: CommissionsService,
    private readonly audit: AuditService,
    private readonly invoices: InvoicesService,
  ) {}

  async raise(user: AuthUser, bookingId: string, input: { reason_code: DisputeReason; description: string; attachment_ids?: string[] }, vendor?: VendorContext) {
    const scope = vendor ? { vendorId: vendor.vendorId } : { customerId: user.userId };
    const actor = { type: actorTypeOf(user), id: user.userId };
    try {
      return await this.prisma.$transaction(async (tx) => {
        await this.engine.raiseDisputeInTx(tx, bookingId, scope, actor, input.reason_code);
        const ticket = await this.tickets.open(
          user,
          { category: 'BOOKING', subject: `Dispute: ${input.reason_code.replace(/_/g, ' ').toLowerCase()}`, description: input.description, booking_id: bookingId, attachment_ids: input.attachment_ids },
          scope,
          tx,
          'HIGH',
        );
        const d = await tx.dispute.create({ data: { bookingId, ticketId: ticket.id, raisedByType: actor.type, reasonCode: input.reason_code } });
        await tx.outboxEvent.create({ data: { aggregate: 'booking', aggregateId: bookingId, eventType: 'dispute.raised', payload: { dispute_id: d.id, reason: input.reason_code, by: actor.type } } });
        return { dispute_id: d.id, ticket_id: ticket.id, ticket_code: ticket.code, status: d.status };
      });
    } catch (e) {
      if (isUniqueViolation(e)) throw AppError.conflict('IN_USE', 'A dispute is already open for this booking');
      throw e;
    }
  }

  async listForAdmin(q: { status?: DisputeStatus | 'ALL'; page: number; page_size: number }) {
    const where = q.status === 'ALL' ? {} : q.status ? { status: q.status } : { status: { in: ['OPEN', 'UNDER_REVIEW'] as DisputeStatus[] } };
    const [total, rows] = await Promise.all([
      this.prisma.dispute.count({ where }),
      this.prisma.dispute.findMany({
        where,
        orderBy: { createdAt: 'asc' },
        skip: (q.page - 1) * q.page_size,
        take: q.page_size,
        include: { booking: { select: { code: true, totalMinor: true, paidMinor: true, refundedMinor: true, vendor: { select: { businessName: true } }, customer: { select: { fullName: true } } } }, ticket: { select: { code: true } } },
      }),
    ]);
    return {
      data: rows.map((d) => ({
        id: d.id,
        status: d.status,
        reason: d.reasonCode,
        raised_by: d.raisedByType,
        booking: { id: d.bookingId, code: d.booking.code, vendor: d.booking.vendor.businessName, customer: d.booking.customer.fullName, paid: money(d.booking.paidMinor - d.booking.refundedMinor) },
        ticket: d.ticketId && { id: d.ticketId, code: d.ticket?.code },
        resolution: d.resolution,
        opened_at: d.createdAt,
      })),
      page: { page: q.page, page_size: q.page_size, total },
    };
  }

  /** Admin detail: what the resolve form needs (refundable amount, penalty cap, outcome). Thread lives on the ticket. */
  async detailForAdmin(id: string) {
    const d = await this.prisma.dispute.findUnique({
      where: { id },
      include: {
        booking: { select: { code: true, status: true, subtotalMinor: true, totalMinor: true, paidMinor: true, refundedMinor: true, startsAt: true, vendorId: true, customerId: true, vendor: { select: { businessName: true } }, customer: { select: { fullName: true } } } },
        ticket: { select: { code: true } },
      },
    });
    if (!d) throw AppError.notFound('Dispute');
    const b = d.booking;
    return {
      id: d.id,
      status: d.status,
      reason: d.reasonCode,
      raised_by: d.raisedByType,
      booking: {
        id: d.bookingId, code: b.code, status: b.status, starts_at: b.startsAt,
        vendor: { id: b.vendorId, name: b.vendor.businessName }, customer: { id: b.customerId, name: b.customer.fullName },
        service_value: money(b.subtotalMinor), total: money(b.totalMinor), paid: money(b.paidMinor - b.refundedMinor),
      },
      ticket: d.ticketId && { id: d.ticketId, code: d.ticket?.code },
      resolution: d.resolution,
      refund: money(d.refundMinor),
      penalty: money(d.penaltyMinor),
      resolved_at: d.resolvedAt,
      opened_at: d.createdAt,
    };
  }

  async startReview(actor: AuthUser, id: string) {
    const { count } = await this.prisma.dispute.updateMany({ where: { id, status: 'OPEN' }, data: { status: 'UNDER_REVIEW' } });
    if (!count) throw AppError.conflict('INVALID_STATE_TRANSITION', 'Dispute is not open');
    await this.audit.record(actor, 'dispute.review', 'dispute', id);
    return { id, status: 'UNDER_REVIEW' };
  }

  async resolve(actor: AuthUser, id: string, input: { resolution: Resolution; refund_minor?: number; penalty_minor?: number; note: string }) {
    const out = await this.prisma.$transaction(async (tx) => {
      const [d] = await tx.$queryRaw<Array<{ id: string; status: DisputeStatus; booking_id: string; ticket_id: string | null }>>`
        SELECT id, status, booking_id, ticket_id FROM disputes WHERE id = ${id}::uuid FOR UPDATE`;
      if (!d) throw AppError.notFound('Dispute');
      if (d.status !== 'OPEN' && d.status !== 'UNDER_REVIEW') throw AppError.conflict('INVALID_STATE_TRANSITION', `Dispute is ${d.status}`);

      const b = await tx.booking.findUniqueOrThrow({ where: { id: d.booking_id }, select: { paidMinor: true, refundedMinor: true, subtotalMinor: true } });
      const paid = b.paidMinor - b.refundedMinor;
      const full = input.resolution === 'FULL_REFUND';
      let refund = 0n;
      if (full) refund = paid;
      if (input.resolution === 'PARTIAL_REFUND') {
        if (!input.refund_minor || input.refund_minor <= 0) throw AppError.rule('refund_minor is required for a partial refund', [{ field: 'refund_minor', issue: 'required' }]);
        refund = BigInt(input.refund_minor);
        if (refund >= paid) throw AppError.rule('Partial refund must be less than the amount paid; use FULL_REFUND', [{ field: 'refund_minor', issue: 'gte_paid' }]);
      }
      const penalty = BigInt(input.penalty_minor ?? 0);
      if (input.resolution === 'VENDOR_PENALTY' && penalty <= 0n) throw AppError.rule('penalty_minor is required', [{ field: 'penalty_minor', issue: 'required' }]);
      if (penalty > b.subtotalMinor) throw new AppError('BUSINESS_RULE', 'Penalty cannot exceed the service value', HttpStatus.UNPROCESSABLE_ENTITY);

      const actorRef = { type: 'ADMIN' as const, id: actor.userId };
      await this.engine.resolveDisputeInTx(tx, d.booking_id, full, actorRef, input.note);
      if (refund > 0n) await this.refunds.createInTx(tx, d.booking_id, refund, 'DISPUTE', actorRef);
      // Vendor shouldn't pay commission/taxes on money fully returned. Partial refunds keep deductions [D].
      if (full) await this.commissions.reverseSettlementInTx(tx, d.booking_id);
      if (penalty > 0n) await this.commissions.settleCancellationInTx(tx, d.booking_id, 0n, penalty);
      // Credit notes: service value first; a full refund also returns the convenience fee.
      if (refund > 0n) {
        const fee = await tx.booking.findUniqueOrThrow({ where: { id: d.booking_id }, select: { feeMinor: true } });
        const feePart = full ? fee.feeMinor : 0n;
        await this.invoices.creditNoteInTx(tx, d.booking_id, 'SERVICE_ON_BEHALF', refund - feePart, 'dispute resolution');
        if (feePart > 0n) await this.invoices.creditNoteInTx(tx, d.booking_id, 'PLATFORM_FEE', feePart, 'dispute resolution');
      }

      await tx.dispute.update({
        where: { id },
        data: { status: 'RESOLVED', resolution: input.resolution, refundMinor: refund, penaltyMinor: penalty, resolvedBy: actor.userId, resolvedAt: new Date() },
      });
      if (d.ticket_id) await this.tickets.replyAsAdmin(actor, d.ticket_id, { body: input.note, status: 'RESOLVED' }, tx);
      await tx.outboxEvent.create({
        data: { aggregate: 'booking', aggregateId: d.booking_id, eventType: 'dispute.resolved', payload: { resolution: input.resolution, amount_minor: Number(refund), penalty_minor: Number(penalty), reason: input.note } },
      });
      await this.audit.record(actor, 'dispute.resolve', 'dispute', id, { after: { ...input } }, tx);
      return { id, status: 'RESOLVED' as const, booking_id: d.booking_id, refund_minor: Number(refund), penalty_minor: Number(penalty) };
    });
    if (out.refund_minor > 0) await this.refunds.executePending(out.booking_id).catch((e: Error) => this.logger.warn(e.message));
    return out;
  }
}
