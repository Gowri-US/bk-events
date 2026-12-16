import { Injectable, Logger } from '@nestjs/common';
import { BUSINESS_DEFAULTS } from '../../common/business-defaults.js';
import { AppError } from '../../common/errors/app-error.js';
import { actorTypeOf } from '../../infra/audit/audit.service.js';
import { PrismaService } from '../../infra/prisma/prisma.service.js';
import type { Prisma } from '../../generated/prisma/client.js';
import type { ActorType, BookingStatus } from '../../generated/prisma/enums.js';
import type { AuthUser } from '../auth/auth.types.js';
import { AvailabilityService } from '../availability/availability.service.js';
import { ReservationService, isExclusionViolation } from '../availability/reservation.service.js';
import { CommissionsService } from '../payments/commissions.service.js';
import { CouponsService } from '../payments/coupons.service.js';
import { InvoicesService } from '../invoices/invoices.service.js';
import { RefundsService } from '../payments/refunds.service.js';
import { localDate, daysBetween } from '../availability/time.js';
import { refundPctFor, type PolicyTier } from '../services/service-rules.js';
import { PlatformSettingsService } from '../settings/settings.module.js';
import type { VendorContext } from '../vendors/vendor-access.js';
import { nextBookingStatus, OPEN_STATUSES, type BookingEvent } from './booking-state.js';
import type { QuoteRequest } from './quotes.service.js';

type Tx = Prisma.TransactionClient;
export type Actor = { type: ActorType; id: string | null };
type LockedBooking = {
  id: string; status: BookingStatus; customer_id: string; vendor_id: string; service_id: string; starts_at: Date; ends_at: Date;
  paid_minor: bigint; fee_minor: bigint; vendor_response_due_at: Date | null; price_snapshot: { request: QuoteRequest; breakdown?: { payment_offline?: boolean } };
};

const MIN = 60_000;
const SYSTEM: Actor = { type: 'SYSTEM', id: null };

/**
 * Booking engine (docs/07): one state machine for every category. Writes run in a transaction with the
 * booking row locked (FOR UPDATE), so a vendor accept, customer cancel and expiry job can't interleave.
 * Side effects go to outbox_events in the same transaction (notifications later).
 */
@Injectable()
export class BookingEngineService {
  private readonly logger = new Logger(BookingEngineService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly availability: AvailabilityService,
    private readonly reservations: ReservationService,
    private readonly refunds: RefundsService,
    private readonly commissions: CommissionsService,
    private readonly coupons: CouponsService,
    private readonly invoices: InvoicesService,
    private readonly settings: PlatformSettingsService,
  ) {}

  // ── Create (customer) ──
  /** `opts.by`/`source`: an admin booking on the customer's behalf (history + audit show the admin; `user` is the customer). */
  async create(user: AuthUser, input: { quote_id: string; event_id?: string; customer_notes?: string; service_address?: Record<string, unknown> }, opts: { by?: Actor; source?: "APP" | "ADMIN" | "VENDOR"; vendorId?: string } = {}) {
    // VENDOR = the vendor's own offline/walk-in booking: same quote, plan and DB-enforced reservation, but
    // confirmed at once (payment collected offline, no platform fee). opts.vendorId scopes it to that vendor.
    const offline = opts.source === 'VENDOR';
    const quote = await this.prisma.priceQuote.findFirst({ where: { id: input.quote_id, customerId: user.userId } });
    if (!quote) throw AppError.notFound('Quote');
    if (quote.expiresAt < new Date()) throw AppError.conflict('QUOTE_EXPIRED', 'Prices may have changed. Please review the updated quote.');
    if (input.event_id) {
      const ev = await this.prisma.event.findFirst({ where: { id: input.event_id, customerId: user.userId, deletedAt: null }, select: { id: true } });
      if (!ev) throw AppError.rule('Unknown event', [{ field: 'event_id', issue: 'not_found' }]);
    }

    const request = quote.request as unknown as QuoteRequest;
    const breakdown = offline ? withoutFee(quote.breakdown as unknown as BreakdownSnapshot) : (quote.breakdown as unknown as BreakdownSnapshot);
    // Online payment switched off: nothing to collect, so the booking confirms without a payment hold.
    const direct = !offline && !(await this.settings.onlinePaymentsEnabled());
    if (!offline && direct !== !!breakdown.payment_offline) throw AppError.conflict('QUOTE_EXPIRED', 'Payment options changed. Please review the updated quote.');
    const plan = await this.availability.plan(request);
    if (offline && plan.vendorId !== opts.vendorId) throw AppError.notFound('Service');
    if (offline && request.coupon_code) throw AppError.rule('Coupons are not available on offline bookings', [{ field: 'coupon_code', issue: 'not_allowed' }]);
    const service = await this.prisma.service.findUniqueOrThrow({
      where: { id: plan.serviceId },
      include: { cancellationPolicy: true },
    });

    // Anti-abuse (docs/07 §11.4): cap open requests per customer per event day.
    const dayStart = new Date(plan.start.getTime() - 12 * 3_600_000);
    const dayEnd = new Date(plan.start.getTime() + 12 * 3_600_000);
    const open = await this.prisma.booking.count({
      where: { customerId: user.userId, status: { in: ['PENDING_VENDOR_APPROVAL', 'AWAITING_PAYMENT'] }, startsAt: { gte: dayStart, lt: dayEnd } },
    });
    if (!offline && open >= BUSINESS_DEFAULTS.maxOpenRequestsPerDate) throw AppError.tooMany('You have too many open requests for this date. Cancel some first.');

    const instant = service.instantBook;
    if (!instant && !offline) {
      // Requests don't lock (SOFT hold) but there's no point requesting an already-taken slot.
      const conflicts = await this.availability.conflictsFor(plan);
      if (conflicts.length) throw AppError.conflict('SLOT_UNAVAILABLE', 'Just booked by someone else. Please pick another option.');
    }

    // Commission terms are frozen at booking time (docs/13 §18.4).
    const commission = await this.commissions.snapshotFor(plan.serviceId);
    // Re-check the coupon: it may have run out since the quote. The discount must still match the quote.
    const coupon = request.coupon_code ? await this.couponFor(request.coupon_code, user.userId, plan.serviceId, BigInt(breakdown.subtotal_minor + breakdown.tax_minor)) : null;
    if (coupon && coupon.discountMinor !== BigInt(breakdown.discount_minor)) throw AppError.conflict('QUOTE_EXPIRED', 'Coupon terms changed. Please review the updated quote.');
    const now = Date.now();
    const booking = await this.prisma.$transaction(async (tx) => {
      const [{ n }] = await tx.$queryRaw<Array<{ n: bigint }>>`SELECT nextval('booking_code_seq') AS n`;
      const code = `BKE-${new Date().getUTCFullYear()}-${String(n).padStart(6, '0')}`;
      const submit: BookingEvent = offline ? 'VENDOR_CREATE' : !instant ? 'SUBMIT' : direct ? 'SUBMIT_DIRECT' : 'SUBMIT_INSTANT';
      const status = nextBookingStatus('DRAFT', submit);
      const confirmedNow = status === 'CONFIRMED';
      const b = await tx.booking.create({
        data: {
          code,
          customerId: user.userId,
          vendorId: plan.vendorId,
          serviceId: plan.serviceId,
          packageId: request.package_id ?? null,
          eventId: input.event_id ?? null,
          status,
          source: opts.source ?? "APP",
          startsAt: plan.start,
          endsAt: plan.end,
          timezone: 'Asia/Kolkata',
          guestCount: request.guests ?? null,
          serviceAddress: input.service_address as Prisma.InputJsonValue | undefined,
          customerNotes: input.customer_notes,
          subtotalMinor: BigInt(breakdown.subtotal_minor),
          taxMinor: BigInt(breakdown.tax_minor),
          feeMinor: BigInt(breakdown.fee_minor),
          discountMinor: BigInt(breakdown.discount_minor),
          totalMinor: BigInt(breakdown.total_minor),
          priceSnapshot: { request, breakdown } as unknown as Prisma.InputJsonValue,
          commissionSnapshot: commission as unknown as Prisma.InputJsonValue,
          policySnapshot: {
            name: service.cancellationPolicy?.name ?? null,
            tiers: service.cancellationPolicy?.tiers ?? [{ min_days: 0, refund_pct: 0 }],
            vendor_cancel_penalty_pct: service.cancellationPolicy?.vendorCancelPenaltyPct ?? 10,
            advance_pct: service.advancePct,
            balance_due_days: service.balanceDueDays,
            allow_offline_balance: offline || direct || service.allowOfflineBalance,
            fee_refundable: false,
          } as Prisma.InputJsonValue,
          vendorResponseDueAt: instant || offline ? null : new Date(now + BUSINESS_DEFAULTS.requestSlaHours * 3_600_000),
          acceptedAt: instant || offline ? new Date(now) : null,
          confirmedAt: confirmedNow ? new Date(now) : null,
          items: {
            create: breakdown.lines.map((l) => ({
              itemType: l.type,
              refId: l.ref_id,
              name: l.name,
              qty: l.qty,
              unitPriceMinor: BigInt(l.unit_price_minor),
              amountMinor: BigInt(l.amount_minor),
              taxRateBps: l.tax_rate_bps,
              taxMinor: BigInt(l.tax_minor),
              sacCode: l.sac_code,
            })),
          },
        },
      });
      if (confirmedNow) {
        // Exclusion constraint / conditional capacity update decide here, inside this transaction (docs/07).
        await this.reservations.reserve(tx, plan, { bookingId: b.id, holdId: null, status: 'CONFIRMED', expiresAt: null });
        await this.log(tx, b.id, 'DRAFT', status, submit, opts.by ?? { type: offline ? 'VENDOR' : 'CUSTOMER', id: user.userId });
        await tx.priceQuote.delete({ where: { id: quote.id } });
        return { ...b, hold: null };
      }
      const hold = await tx.bookingHold.create({
        data: {
          bookingId: b.id,
          kind: instant ? 'HARD' : 'SOFT',
          expiresAt: new Date(now + (instant ? BUSINESS_DEFAULTS.instantHoldMin * MIN : BUSINESS_DEFAULTS.requestSlaHours * 3_600_000)),
        },
      });
      if (instant) await this.reservations.reserve(tx, plan, { bookingId: b.id, holdId: hold.id, status: 'HELD', expiresAt: hold.expiresAt });
      await this.log(tx, b.id, 'DRAFT', status, submit, opts.by ?? { type: 'CUSTOMER', id: user.userId });
      if (coupon) {
        await this.coupons.redeemInTx(tx, coupon.coupon.id, user.userId, b.id, coupon.discountMinor);
        await tx.booking.update({ where: { id: b.id }, data: { couponId: coupon.coupon.id } });
      }
      await tx.priceQuote.delete({ where: { id: quote.id } }); // a quote books once
      return { ...b, hold };
    });
    // Pending requests for a slot that is now taken can't be served any more.
    if (booking.status === 'CONFIRMED') await this.rejectNowUnavailable(booking.id).catch((e: Error) => this.logger.warn(e.message));
    return { id: booking.id, code: booking.code, status: booking.status, payment_status: booking.paymentStatus, vendor_response_due_at: booking.vendorResponseDueAt, hold: booking.hold ? { kind: booking.hold.kind, expires_at: booking.hold.expiresAt } : null };
  }

  // ── Vendor decisions ──
  /**
   * Accept = take a HARD hold (exclusion constraint / capacity check) for the payment window. A booking made while
   * online payment was off has nothing to wait for: it reserves and confirms at once.
   */
  async accept(user: AuthUser, ctx: VendorContext, bookingId: string, note?: string) {
    return this.acceptAs(bookingId, { vendorId: ctx.vendorId }, { type: 'VENDOR', id: user.userId }, note);
  }

  /** Admin decides on the vendor's behalf (same rules and hold as a vendor acceptance; history shows ADMIN). */
  async acceptByAdmin(user: AuthUser, bookingId: string, note?: string) {
    return this.acceptAs(bookingId, {}, { type: actorTypeOf(user), id: user.userId }, note);
  }

  async rejectByAdmin(user: AuthUser, bookingId: string, reasonCode: string, note?: string) {
    return this.rejectAs(bookingId, {}, { type: actorTypeOf(user), id: user.userId }, reasonCode, note);
  }

  private async acceptAs(bookingId: string, scope: { vendorId?: string }, actor: Actor, note?: string) {
    const result = await this.prisma.$transaction(async (tx) => {
      const b = await this.lock(tx, bookingId, scope);
      const direct = !!b.price_snapshot.breakdown?.payment_offline;
      const event: BookingEvent = direct ? 'VENDOR_ACCEPT_DIRECT' : 'VENDOR_ACCEPT';
      const to = nextBookingStatus(b.status, event);
      if (b.vendor_response_due_at && b.vendor_response_due_at < new Date()) throw AppError.conflict('HOLD_EXPIRED', 'This request has expired');
      const plan = await this.availability.plan(b.price_snapshot.request, false);
      if (direct) {
        await this.reservations.reserve(tx, plan, { bookingId, holdId: null, status: 'CONFIRMED', expiresAt: null });
        await tx.bookingHold.updateMany({ where: { bookingId, kind: 'SOFT', status: 'ACTIVE' }, data: { status: 'CONVERTED' } });
        await this.move(tx, b, to, event, actor, note, { acceptedAt: new Date(), confirmedAt: new Date() });
        return { status: to, hold: null };
      }
      const expiresAt = new Date(Date.now() + BUSINESS_DEFAULTS.paymentWindowMin * MIN);
      const hold = await tx.bookingHold.create({ data: { bookingId, kind: 'HARD', expiresAt } });
      await this.reservations.reserve(tx, plan, { bookingId, holdId: hold.id, status: 'HELD', expiresAt });
      await tx.bookingHold.updateMany({ where: { bookingId, kind: 'SOFT', status: 'ACTIVE' }, data: { status: 'CONVERTED' } });
      await this.move(tx, b, to, event, actor, note, { acceptedAt: new Date() });
      return { status: to, hold: { kind: 'HARD', expires_at: expiresAt } };
    });
    if (result.status === 'CONFIRMED') await this.rejectNowUnavailable(bookingId).catch((e: Error) => this.logger.warn(e.message));
    // Tell the vendor which other requests now compete for the same time (docs/11 §16.9 example).
    const competing = await this.overlappingRequests(bookingId);
    return { id: bookingId, ...result, conflicting_requests: competing.map((c) => ({ id: c.id, code: c.code })) };
  }

  async reject(user: AuthUser, ctx: VendorContext, bookingId: string, reasonCode: string, note?: string) {
    return this.rejectAs(bookingId, { vendorId: ctx.vendorId }, { type: 'VENDOR', id: user.userId }, reasonCode, note);
  }

  private async rejectAs(bookingId: string, scope: { vendorId?: string }, actor: Actor, reasonCode: string, note?: string) {
    return this.prisma.$transaction(async (tx) => {
      const b = await this.lock(tx, bookingId, scope);
      const to = nextBookingStatus(b.status, 'VENDOR_REJECT');
      await tx.bookingHold.updateMany({ where: { bookingId, status: 'ACTIVE' }, data: { status: 'RELEASED', releasedReason: 'VENDOR_REJECTED' } });
      await this.move(tx, b, to, 'VENDOR_REJECT', actor, `${reasonCode}${note ? `: ${note}` : ''}`, { cancelReason: reasonCode });
      return { id: bookingId, status: to };
    });
  }

  async start(user: AuthUser, ctx: VendorContext, bookingId: string) {
    return this.simple(bookingId, { vendorId: ctx.vendorId }, 'START', { type: 'VENDOR', id: user.userId });
  }

  /** Completion recognises commission and withholds GST/TCS/TDS from the vendor payable (docs/13 §18.4). */
  async complete(user: AuthUser, ctx: VendorContext, bookingId: string) {
    return this.prisma.$transaction(async (tx) => {
      const b = await this.lock(tx, bookingId, { vendorId: ctx.vendorId });
      const to = nextBookingStatus(b.status, 'COMPLETE');
      if (b.starts_at.getTime() > Date.now()) throw AppError.rule('The event has not started yet');
      await this.move(tx, b, to, 'COMPLETE', { type: 'VENDOR', id: user.userId }, undefined, { completedAt: new Date() });
      const d = await this.commissions.settleCompletionInTx(tx, bookingId);
      // Time of supply: the service invoice (issued on the vendor's behalf) is raised on completion.
      await this.invoices.issueServiceInTx(tx, bookingId);
      return {
        id: bookingId,
        status: to,
        deductions: d && { commission_minor: Number(d.commission), commission_gst_minor: Number(d.commissionGst), tcs_minor: Number(d.tcs), tds_minor: Number(d.tds), total_minor: Number(d.total) },
      };
    });
  }

  // ── Cancellation ──
  /** Refund preview from the policy snapshot (docs/07 §11.10). Fee is non-refundable. */
  async cancellationPreview(bookingId: string, scope: { customerId?: string; vendorId?: string }, by: 'CUSTOMER' | 'VENDOR' | 'ADMIN' = 'CUSTOMER') {
    const b = await this.prisma.booking.findFirst({ where: { id: bookingId, ...scope } });
    if (!b) throw AppError.notFound('Booking');
    const policy = b.policySnapshot as unknown as { tiers: PolicyTier[]; vendor_cancel_penalty_pct: number };
    const daysBefore = daysBetween(localDate(new Date(), b.timezone), localDate(b.startsAt, b.timezone));
    const paid = b.paidMinor - b.refundedMinor;
    const { refund, fee, pctRefund } = computeRefund(policy.tiers, paid, b.feeMinor, by, daysBefore);
    return {
      booking_id: b.id,
      status: b.status,
      days_before_event: daysBefore,
      refund_pct: pctRefund,
      paid_minor: Number(paid),
      non_refundable_fee_minor: by === 'CUSTOMER' ? Number(fee) : 0,
      refund_minor: Number(refund),
      vendor_penalty_minor: by === 'VENDOR' ? Number((b.subtotalMinor * BigInt(policy.vendor_cancel_penalty_pct)) / 100n) : 0,
    };
  }

  async cancelByCustomer(user: AuthUser, bookingId: string, reason?: string) {
    return this.cancel(bookingId, { customerId: user.userId }, 'CUSTOMER_CANCEL', { type: 'CUSTOMER', id: user.userId }, reason);
  }

  async cancelByVendor(user: AuthUser, ctx: VendorContext, bookingId: string, reason: string) {
    return this.cancel(bookingId, { vendorId: ctx.vendorId }, 'VENDOR_CANCEL', { type: 'VENDOR', id: user.userId }, reason);
  }

  /** Admin: full refund by default (platform decision), or an explicit override amount (docs/05 C6). */
  async cancelByAdmin(user: AuthUser, bookingId: string, reason: string, refundMinor?: number) {
    return this.cancel(bookingId, {}, 'ADMIN_CANCEL', { type: actorTypeOf(user), id: user.userId }, reason, refundMinor === undefined ? undefined : BigInt(refundMinor));
  }

  // ── Payments hook (PaymentsModule calls this inside its capture transaction) ──
  /** AWAITING_PAYMENT → CONFIRMED: HELD reservations become CONFIRMED. Idempotent on already-confirmed bookings. */
  async confirmInTx(tx: Tx, bookingId: string): Promise<boolean> {
    const b = await this.lock(tx, bookingId, {});
    if (b.status === 'CONFIRMED') return false;
    const to = nextBookingStatus(b.status, 'PAYMENT_CAPTURED');
    await this.reservations.confirm(tx, bookingId);
    await tx.bookingHold.updateMany({ where: { bookingId, status: 'ACTIVE' }, data: { status: 'CONVERTED' } });
    await this.move(tx, b, to, 'PAYMENT_CAPTURED', SYSTEM, undefined, { confirmedAt: new Date() });
    return true;
  }

  /** After a confirmation: pending requests that can no longer be served are rejected with SLOT_TAKEN (docs/07 §11.4). */
  async rejectNowUnavailable(bookingId: string): Promise<string[]> {
    const rejected: string[] = [];
    for (const r of await this.overlappingRequests(bookingId)) {
      try {
        const plan = await this.availability.plan((r.priceSnapshot as unknown as { request: QuoteRequest }).request, false);
        if ((await this.availability.conflictsFor(plan)).length === 0) continue;
        await this.prisma.$transaction(async (tx) => {
          const b = await this.lock(tx, r.id, {});
          if (b.status !== 'PENDING_VENDOR_APPROVAL') return;
          await tx.bookingHold.updateMany({ where: { bookingId: r.id, status: 'ACTIVE' }, data: { status: 'RELEASED', releasedReason: 'SLOT_TAKEN' } });
          await this.move(tx, b, 'REJECTED', 'SLOT_TAKEN', SYSTEM, 'Slot was booked by another customer', { cancelReason: 'SLOT_TAKEN' });
        });
        rejected.push(r.id);
      } catch (e) {
        this.logger.warn(`auto-reject of ${r.id} skipped: ${(e as Error).message}`);
      }
    }
    return rejected;
  }

  // ── Disputes (SupportModule, docs/06 §10.8) ──
  /** IN_PROGRESS, or COMPLETED within the 48 h dispute window → DISPUTED (payouts for it freeze). */
  async raiseDisputeInTx(tx: Tx, bookingId: string, scope: { customerId?: string; vendorId?: string }, actor: Actor, reason: string) {
    const b = await this.lock(tx, bookingId, scope);
    const to = nextBookingStatus(b.status, 'RAISE_DISPUTE');
    if (b.status === 'COMPLETED') {
      const done = await tx.booking.findUniqueOrThrow({ where: { id: bookingId }, select: { completedAt: true } });
      if (!done.completedAt || Date.now() - done.completedAt.getTime() > BUSINESS_DEFAULTS.disputeWindowHours * 3_600_000) {
        throw AppError.rule(`Disputes can be raised within ${BUSINESS_DEFAULTS.disputeWindowHours} hours of completion. Please contact support.`);
      }
    }
    await this.move(tx, b, to, 'RAISE_DISPUTE', actor, reason);
  }

  /** DISPUTED → COMPLETED (service stands) or CANCELLED (full refund). */
  async resolveDisputeInTx(tx: Tx, bookingId: string, cancel: boolean, actor: Actor, note: string) {
    const b = await this.lock(tx, bookingId, {});
    const event = cancel ? 'RESOLVE_DISPUTE_CANCEL' : 'RESOLVE_DISPUTE';
    const to = nextBookingStatus(b.status, event);
    await this.move(tx, b, to, event, actor, note, cancel ? { cancelledAt: new Date(), cancelledByType: actor.type, cancelReason: 'DISPUTE' } : {});
    return { vendorId: b.vendor_id, paidMinor: b.paid_minor };
  }

  // ── Expiry (BookingExpiryService) ──
  async expireRequest(bookingId: string): Promise<boolean> {
    return this.prisma.$transaction(async (tx) => {
      const b = await this.lock(tx, bookingId, {});
      if (b.status !== 'PENDING_VENDOR_APPROVAL' || !b.vendor_response_due_at || b.vendor_response_due_at > new Date()) return false;
      await tx.bookingHold.updateMany({ where: { bookingId, status: 'ACTIVE' }, data: { status: 'EXPIRED', releasedReason: 'VENDOR_NO_RESPONSE' } });
      await this.move(tx, b, 'EXPIRED', 'REQUEST_EXPIRED', SYSTEM, 'Vendor did not respond in time');
      return true;
    });
  }

  async expirePaymentHold(bookingId: string): Promise<boolean> {
    return this.prisma.$transaction(async (tx) => {
      const b = await this.lock(tx, bookingId, {});
      if (b.status !== 'AWAITING_PAYMENT') return false;
      const live = await tx.bookingHold.count({ where: { bookingId, kind: 'HARD', status: 'ACTIVE', expiresAt: { gt: new Date() } } });
      if (live) return false;
      await this.reservations.release(tx, bookingId);
      await tx.bookingHold.updateMany({ where: { bookingId, status: 'ACTIVE' }, data: { status: 'EXPIRED', releasedReason: 'PAYMENT_WINDOW' } });
      await this.move(tx, b, 'EXPIRED', 'PAYMENT_WINDOW_EXPIRED', SYSTEM, 'Payment not completed in time');
      return true;
    });
  }

  // ── internals ──
  /**
   * Cancels, frees capacity and creates refund rows in one transaction (docs/06 §10.6); the gateway call
   * happens after commit. Customer: policy tiers on amount paid minus the fee. Vendor/platform fault: full refund.
   */
  private async cancel(bookingId: string, scope: { customerId?: string; vendorId?: string }, event: BookingEvent, actor: Actor, reason?: string, refundOverride?: bigint) {
    const out = await this.prisma.$transaction(async (tx) => {
      const b = await this.lock(tx, bookingId, scope);
      const to = nextBookingStatus(b.status, event);
      const full = await tx.booking.findUniqueOrThrow({ where: { id: bookingId }, select: { refundedMinor: true, timezone: true, policySnapshot: true, subtotalMinor: true } });
      const paid = b.paid_minor - full.refundedMinor;
      const policy = full.policySnapshot as unknown as { tiers: PolicyTier[]; vendor_cancel_penalty_pct?: number };
      const by = event === 'CUSTOMER_CANCEL' ? 'CUSTOMER' : event === 'VENDOR_CANCEL' ? 'VENDOR' : 'ADMIN';
      const daysBefore = daysBetween(localDate(new Date(), full.timezone), localDate(b.starts_at, full.timezone));
      let { refund } = computeRefund(policy.tiers, paid, b.fee_minor, by, daysBefore);
      if (refundOverride !== undefined) {
        if (refundOverride < 0n || refundOverride > paid) throw AppError.rule('Refund override exceeds the amount paid', [{ field: 'refund_minor', issue: 'gt_paid' }]);
        refund = refundOverride;
      }

      await this.reservations.release(tx, bookingId);
      await tx.bookingHold.updateMany({ where: { bookingId, status: 'ACTIVE' }, data: { status: 'RELEASED', releasedReason: event } });
      await this.move(tx, b, to, event, actor, reason, { cancelledAt: new Date(), cancelledByType: actor.type, cancelReason: reason ?? event });
      const reasonCode = by === 'CUSTOMER' ? 'CUSTOMER_CANCEL' : by === 'VENDOR' ? 'VENDOR_CANCEL' : 'ADMIN_CANCEL';
      const r = await this.refunds.createInTx(tx, bookingId, refund, reasonCode, actor);
      // Money the vendor keeps is commissionable; a vendor backing out of a confirmed booking pays a penalty (docs/07 §11.10).
      const retained = paid - refund;
      const feePaid = paid < b.fee_minor ? paid : b.fee_minor;
      const feeRetained = by === 'VENDOR' ? 0n : retained < feePaid ? retained : feePaid;
      const retainedService = retained - feeRetained > 0n ? retained - feeRetained : 0n;
      const penalty = by === 'VENDOR' && b.status === 'CONFIRMED' ? (full.subtotalMinor * BigInt(policy.vendor_cancel_penalty_pct ?? 0)) / 100n : 0n;
      if (retainedService > 0n || penalty > 0n) await this.commissions.settleCancellationInTx(tx, bookingId, retainedService, penalty);
      // Fee refunded (vendor/platform fault) → credit note against the fee invoice.
      const feeRefunded = refund > paid - feePaid ? refund - (paid - feePaid) : 0n;
      if (feeRefunded > 0n) await this.invoices.creditNoteInTx(tx, bookingId, 'PLATFORM_FEE', feeRefunded, 'booking cancelled');
      return {
        id: bookingId,
        status: to,
        refund: { amount_minor: Number(refund), online_minor: r.refunded_online_minor, settle_offline_minor: r.not_refundable_online_minor },
        vendor_penalty_minor: Number(penalty),
      };
    });
    if (out.refund.online_minor > 0) await this.refunds.executePending(bookingId).catch((e: Error) => this.logger.warn(e.message));
    return out;
  }

  /**
   * Late payment (docs/07 §11.4): captured after the HARD hold expired. Re-reserve as CONFIRMED under a savepoint;
   * if someone else took the slot, cancel (the caller refunds in full).
   */
  async recoverLatePaymentInTx(tx: Tx, bookingId: string): Promise<boolean> {
    const b = await this.lock(tx, bookingId, {});
    if (b.status !== 'EXPIRED') return false;
    // Accepted RFQ quotes hold no resources (quote-only categories): nothing can have taken the slot.
    if ((b.price_snapshot.request as { source?: string }).source === 'RFQ') {
      await this.move(tx, b, nextBookingStatus(b.status, 'LATE_PAYMENT_RECOVERED'), 'LATE_PAYMENT_RECOVERED', SYSTEM, 'Paid after the hold expired', { confirmedAt: new Date() });
      return true;
    }
    const plan = await this.availability.plan(b.price_snapshot.request, false).catch(() => null);
    if (plan) {
      await tx.$executeRawUnsafe('SAVEPOINT bk_late_payment');
      try {
        await this.reservations.reserve(tx, plan, { bookingId, status: 'CONFIRMED' });
        await tx.$executeRawUnsafe('RELEASE SAVEPOINT bk_late_payment');
        await this.move(tx, b, nextBookingStatus(b.status, 'LATE_PAYMENT_RECOVERED'), 'LATE_PAYMENT_RECOVERED', SYSTEM, 'Paid after the hold expired; slot still free', { confirmedAt: new Date() });
        return true;
      } catch (e) {
        await tx.$executeRawUnsafe('ROLLBACK TO SAVEPOINT bk_late_payment');
        if (!(e instanceof AppError) && !isExclusionViolation(e)) throw e;
      }
    }
    await this.move(tx, b, nextBookingStatus(b.status, 'LATE_PAYMENT_CONFLICT'), 'LATE_PAYMENT_CONFLICT', SYSTEM, 'Paid after the hold expired; slot no longer available', {
      cancelledAt: new Date(),
      cancelledByType: 'SYSTEM',
      cancelReason: 'LATE_PAYMENT_CONFLICT',
    });
    return false;
  }

  private async simple(bookingId: string, scope: { vendorId?: string }, event: BookingEvent, actor: Actor, extra: Prisma.BookingUpdateManyMutationInput = {}) {
    return this.prisma.$transaction(async (tx) => {
      const b = await this.lock(tx, bookingId, scope);
      const to = nextBookingStatus(b.status, event);
      if (event === 'START' && b.starts_at.getTime() - Date.now() > 24 * 3_600_000) throw AppError.rule('Too early to start this booking');
      if (event === 'COMPLETE' && b.starts_at.getTime() > Date.now()) throw AppError.rule('The event has not started yet');
      await this.move(tx, b, to, event, actor, undefined, extra);
      return { id: bookingId, status: to };
    });
  }

  /** Row lock + ownership scope. Other parties' bookings look non-existent (404). */
  private async lock(tx: Tx, id: string, scope: { customerId?: string; vendorId?: string }): Promise<LockedBooking> {
    const [b] = await tx.$queryRaw<LockedBooking[]>`
      SELECT id, status, customer_id, vendor_id, service_id, starts_at, ends_at, paid_minor, fee_minor, vendor_response_due_at, price_snapshot
        FROM bookings WHERE id = ${id}::uuid FOR UPDATE`;
    if (!b || (scope.customerId && b.customer_id !== scope.customerId) || (scope.vendorId && b.vendor_id !== scope.vendorId)) {
      throw AppError.notFound('Booking');
    }
    return b;
  }

  private async move(tx: Tx, b: LockedBooking, to: BookingStatus, event: BookingEvent, actor: Actor, reason?: string, extra: Prisma.BookingUpdateManyMutationInput = {}) {
    const { count } = await tx.booking.updateMany({ where: { id: b.id, status: b.status }, data: { status: to, version: { increment: 1 }, ...extra } });
    if (count !== 1) throw AppError.conflict('INVALID_STATE_TRANSITION', 'Booking changed meanwhile, refresh and retry');
    // A booking that won't happen gives its coupon back (and reverses any platform funding).
    if (to === 'REJECTED' || to === 'EXPIRED' || to === 'CANCELLED') await this.coupons.releaseInTx(tx, b.id);
    await this.log(tx, b.id, b.status, to, event, actor, reason);
  }

  private async log(tx: Tx, bookingId: string, from: BookingStatus, to: BookingStatus, event: BookingEvent, actor: Actor, reason?: string) {
    await tx.bookingStatusHistory.create({ data: { bookingId, fromStatus: from, toStatus: to, event, actorType: actor.type, actorId: actor.id, reason: reason ?? null } });
    await tx.outboxEvent.create({ data: { aggregate: 'booking', aggregateId: bookingId, eventType: `booking.${event.toLowerCase()}`, payload: { from, to, actor: actor.type, reason: reason ?? null } } });
  }

  private overlappingRequests(bookingId: string) {
    return this.prisma.booking.findUniqueOrThrow({ where: { id: bookingId }, select: { serviceId: true, startsAt: true, endsAt: true } }).then((b) =>
      this.prisma.booking.findMany({
        where: { id: { not: bookingId }, serviceId: b.serviceId, status: 'PENDING_VENDOR_APPROVAL', startsAt: { lt: b.endsAt }, endsAt: { gt: b.startsAt } },
        select: { id: true, code: true, priceSnapshot: true },
      }),
    );
  }

  private async couponFor(code: string, customerId: string, serviceId: string, serviceTotalMinor: bigint) {
    const s = await this.prisma.service.findUniqueOrThrow({ where: { id: serviceId }, select: { categoryId: true, cityId: true, category: { select: { parentId: true } } } });
    return this.coupons.evaluate(code, customerId, { serviceId, categoryId: s.categoryId, parentCategoryId: s.category.parentId, cityId: s.cityId, serviceTotalMinor });
  }
}

/** Offline bookings carry no platform convenience fee: drop the FEE line and its amount from the total. */
export function withoutFee(b: BreakdownSnapshot): BreakdownSnapshot {
  return { ...b, lines: b.lines.filter((l) => l.type !== 'FEE'), fee_minor: 0, total_minor: b.total_minor - b.fee_minor };
}

export interface BreakdownSnapshot {
  lines: Array<{ type: 'PACKAGE' | 'ADDON' | 'FEE' | 'DISCOUNT' | 'ADJUSTMENT'; ref_id: string | null; name: string; qty: number; unit_price_minor: number; amount_minor: number; tax_rate_bps: number; tax_minor: number; sac_code: string | null }>;
  subtotal_minor: number;
  tax_minor: number;
  fee_minor: number;
  discount_minor: number;
  total_minor: number;
  payment_offline?: boolean;
}

export { OPEN_STATUSES };

/**
 * Refund amount for a cancellation (docs/07 §11.10, docs/01 R-10/R-11).
 * Customer: tier % of (paid − convenience fee). Vendor or admin: everything paid, fee included.
 */
export function computeRefund(tiers: PolicyTier[], paidMinor: bigint, feeMinor: bigint, by: 'CUSTOMER' | 'VENDOR' | 'ADMIN', daysBefore: number) {
  const paid = paidMinor > 0n ? paidMinor : 0n;
  const fee = paid > 0n ? (feeMinor < paid ? feeMinor : paid) : 0n;
  const pctRefund = by === 'CUSTOMER' ? refundPctFor(tiers, daysBefore) : 100;
  const refund = by === 'CUSTOMER' ? ((paid - fee) * BigInt(pctRefund)) / 100n : paid;
  return { refund, fee, pctRefund };
}
