import { HttpStatus, Injectable, Logger } from '@nestjs/common';
import { BUSINESS_DEFAULTS, money } from '../../common/business-defaults.js';
import { AppError } from '../../common/errors/app-error.js';
import { PrismaService } from '../../infra/prisma/prisma.service.js';
import type { Prisma } from '../../generated/prisma/client.js';
import type { BookingStatus, PaymentKind } from '../../generated/prisma/enums.js';
import type { AuthUser } from '../auth/auth.types.js';
import { BookingEngineService } from '../bookings/booking-engine.service.js';
import { MediaService } from '../media/media.service.js';
import type { VendorContext } from '../vendors/vendor-access.js';
import { PaymentGateway, type GatewayPayment } from './gateway/payment-gateway.js';
import { ACCOUNTS, LedgerService } from './ledger.service.js';
import { splitCapture } from './money-rules.js';
import { RefundsService } from './refunds.service.js';
import { CouponsService } from './coupons.service.js';
import { InvoicesService } from '../invoices/invoices.service.js';
import { PlatformSettingsService } from '../settings/settings.module.js';
import { BillingService } from '../billing/billing.service.js';

type Tx = Prisma.TransactionClient;
type LockedBooking = { id: string; status: BookingStatus; vendor_id: string; total_minor: bigint; paid_minor: bigint; refunded_minor: bigint; fee_minor: bigint; ends_at: Date; code: string };

interface Schedule {
  kind: 'ADVANCE' | 'BALANCE' | 'FULL';
  amount_minor: number;
}

/** Razorpay Orders flow (docs/13 §18.2): order → checkout → verify/webhook → idempotent capture. */
@Injectable()
export class PaymentsService {
  private readonly logger = new Logger(PaymentsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly gateway: PaymentGateway,
    private readonly ledger: LedgerService,
    private readonly refunds: RefundsService,
    private readonly coupons: CouponsService,
    private readonly engine: BookingEngineService,
    private readonly media: MediaService,
    private readonly invoices: InvoicesService,
    private readonly settings: PlatformSettingsService,
    private readonly billing: BillingService,
  ) {}

  // ── Customer: create order ──
  async createOrder(user: AuthUser, bookingId: string, kind: PaymentKind) {
    const b = await this.prisma.booking.findFirst({
      where: { id: bookingId, customerId: user.userId },
      include: { holds: { where: { kind: 'HARD', status: 'ACTIVE' } }, customer: { select: { fullName: true, email: true, phone: true } } },
    });
    if (!b) throw AppError.notFound('Booking');
    const schedule = ((b.priceSnapshot as { breakdown?: { schedule?: Schedule[] } }).breakdown?.schedule ?? []) as Schedule[];
    const due = b.totalMinor - (b.paidMinor - b.refundedMinor);

    let amount: bigint;
    let expireBy: Date | undefined;
    if (kind === 'ADVANCE' || kind === 'FULL') {
      if (b.status !== 'AWAITING_PAYMENT') throw AppError.conflict('INVALID_STATE_TRANSITION', 'This booking is not awaiting payment');
      const hold = b.holds[0];
      if (!hold || hold.expiresAt < new Date()) throw AppError.conflict('HOLD_EXPIRED', 'The payment window has ended. Please request the booking again.');
      expireBy = new Date(hold.expiresAt.getTime() + 5 * 60_000);
      const advance = schedule.find((s) => s.kind === 'ADVANCE');
      if (kind === 'ADVANCE' && !advance) throw AppError.rule('Full payment is required for this booking', [{ field: 'kind', issue: 'use_FULL' }]);
      amount = kind === 'ADVANCE' ? BigInt(advance!.amount_minor) : due;
    } else if (kind === 'BALANCE') {
      if (!['CONFIRMED', 'IN_PROGRESS', 'COMPLETED'].includes(b.status)) throw AppError.conflict('INVALID_STATE_TRANSITION', 'Balance can be paid after confirmation');
      // Bookings already waiting for their first payment may still finish it; new online money is refused.
      if (!(await this.settings.onlinePaymentsEnabled())) throw AppError.rule('Online payment is switched off. Please pay the vendor directly.');
      amount = due;
    } else {
      throw AppError.rule('Unsupported payment kind');
    }
    if (amount <= 0n) throw AppError.rule('Nothing to pay');

    const payment = await this.prisma.payment.create({
      data: { bookingId, kind, methodType: 'ONLINE', amountMinor: amount, currency: b.currency, status: 'PENDING', gateway: this.gateway.name },
    });
    try {
      const order = await this.gateway.createOrder(Number(amount), b.currency, payment.id, { booking_code: b.code, payment_kind: kind }, expireBy);
      await this.prisma.payment.update({ where: { id: payment.id }, data: { status: 'CREATED', gatewayOrderId: order.id } });
      return {
        payment_id: payment.id,
        gateway: this.gateway.name,
        key_id: this.gateway.publicKeyId,
        gateway_order_id: order.id,
        amount: money(amount, b.currency),
        prefill: { name: b.customer.fullName, email: b.customer.email, contact: b.customer.phone },
        notes: { booking_code: b.code },
      };
    } catch (e) {
      await this.prisma.payment.update({ where: { id: payment.id }, data: { status: 'FAILED', failureReason: (e as Error).message.slice(0, 500) } });
      throw e;
    }
  }

  // ── Customer: verify after checkout (fast path; the webhook is the source of truth) ──
  async verify(user: AuthUser, paymentId: string, body: { razorpay_payment_id: string; razorpay_order_id: string; razorpay_signature: string }) {
    const p = await this.prisma.payment.findFirst({ where: { id: paymentId, booking: { customerId: user.userId } } });
    if (!p) throw AppError.notFound('Payment');
    if (p.gatewayOrderId !== body.razorpay_order_id || !this.gateway.verifyCheckoutSignature(body.razorpay_order_id, body.razorpay_payment_id, body.razorpay_signature)) {
      throw new AppError('VALIDATION_FAILED', 'Payment signature could not be verified', HttpStatus.BAD_REQUEST);
    }
    const gp = await this.gateway.fetchPayment(body.razorpay_payment_id);
    if (gp.order_id !== p.gatewayOrderId) throw new AppError('VALIDATION_FAILED', 'Payment does not belong to this order', HttpStatus.BAD_REQUEST);
    if (gp.status === 'captured') await this.markCaptured(p.id, gp);
    else if (gp.status === 'failed') await this.markFailed(p.id, gp.error_description ?? 'failed');
    return this.status(user, paymentId);
  }

  async status(user: AuthUser, paymentId: string) {
    const p = await this.prisma.payment.findFirst({
      where: { id: paymentId, booking: { customerId: user.userId } },
      include: { booking: { select: { id: true, code: true, status: true, paymentStatus: true } } },
    });
    if (!p) throw AppError.notFound('Payment');
    return {
      payment_id: p.id,
      status: p.status,
      kind: p.kind,
      amount: money(p.amountMinor, p.currency),
      captured_at: p.capturedAt,
      booking: { id: p.booking.id, code: p.booking.code, status: p.booking.status, payment_status: p.booking.paymentStatus },
    };
  }

  /**
   * Idempotent capture (docs/07 §11.12): payment row locked, ledger posted once, booking confirmed or —
   * if the hold lapsed / booking was cancelled meanwhile — recovered or auto-refunded.
   */
  async markCaptured(paymentId: string, gp: Pick<GatewayPayment, 'id' | 'amount' | 'method'>): Promise<{ confirmed: boolean; refunded: boolean }> {
    const result = await this.prisma.$transaction(async (tx) => {
      const [p] = await tx.$queryRaw<Array<{ id: string; status: string; booking_id: string; kind: PaymentKind; amount_minor: bigint }>>`
        SELECT id, status, booking_id, kind, amount_minor FROM payments WHERE id = ${paymentId}::uuid FOR UPDATE`;
      if (!p) throw AppError.notFound('Payment');
      if (p.status === 'CAPTURED') return { confirmed: false, refunded: false, bookingId: p.booking_id };
      if (BigInt(gp.amount) !== p.amount_minor) {
        // Never trust a mismatched amount; finance investigates (alert via outbox).
        await tx.outboxEvent.create({ data: { aggregate: 'payment', aggregateId: p.id, eventType: 'payment.amount_mismatch', payload: { expected: Number(p.amount_minor), got: gp.amount } } });
        throw new AppError('BUSINESS_RULE', 'Captured amount does not match the order', HttpStatus.UNPROCESSABLE_ENTITY);
      }
      const [b] = await tx.$queryRaw<LockedBooking[]>`
        SELECT id, status, vendor_id, total_minor, paid_minor, refunded_minor, fee_minor, ends_at, code FROM bookings WHERE id = ${p.booking_id}::uuid FOR UPDATE`;
      const feeAlreadyCollected = (await tx.payment.count({ where: { bookingId: b.id, status: 'CAPTURED', methodType: 'ONLINE' } })) > 0;

      await tx.payment.update({ where: { id: p.id }, data: { status: 'CAPTURED', gatewayPaymentId: gp.id, gatewayMethod: gp.method ?? null, capturedAt: new Date() } });
      await tx.booking.update({ where: { id: b.id }, data: { paidMinor: { increment: p.amount_minor } } });

      const feeTax = await tx.bookingItem.findFirst({ where: { bookingId: b.id, itemType: 'FEE' }, select: { taxMinor: true } });
      const split = splitCapture(p.amount_minor, b.fee_minor, feeTax?.taxMinor ?? 0n, feeAlreadyCollected);
      // Platform-funded coupon: the vendor is owed the undiscounted share; the platform covers the gap.
      const couponFunding = await this.coupons.fundingForCapture(tx, b.id, p.kind);
      await this.ledger.post(
        tx,
        [
          { account: ACCOUNTS.gatewayClearing, direction: 'D', amountMinor: p.amount_minor, memo: `capture ${b.code}` },
          { account: ACCOUNTS.couponExpense, direction: 'D', amountMinor: couponFunding, memo: `coupon funding ${b.code}` },
          { account: ACCOUNTS.vendorPayable(b.vendor_id), direction: 'C', amountMinor: split.vendorMinor + couponFunding, memo: `vendor share ${b.code}` },
          { account: ACCOUNTS.platformFee, direction: 'C', amountMinor: split.feeNetMinor, memo: `convenience fee ${b.code}` },
          { account: ACCOUNTS.gstOutput, direction: 'C', amountMinor: split.feeTaxMinor, memo: `GST on fee ${b.code}` },
        ],
        // Vendor share becomes payable after the event + dispute window (docs/01 R-12).
        { bookingId: b.id, paymentId: p.id, eligibleAt: new Date(b.ends_at.getTime() + BUSINESS_DEFAULTS.disputeWindowHours * 3_600_000) },
      );

      // GST invoice for the convenience fee goes out with the first captured payment (docs/13 §18.8).
      if (!feeAlreadyCollected) await this.invoices.issuePlatformFeeInTx(tx, b.id);

      let confirmed = false;
      let refunded = false;
      if (p.kind === 'ADVANCE' || p.kind === 'FULL') {
        if (b.status === 'AWAITING_PAYMENT') confirmed = await this.engine.confirmInTx(tx, b.id);
        else if (b.status === 'EXPIRED') {
          confirmed = await this.engine.recoverLatePaymentInTx(tx, b.id);
          if (!confirmed) refunded = true;
        } else if (!['CONFIRMED', 'IN_PROGRESS', 'COMPLETED'].includes(b.status)) refunded = true; // cancelled/rejected meanwhile
      }
      if (refunded) await this.refunds.createInTx(tx, b.id, p.amount_minor, 'LATE_PAYMENT_CONFLICT', { type: 'SYSTEM', id: null });
      await this.refunds.refreshPaymentStatus(tx, b.id);
      await tx.outboxEvent.create({ data: { aggregate: 'booking', aggregateId: b.id, eventType: 'payment.captured', payload: { payment_id: p.id, kind: p.kind, amount_minor: Number(p.amount_minor), confirmed, refunded } } });
      return { confirmed, refunded, bookingId: b.id };
    });

    if (result.confirmed) await this.engine.rejectNowUnavailable(result.bookingId).catch((e: Error) => this.logger.warn(e.message));
    if (result.refunded) await this.refunds.executePending(result.bookingId).catch((e: Error) => this.logger.warn(e.message));
    return { confirmed: result.confirmed, refunded: result.refunded };
  }

  async markFailed(paymentId: string, reason: string) {
    await this.prisma.payment.updateMany({ where: { id: paymentId, status: { in: ['PENDING', 'CREATED', 'AUTHORIZED'] } }, data: { status: 'FAILED', failureReason: reason.slice(0, 500) } });
  }

  // ── Webhook (docs/11 §16.7) ──
  /** Returns HTTP status to send. Dedupe by event id; unprocessed duplicates are retried. */
  async handleWebhook(rawBody: Buffer | undefined, signature: string | undefined, eventId: string | undefined): Promise<{ status: number; body: Record<string, unknown> }> {
    if (!rawBody || !signature || !this.gateway.verifyWebhookSignature(rawBody, signature)) {
      return { status: 400, body: { error: 'invalid signature' } }; // never stored: a forged id must not block the real event
    }
    const event = JSON.parse(rawBody.toString('utf8')) as WebhookEvent;
    const id = eventId ?? `${event.event}:${event.payload?.payment?.entity?.id ?? event.payload?.refund?.entity?.id ?? event.created_at}`;

    await this.prisma.$executeRaw`
      INSERT INTO payment_events (gateway, gateway_event_id, event_type, payload, signature_valid)
      VALUES (${this.gateway.name}, ${id}, ${event.event}, ${JSON.stringify(event)}::jsonb, true)
      ON CONFLICT (gateway_event_id) DO NOTHING`;
    const row = await this.prisma.paymentEvent.findUniqueOrThrow({ where: { gatewayEventId: id } });
    if (row.processedAt) return { status: 200, body: { duplicate: true } };

    try {
      await this.process(event);
      await this.prisma.paymentEvent.update({ where: { id: row.id }, data: { processedAt: new Date(), error: null } });
      return { status: 200, body: { ok: true } };
    } catch (e) {
      await this.prisma.paymentEvent.update({ where: { id: row.id }, data: { error: (e as Error).message.slice(0, 1000) } });
      this.logger.error(`webhook ${id} failed: ${(e as Error).message}`);
      return { status: 500, body: { retry: true } }; // gateway retries; processing is idempotent
    }
  }

  private async process(event: WebhookEvent) {
    const pay = event.payload?.payment?.entity;
    const ref = event.payload?.refund?.entity;
    switch (event.event) {
      case 'payment.captured':
      case 'order.paid': {
        if (!pay?.order_id) return;
        const p = await this.prisma.payment.findUnique({ where: { gatewayOrderId: pay.order_id }, select: { id: true } });
        if (!p) {
          await this.billing.capturedOnline(pay.order_id, pay); // a vendor's subscription, or not ours at all
          return;
        }
        await this.markCaptured(p.id, pay);
        return;
      }
      case 'payment.failed': {
        if (!pay?.order_id) return;
        const p = await this.prisma.payment.findUnique({ where: { gatewayOrderId: pay.order_id }, select: { id: true } });
        if (p) await this.markFailed(p.id, pay.error_description ?? 'failed');
        return;
      }
      case 'refund.processed':
        if (ref) await this.refunds.markProcessed(ref.receipt ? { refundId: ref.receipt } : { gatewayRefundId: ref.id }, ref.acquirer_data?.arn ?? null);
        return;
      case 'refund.failed':
        if (ref) await this.refunds.markFailed(ref.receipt ? { refundId: ref.receipt } : { gatewayRefundId: ref.id }, 'gateway reported failure');
        return;
      default:
        return; // acknowledged, not used
    }
  }

  // ── Vendor: offline balance (docs/04 B6, docs/13 §18.3) ──
  async recordOffline(user: AuthUser, ctx: VendorContext, bookingId: string, input: { amount_minor: number; method: string; reference?: string; proof_media_id?: string }) {
    const proof = input.proof_media_id ? await this.media.requireReady(input.proof_media_id, user.userId, 'OFFLINE_PAYMENT_PROOF') : null;
    return this.prisma.$transaction(async (tx: Tx) => {
      const [b] = await tx.$queryRaw<Array<LockedBooking & { policy_snapshot: { allow_offline_balance?: boolean }; currency: string }>>`
        SELECT id, status, vendor_id, total_minor, paid_minor, refunded_minor, fee_minor, ends_at, code, policy_snapshot, currency
          FROM bookings WHERE id = ${bookingId}::uuid FOR UPDATE`;
      if (!b || b.vendor_id !== ctx.vendorId) throw AppError.notFound('Booking');
      if (!['CONFIRMED', 'IN_PROGRESS', 'COMPLETED'].includes(b.status)) throw AppError.rule('Offline payments can be recorded after confirmation');
      if (b.policy_snapshot.allow_offline_balance === false) throw AppError.rule('This booking does not allow offline payment');
      const due = b.total_minor - (b.paid_minor - b.refunded_minor);
      const amount = BigInt(input.amount_minor);
      if (amount <= 0n || amount > due) throw AppError.rule(`Amount must be between ₹0.01 and the due ${money(due)?.formatted}`, [{ field: 'amount_minor', issue: 'out_of_range' }]);

      const p = await tx.payment.create({
        data: {
          bookingId,
          kind: 'BALANCE',
          methodType: 'OFFLINE',
          amountMinor: amount,
          currency: b.currency,
          status: 'CAPTURED',
          gateway: 'OFFLINE',
          gatewayMethod: input.method.slice(0, 20),
          capturedAt: new Date(),
          offlineProofKey: proof?.storageKey ?? null,
          recordedBy: user.userId,
          failureReason: input.reference ? `ref: ${input.reference}`.slice(0, 500) : null,
        },
      });
      await tx.booking.update({ where: { id: bookingId }, data: { paidMinor: { increment: amount } } });
      // No cash passed through the platform, so no clearing entry; commission on it is recovered from payouts (CommissionsModule).
      await this.refunds.refreshPaymentStatus(tx, bookingId);
      await tx.outboxEvent.create({ data: { aggregate: 'booking', aggregateId: bookingId, eventType: 'payment.offline_recorded', payload: { payment_id: p.id, amount_minor: Number(amount) } } });
      return { payment_id: p.id, amount: money(amount, b.currency), due_after: money(due - amount, b.currency) };
    });
  }
}

interface WebhookEvent {
  event: string;
  created_at?: number;
  payload?: {
    payment?: { entity?: GatewayPayment };
    refund?: { entity?: { id: string; payment_id: string; amount: number; status: string; receipt?: string | null; acquirer_data?: { arn?: string | null } | null } };
  };
}
