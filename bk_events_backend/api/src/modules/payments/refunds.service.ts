import { Inject, Injectable, Logger, OnApplicationBootstrap, OnApplicationShutdown } from '@nestjs/common';
import { ENV, type Env } from '../../config/env.js';
import { money } from '../../common/business-defaults.js';
import { AppError } from '../../common/errors/app-error.js';
import { PrismaService } from '../../infra/prisma/prisma.service.js';
import type { Prisma } from '../../generated/prisma/client.js';
import type { ActorType, RefundReason } from '../../generated/prisma/enums.js';
import { PaymentGateway } from './gateway/payment-gateway.js';
import { ACCOUNTS, LedgerService } from './ledger.service.js';
import { allocateRefund, derivePaymentStatus } from './money-rules.js';

type Tx = Prisma.TransactionClient;

/**
 * Refunds (docs/13 §18.6): rows are created inside the cancellation transaction (PENDING), executed against
 * the gateway after commit, and finalised by the `refund.processed` webhook (or the gateway response).
 * Ledger reversal happens when the money actually leaves.
 */
@Injectable()
export class RefundsService implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger(RefundsService.name);
  private timer?: NodeJS.Timeout;
  private running = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly gateway: PaymentGateway,
    private readonly ledger: LedgerService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  onApplicationBootstrap(): void {
    if (this.env.NODE_ENV === 'test' || process.env.SWEEPER_ENABLED === 'false') return;
    this.timer = setInterval(() => void this.executePending(), 60_000);
    this.timer.unref();
  }

  onApplicationShutdown(): void {
    if (this.timer) clearInterval(this.timer);
  }

  /**
   * Creates refund rows for `amountMinor` across the booking's online payments (newest first).
   * Offline-collected money can't be refunded by the platform; the online-refundable cap is applied and reported.
   */
  async createInTx(tx: Tx, bookingId: string, amountMinor: bigint, reason: RefundReason, actor: { type: ActorType; id: string | null }) {
    if (amountMinor <= 0n) return { refunded_online_minor: 0, not_refundable_online_minor: 0, refund_ids: [] as string[] };
    const payments = await tx.payment.findMany({
      where: { bookingId, status: 'CAPTURED', methodType: 'ONLINE' },
      include: { refunds: { where: { status: { not: 'FAILED' } }, select: { amountMinor: true } } },
    });
    const refundable = payments.map((p) => ({
      id: p.id,
      capturedAt: p.capturedAt ?? p.createdAt,
      refundable: p.amountMinor - p.refunds.reduce((n, r) => n + r.amountMinor, 0n),
    }));
    const onlineCap = refundable.reduce((n, p) => n + p.refundable, 0n);
    const amount = amountMinor < onlineCap ? amountMinor : onlineCap;
    const ids: string[] = [];
    for (const part of allocateRefund(amount, refundable)) {
      const r = await tx.refund.create({
        data: { bookingId, paymentId: part.paymentId, amountMinor: part.amountMinor, reason, initiatedByType: actor.type, initiatedBy: actor.id },
        select: { id: true },
      });
      ids.push(r.id);
    }
    await this.refreshPaymentStatus(tx, bookingId);
    return { refunded_online_minor: Number(amount), not_refundable_online_minor: Number(amountMinor - amount), refund_ids: ids };
  }

  /** Sends PENDING refunds to the gateway. Safe to run concurrently and repeatedly. */
  async executePending(bookingId?: string): Promise<number> {
    if (this.running && !bookingId) return 0;
    if (!bookingId) this.running = true;
    let done = 0;
    try {
      const pending = await this.prisma.refund.findMany({
        where: { status: 'PENDING', ...(bookingId && { bookingId }) },
        include: { payment: { select: { gatewayPaymentId: true } } },
        take: 50,
        orderBy: { createdAt: 'asc' },
      });
      for (const r of pending) {
        // Claim: only one worker moves PENDING → PROCESSING.
        const { count } = await this.prisma.refund.updateMany({ where: { id: r.id, status: 'PENDING' }, data: { status: 'PROCESSING' } });
        if (count !== 1 || !r.payment.gatewayPaymentId) continue;
        try {
          // A previous attempt may have succeeded before a crash: our refund id is the receipt.
          const existing = (await this.gateway.listRefunds(r.payment.gatewayPaymentId)).find((g) => g.receipt === r.id);
          const g = existing ?? (await this.gateway.refund(r.payment.gatewayPaymentId, Number(r.amountMinor), r.id));
          await this.prisma.refund.update({ where: { id: r.id }, data: { gatewayRefundId: g.id } });
          if (g.status === 'processed') await this.markProcessed({ refundId: r.id }, g.acquirer_data?.arn ?? null);
          done++;
        } catch (e) {
          await this.prisma.refund.updateMany({ where: { id: r.id, status: 'PROCESSING', gatewayRefundId: null }, data: { status: 'PENDING' } });
          this.logger.warn(`refund ${r.id} will retry: ${(e as Error).message}`);
        }
      }
    } finally {
      if (!bookingId) this.running = false;
    }
    return done;
  }

  /** Gateway confirmed the money left. Idempotent. Updates booking totals, payment status and the ledger. */
  async markProcessed(ref: { refundId?: string; gatewayRefundId?: string }, arn: string | null): Promise<boolean> {
    return this.prisma.$transaction(async (tx) => {
      const r = await this.lockRefund(tx, ref);
      if (!r || r.status === 'PROCESSED') return false;
      await tx.refund.update({ where: { id: r.id }, data: { status: 'PROCESSED', processedAt: new Date(), arn } });
      const b = await tx.booking.update({
        where: { id: r.booking_id },
        data: { refundedMinor: { increment: r.amount_minor } },
        select: { id: true, vendorId: true, feeMinor: true, items: { where: { itemType: 'FEE' }, select: { taxMinor: true } } },
      });

      // Reverse vendor payable first (what the vendor is owed for this booking), the rest comes out of the platform fee.
      const [bal] = await tx.$queryRaw<Array<{ balance: bigint | null }>>`
        SELECT SUM(CASE WHEN e.direction = 'C' THEN e.amount_minor ELSE -e.amount_minor END)::bigint AS balance
          FROM ledger_entries e JOIN ledger_accounts a ON a.id = e.account_id
         WHERE e.booking_id = ${b.id}::uuid AND a.key = ${ACCOUNTS.vendorPayable(b.vendorId).key}`;
      const vendorBalance = bal?.balance ?? 0n;
      const fromVendor = r.amount_minor < vendorBalance ? r.amount_minor : vendorBalance > 0n ? vendorBalance : 0n;
      const fromFee = r.amount_minor - fromVendor;
      const feeTaxTotal = b.items[0]?.taxMinor ?? 0n;
      const feeTax = b.feeMinor > 0n ? (fromFee * feeTaxTotal) / b.feeMinor : 0n;
      await this.ledger.post(
        tx,
        [
          { account: ACCOUNTS.vendorPayable(b.vendorId), direction: 'D', amountMinor: fromVendor, memo: 'refund: vendor share' },
          { account: ACCOUNTS.platformFee, direction: 'D', amountMinor: fromFee - feeTax, memo: 'refund: platform fee' },
          { account: ACCOUNTS.gstOutput, direction: 'D', amountMinor: feeTax, memo: 'refund: GST on fee' },
          { account: ACCOUNTS.gatewayClearing, direction: 'C', amountMinor: r.amount_minor, memo: 'refund paid out' },
        ],
        { bookingId: b.id, refundId: r.id },
      );
      await this.refreshPaymentStatus(tx, b.id);
      await tx.outboxEvent.create({ data: { aggregate: 'booking', aggregateId: b.id, eventType: 'refund.processed', payload: { refund_id: r.id, amount_minor: Number(r.amount_minor), arn } } });
      return true;
    });
  }

  async markFailed(ref: { refundId?: string; gatewayRefundId?: string }, reason: string): Promise<boolean> {
    return this.prisma.$transaction(async (tx) => {
      const r = await this.lockRefund(tx, ref);
      if (!r || r.status === 'PROCESSED' || r.status === 'FAILED') return false;
      await tx.refund.update({ where: { id: r.id }, data: { status: 'FAILED' } });
      await this.refreshPaymentStatus(tx, r.booking_id);
      // Finance must act (e.g. bank-transfer the refund); surfaced via outbox → admin alert.
      await tx.outboxEvent.create({ data: { aggregate: 'booking', aggregateId: r.booking_id, eventType: 'refund.failed', payload: { refund_id: r.id, reason } } });
      this.logger.error(`refund ${r.id} failed: ${reason}`);
      return true;
    });
  }

  async listForBooking(bookingId: string, scope: { customerId?: string }) {
    const b = await this.prisma.booking.findFirst({ where: { id: bookingId, ...scope }, select: { id: true } });
    if (!b) throw AppError.notFound('Booking');
    const rows = await this.prisma.refund.findMany({ where: { bookingId }, orderBy: { createdAt: 'asc' } });
    return rows.map((r) => ({ id: r.id, amount: money(r.amountMinor), status: r.status, reason: r.reason, arn: r.arn, created_at: r.createdAt, processed_at: r.processedAt }));
  }

  async refreshPaymentStatus(tx: Tx, bookingId: string) {
    const b = await tx.booking.findUniqueOrThrow({ where: { id: bookingId }, select: { totalMinor: true, paidMinor: true, refundedMinor: true } });
    const pending = await tx.refund.count({ where: { bookingId, status: { in: ['PENDING', 'PROCESSING'] } } });
    await tx.booking.update({ where: { id: bookingId }, data: { paymentStatus: derivePaymentStatus(b.totalMinor, b.paidMinor, b.refundedMinor, pending > 0) } });
  }

  private async lockRefund(tx: Tx, ref: { refundId?: string; gatewayRefundId?: string }) {
    const rows = ref.refundId
      ? await tx.$queryRaw<Array<{ id: string; status: string; booking_id: string; amount_minor: bigint }>>`
          SELECT id, status, booking_id, amount_minor FROM refunds WHERE id = ${ref.refundId}::uuid FOR UPDATE`
      : await tx.$queryRaw<Array<{ id: string; status: string; booking_id: string; amount_minor: bigint }>>`
          SELECT id, status, booking_id, amount_minor FROM refunds WHERE gateway_refund_id = ${ref.gatewayRefundId ?? ''} FOR UPDATE`;
    return rows[0] ?? null;
  }
}
