import { HttpStatus, Inject, Injectable, Logger, OnApplicationBootstrap, OnApplicationShutdown } from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import { BUSINESS_DEFAULTS, money } from '../../common/business-defaults.js';
import { AppError } from '../../common/errors/app-error.js';
import { t } from '../../common/i18n.js';
import { ENV, type Env } from '../../config/env.js';
import { AuditService } from '../../infra/audit/audit.service.js';
import { PrismaService } from '../../infra/prisma/prisma.service.js';
import { Prisma } from '../../generated/prisma/client.js';
import { istHour } from '../bookings/booking-reminders.service.js';
import { PushSettingsService } from '../settings/push-settings.js';
import type { BillingPayMethod, PlanInterval, SubStatus, VendorBillingMode } from '../../generated/prisma/enums.js';
import type { AuthUser } from '../auth/auth.types.js';
import { PaymentGateway, type GatewayPayment } from '../payments/gateway/payment-gateway.js';
import { ACCOUNTS, LedgerService } from '../payments/ledger.service.js';
import { clearHomeCache } from '../search/home-cache.js';
import { PlatformSettingsService } from '../settings/settings.module.js';
import type { VendorContext } from '../vendors/vendor-access.js';
import { COMMISSION_ROWS, type CommissionRow } from './commission-rows.js';

type Tx = Prisma.TransactionClient;

export interface PlanInput {
  name: string;
  price_minor: number;
  interval: PlanInterval;
  commission_bps?: number;
  features?: string[];
  is_active?: boolean;
}

export interface PaidInput {
  method: BillingPayMethod;
  reference?: string;
}

const SWEEP_MS = 5 * 60_000;
const DAY = 86_400_000;
/** Vendors are told this many days before their plan ends. */
export const EXPIRY_NOTICE_DAYS = 3;

const MONTHS: Record<PlanInterval, number> = { MONTHLY: 1, QUARTERLY: 3, YEARLY: 12 };

/** End of a paid period. Month ends are clamped: 31 Jan + 1 month = 28/29 Feb, not 3 Mar. */
export function periodEnd(start: Date, interval: PlanInterval): Date {
  const end = new Date(start);
  end.setUTCDate(1);
  end.setUTCMonth(end.getUTCMonth() + MONTHS[interval]);
  const lastDay = new Date(Date.UTC(end.getUTCFullYear(), end.getUTCMonth() + 1, 0)).getUTCDate();
  end.setUTCDate(Math.min(start.getUTCDate(), lastDay));
  return end;
}

/** Plan prices include GST; returns the revenue and tax parts. */
export function splitGst(grossMinor: bigint): { net: bigint; gst: bigint } {
  const net = (grossMinor * 10_000n) / BigInt(10_000 + BUSINESS_DEFAULTS.platformGstBps);
  return { net, gst: grossMinor - net };
}

/**
 * Vendor billing (docs/20 §3, docs/13 §18.10): plans, subscriptions paid online or in cash, and the commission log.
 * A subscription starts only when it is paid; from then until `ends_at` the vendor is visible to customers
 * (vendor-visibility.ts decides from the dates, so an expired plan hides the vendor without waiting for a job).
 */
@Injectable()
export class BillingService implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger(BillingService.name);
  private timer?: NodeJS.Timeout;

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly ledger: LedgerService,
    private readonly gateway: PaymentGateway,
    private readonly settings: PlatformSettingsService,
    @Inject(ENV) private readonly env: Env,
    private readonly pushSettings: PushSettingsService,
  ) {}

  onApplicationBootstrap(): void {
    if (this.env.NODE_ENV === 'test' || process.env.SWEEPER_ENABLED === 'false') return;
    this.timer = setInterval(() => void this.sweep().catch((e: Error) => this.logger.error(`subscription sweep: ${e.message}`)), SWEEP_MS);
    this.timer.unref();
  }

  onApplicationShutdown(): void {
    if (this.timer) clearInterval(this.timer);
  }

  // ── Plans ──
  async plans(activeOnly = false) {
    const rows = await this.prisma.subscriptionPlan.findMany({ where: activeOnly ? { isActive: true } : {}, orderBy: [{ isActive: 'desc' }, { priceMinor: 'asc' }] });
    if (activeOnly) return rows.map(planView);
    const used = await this.prisma.vendorSubscription.groupBy({ by: ['planId'], where: { status: 'ACTIVE', startsAt: { lte: new Date() }, endsAt: { gt: new Date() } }, _count: { vendorId: true } });
    return rows.map((p) => ({ ...planView(p), active_vendors: used.find((u) => u.planId === p.id)?._count.vendorId ?? 0 }));
  }

  async createPlan(actor: AuthUser, input: PlanInput) {
    const p = await this.prisma.subscriptionPlan.create({
      data: {
        key: `plan_${randomBytes(6).toString('hex')}`,
        name: { en: input.name.trim() },
        priceMinor: BigInt(input.price_minor),
        interval: input.interval,
        commissionBps: input.commission_bps ?? 0,
        features: cleanFeatures(input.features ?? []),
        isActive: input.is_active ?? true,
      },
    });
    await this.audit.record(actor, 'plan.create', 'subscription_plan', p.id, { after: input });
    return planView(p);
  }

  /** Price changes apply to new subscriptions; existing ones keep the amount they were created with. */
  async updatePlan(actor: AuthUser, id: string, input: Partial<PlanInput>) {
    const before = await this.prisma.subscriptionPlan.findUnique({ where: { id } });
    if (!before) throw AppError.notFound('Plan');
    const p = await this.prisma.subscriptionPlan.update({
      where: { id },
      data: {
        ...(input.name !== undefined && { name: { ...(before.name as object), en: input.name.trim() } }),
        ...(input.price_minor !== undefined && { priceMinor: BigInt(input.price_minor) }),
        interval: input.interval,
        commissionBps: input.commission_bps,
        ...(input.features && { features: cleanFeatures(input.features) }),
        isActive: input.is_active,
      },
    });
    await this.audit.record(actor, 'plan.update', 'subscription_plan', id, { before: planView(before), after: input });
    return planView(p);
  }

  // ── Admin: subscriptions ──
  async listSubscriptions(q: { vendor_id?: string; status?: SubStatus; page: number; page_size: number }) {
    const now = new Date();
    const where: Prisma.VendorSubscriptionWhereInput = {
      ...(q.vendor_id && { vendorId: q.vendor_id }),
      // By date, so the log is right even between two sweeps.
      ...(q.status === 'ACTIVE' && { status: 'ACTIVE' as const, endsAt: { gt: now } }),
      ...(q.status === 'EXPIRED' && { OR: [{ status: 'EXPIRED' as const }, { status: 'ACTIVE' as const, endsAt: { lte: now } }] }),
      ...(q.status && q.status !== 'ACTIVE' && q.status !== 'EXPIRED' && { status: q.status }),
    };
    const [total, rows] = await Promise.all([
      this.prisma.vendorSubscription.count({ where }),
      this.prisma.vendorSubscription.findMany({ where, orderBy: { createdAt: 'desc' }, skip: (q.page - 1) * q.page_size, take: q.page_size, include: subInclude }),
    ]);
    return { data: rows.map(subView), page: { page: q.page, page_size: q.page_size, total } };
  }

  /** Admin gives a vendor a plan. It waits for payment until marked paid (cash) or paid in the vendor app (online). */
  async createForVendor(actor: AuthUser, input: { vendor_id: string; plan_id: string; method: BillingPayMethod }) {
    const vendor = await this.prisma.vendor.findFirst({ where: { id: input.vendor_id, deletedAt: null }, select: { status: true } });
    if (!vendor) throw AppError.notFound('Vendor');
    if (vendor.status !== 'APPROVED' && vendor.status !== 'ACTIVE') throw AppError.rule('Only accepted vendors can get a subscription', [{ field: 'vendor_id', issue: 'not_accepted' }]);
    if (input.method === 'ONLINE' && !this.settings.gatewayConfigured) {
      throw AppError.rule('Online payment needs the Razorpay keys on the server. Choose cash for now.', [{ field: 'method', issue: 'gateway_not_configured' }]);
    }
    const sub = await this.insertUnpaid(input.vendor_id, input.plan_id, input.method);
    await this.audit.record(actor, 'subscription.create', 'vendor_subscription', sub.id, { after: input });
    return subView(sub);
  }

  /** "Set as paid": records the payment and starts (or extends) the plan. A second click changes nothing. */
  async markPaid(actor: AuthUser, id: string, input: PaidInput) {
    await this.prisma.$transaction(async (tx) => {
      const sub = await this.lockSub(tx, id);
      if (sub.paidAt) return;
      if (sub.cancelledAt) throw AppError.conflict('INVALID_STATE_TRANSITION', 'This subscription was cancelled. Add a new one.');
      await this.activateInTx(tx, sub, { method: input.method, reference: input.reference?.trim() || null, recordedBy: actor.userId });
      await this.audit.record(actor, 'subscription.mark_paid', 'vendor_subscription', id, { after: { ...input, amount_minor: sub.amountMinor } }, tx);
    });
    clearHomeCache();
    return this.subscription(id);
  }

  async cancelUnpaid(actor: AuthUser, id: string) {
    await this.prisma.$transaction(async (tx) => {
      const sub = await this.lockSub(tx, id);
      if (sub.paidAt) throw AppError.conflict('INVALID_STATE_TRANSITION', 'This subscription is already paid');
      if (sub.cancelledAt) return;
      await tx.vendorSubscription.update({ where: { id }, data: { status: 'CANCELLED', cancelledAt: new Date() } });
      await this.audit.record(actor, 'subscription.cancel', 'vendor_subscription', id, { before: { status: sub.status } }, tx);
    });
    return this.subscription(id);
  }

  /** Commission ↔ subscription by hand. Subscription without a paid plan hides the vendor until they pay. */
  async setMode(actor: AuthUser, vendorId: string, mode: VendorBillingMode) {
    const v = await this.prisma.vendor.findFirst({ where: { id: vendorId, deletedAt: null }, select: { billingMode: true } });
    if (!v) throw AppError.notFound('Vendor');
    await this.prisma.vendor.update({ where: { id: vendorId }, data: { billingMode: mode, ...(mode === 'COMMISSION' && { subscriptionPlanId: null }) } });
    await this.audit.record(actor, 'vendor.billing_mode', 'vendor', vendorId, { before: { mode: v.billingMode }, after: { mode } });
    clearHomeCache();
    return this.vendorBilling(vendorId);
  }

  // ── One vendor's billing (vendor app + admin) ──
  async vendorBilling(vendorId: string) {
    const now = new Date();
    const v = await this.prisma.vendor.findFirst({
      where: { id: vendorId, deletedAt: null },
      select: {
        id: true, status: true, billingMode: true, businessName: true,
        subscriptions: { orderBy: { createdAt: 'desc' }, take: 20, include: subInclude },
        _count: { select: { services: { where: { status: 'PUBLISHED', deletedAt: null } }, bankAccounts: { where: { isPrimary: true, status: 'VERIFIED', deletedAt: null } } } },
      },
    });
    if (!v) throw AppError.notFound('Vendor');
    const paid = v.subscriptions.filter((s) => s.paidAt && s.endsAt && !s.cancelledAt);
    const current = paid.find((s) => s.startsAt <= now && s.endsAt! > now) ?? null;
    const ends = paid.map((s) => s.endsAt!.getTime());
    const futureEnd = Math.max(0, ...ends.filter((e) => e > now.getTime()));
    const pastEnd = Math.max(0, ...ends.filter((e) => e <= now.getTime()));
    const pending = v.subscriptions.find((s) => !s.paidAt && !s.cancelledAt) ?? null;
    const lapsed = v.billingMode === 'SUBSCRIPTION' && !current;

    const hidden: string[] = [];
    if (lapsed) hidden.push(pastEnd ? 'subscription_expired' : 'subscription_unpaid');
    if (v.status !== 'ACTIVE' && v.status !== 'APPROVED') hidden.push('not_accepted');
    if (v._count.services === 0) hidden.push('no_published_listing');
    if (v.status === 'APPROVED' && v._count.services > 0 && v._count.bankAccounts === 0) hidden.push('bank_not_verified');
    return {
      vendor: { id: v.id, name: v.businessName },
      mode: v.billingMode,
      visible_to_customers: v.status === 'ACTIVE' && hidden.length === 0,
      hidden_because: hidden,
      current: current && subView(current),
      paid_until: futureEnd ? new Date(futureEnd) : null,
      expired_at: lapsed && pastEnd ? new Date(pastEnd) : null,
      pending: pending && subView(pending),
      history: v.subscriptions.map(subView),
      online_available: this.settings.gatewayConfigured,
    };
  }

  // ── Vendor app: choose a plan and pay ──
  /** Creates the unpaid subscription (or reuses the waiting one) and a Razorpay order for it. */
  async checkout(ctx: VendorContext, planId: string | undefined) {
    if (!this.settings.gatewayConfigured) throw AppError.rule('Online payment is not available yet. Please pay BK Events directly and we will activate your plan.');
    let sub = await this.prisma.vendorSubscription.findFirst({ where: { vendorId: ctx.vendorId, paidAt: null, cancelledAt: null }, include: subInclude });
    if (sub && planId && sub.planId !== planId) {
      await this.prisma.vendorSubscription.update({ where: { id: sub.id }, data: { status: 'CANCELLED', cancelledAt: new Date() } });
      sub = null;
    }
    if (!sub) {
      if (!planId) throw AppError.rule('Choose a plan', [{ field: 'plan_id', issue: 'required' }]);
      sub = await this.insertUnpaid(ctx.vendorId, planId, 'ONLINE');
    }
    if (sub.amountMinor <= 0n) throw AppError.rule('This plan is free. BK Events activates it for you.');
    let orderId = sub.gatewayOrderId;
    if (!orderId) {
      const order = await this.gateway.createOrder(Number(sub.amountMinor), sub.currency, sub.id, { subscription_id: sub.id });
      // Two taps at once: the first stored order wins, so only one can be paid into.
      await this.prisma.vendorSubscription.updateMany({ where: { id: sub.id, gatewayOrderId: null }, data: { gatewayOrderId: order.id, paymentMethod: 'ONLINE' } });
      orderId = (await this.prisma.vendorSubscription.findUniqueOrThrow({ where: { id: sub.id }, select: { gatewayOrderId: true } })).gatewayOrderId!;
    }
    const v = await this.prisma.vendor.findUniqueOrThrow({ where: { id: ctx.vendorId }, select: { businessName: true, email: true, phone: true } });
    return {
      subscription_id: sub.id,
      key_id: this.gateway.publicKeyId,
      gateway_order_id: orderId,
      amount: money(sub.amountMinor, sub.currency),
      plan: t(sub.plan.name, 'en'),
      prefill: { name: v.businessName, email: v.email, contact: v.phone },
    };
  }

  /** After checkout: the signature and amount are checked with Razorpay before anything is activated. */
  async verify(ctx: VendorContext, id: string, body: { razorpay_payment_id: string; razorpay_order_id: string; razorpay_signature: string }) {
    const sub = await this.prisma.vendorSubscription.findFirst({ where: { id, vendorId: ctx.vendorId }, select: { gatewayOrderId: true } });
    if (!sub) throw AppError.notFound('Subscription');
    if (sub.gatewayOrderId !== body.razorpay_order_id || !this.gateway.verifyCheckoutSignature(body.razorpay_order_id, body.razorpay_payment_id, body.razorpay_signature)) {
      throw new AppError('VALIDATION_FAILED', 'Payment signature could not be verified', HttpStatus.BAD_REQUEST);
    }
    const gp = await this.gateway.fetchPayment(body.razorpay_payment_id);
    if (gp.order_id !== sub.gatewayOrderId) throw new AppError('VALIDATION_FAILED', 'Payment does not belong to this order', HttpStatus.BAD_REQUEST);
    if (gp.status === 'captured') await this.capturedOnline(sub.gatewayOrderId, gp);
    return this.vendorBilling(ctx.vendorId);
  }

  /** From the app's verify call or the Razorpay webhook, whichever comes first. False when the order is not ours. */
  async capturedOnline(orderId: string, gp: Pick<GatewayPayment, 'id' | 'amount'>): Promise<boolean> {
    const found = await this.prisma.vendorSubscription.findUnique({ where: { gatewayOrderId: orderId }, select: { id: true } });
    if (!found) return false;
    await this.prisma.$transaction(async (tx) => {
      const sub = await this.lockSub(tx, found.id);
      if (sub.gatewayPaymentId === gp.id) return;
      if (sub.paidAt) {
        // An admin marked it paid and the vendor also paid online: finance has to refund one of them.
        this.logger.error(`subscription ${sub.id} paid twice: online payment ${gp.id} needs a refund`);
        await this.audit.record(null, 'subscription.double_payment', 'vendor_subscription', sub.id, { after: { gateway_payment_id: gp.id, amount_minor: gp.amount } }, tx);
        return;
      }
      if (BigInt(gp.amount) !== sub.amountMinor) throw new AppError('BUSINESS_RULE', 'Captured amount does not match the order', HttpStatus.UNPROCESSABLE_ENTITY);
      // Even a replaced (cancelled) order is honoured: the money arrived.
      await this.activateInTx(tx, sub, { method: 'ONLINE', reference: gp.id, recordedBy: null, gatewayPaymentId: gp.id });
    });
    clearHomeCache();
    return true;
  }

  // ── Commission log ──
  /**
   * One row per booking whose commission is final. Commission normally comes out of the money the platform collected
   * online; when the customer paid the vendor directly, the vendor owes it (`DUE`) until an admin marks it paid.
   */
  async commissionLog(q: { vendor_id?: string; state?: string; page: number; page_size: number }) {
    const vendor = q.vendor_id ? Prisma.sql`c.vendor_id = ${q.vendor_id}::uuid` : Prisma.sql`true`;
    const state = q.state ? Prisma.sql`c.state = ${q.state}` : Prisma.sql`true`;
    const rows = await this.prisma.$queryRaw<Array<CommissionRow & { total: bigint }>>`
      SELECT c.*, count(*) OVER () AS total FROM (${COMMISSION_ROWS}) c WHERE ${vendor} AND ${state}
       ORDER BY c.settled_at DESC, c.id LIMIT ${q.page_size} OFFSET ${(q.page - 1) * q.page_size}`;
    const [sum] = await this.prisma.$queryRaw<Array<{ commission: bigint | null; due: bigint | null }>>`
      SELECT sum(c.commission_minor)::bigint AS commission, sum(c.due_minor)::bigint AS due FROM (${COMMISSION_ROWS}) c WHERE ${vendor} AND c.state <> 'REVERSED'`;
    return {
      data: rows.map((r) => ({
        booking_id: r.id,
        code: r.code,
        vendor: { id: r.vendor_id, name: r.vendor_name },
        settled_at: r.settled_at,
        booking_total: money(BigInt(r.gross_minor)),
        rate_bps: r.rate_bps,
        commission: money(BigInt(r.commission_minor)),
        deductions: money(BigInt(r.deductions_minor)),
        due: money(BigInt(r.due_minor)),
        state: r.state,
        paid_at: r.collected_at,
        reference: r.collected_reference,
      })),
      totals: { commission: money(BigInt(sum?.commission ?? 0)), due: money(BigInt(sum?.due ?? 0)) },
      page: { page: q.page, page_size: q.page_size, total: Number(rows[0]?.total ?? 0) },
    };
  }

  /** Vendor handed over what they owe for one booking. Posts the money and closes the row; repeat clicks change nothing. */
  async markCommissionPaid(actor: AuthUser, bookingId: string, reference?: string) {
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM bookings WHERE id = ${bookingId}::uuid FOR UPDATE`;
      const [r] = await tx.$queryRaw<CommissionRow[]>`SELECT c.* FROM (${COMMISSION_ROWS}) c WHERE c.id = ${bookingId}::uuid`;
      if (!r) throw AppError.notFound('Commission');
      if (r.state === 'PAID') return { state: 'PAID' };
      const due = BigInt(r.due_minor);
      if (due <= 0n) throw AppError.rule('Nothing is due: this commission was taken from the vendor’s online earnings');
      const memo = `commission received ${r.code}`;
      await this.ledger.post(
        tx,
        [
          { account: ACCOUNTS.cashCollected, direction: 'D', amountMinor: due, memo },
          { account: ACCOUNTS.vendorPayable(r.vendor_id), direction: 'C', amountMinor: due, memo },
        ],
        { bookingId },
      );
      const paid = { collected_at: new Date().toISOString(), collected_minor: Number(due), collected_by: actor.userId, collected_reference: reference?.trim() || null };
      await tx.$executeRaw`UPDATE bookings SET commission_snapshot = commission_snapshot || ${JSON.stringify(paid)}::jsonb WHERE id = ${bookingId}::uuid`;
      await this.audit.record(actor, 'commission.mark_paid', 'booking', bookingId, { after: paid }, tx);
      return { state: 'PAID' };
    });
  }

  // ── Job ──
  /** Closes ended plans and warns vendors whose plan is about to end (once per subscription). */
  async sweep(now = new Date()): Promise<{ expired: number; warned: number }> {
    const expired = await this.prisma.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<Array<{ id: string; vendor_id: string }>>`
        UPDATE vendor_subscriptions SET status = 'EXPIRED', updated_at = now()
         WHERE status = 'ACTIVE' AND ends_at <= ${now} RETURNING id, vendor_id`;
      for (const r of rows) {
        // A renewal that already follows on keeps the vendor live: nothing to tell them.
        const next = await tx.vendorSubscription.count({ where: { vendorId: r.vendor_id, status: 'ACTIVE', endsAt: { gt: now } } });
        if (!next) await tx.outboxEvent.create({ data: { aggregate: 'subscription', aggregateId: r.id, eventType: 'subscription.expired', payload: {} } });
      }
      return rows.length;
    });
    const soon = new Date(now.getTime() + EXPIRY_NOTICE_DAYS * DAY);
    const s = await this.pushSettings.get();
    const warn = s.subscription_reminders && istHour(now) >= s.subscription_reminder_hour;
    const warned = !warn ? 0 : await this.prisma.$executeRaw`
      INSERT INTO outbox_events (aggregate, aggregate_id, event_type, payload)
      SELECT 'subscription', s.id, 'subscription.expiring', '{}'::jsonb
        FROM vendor_subscriptions s JOIN vendors v ON v.id = s.vendor_id
       WHERE s.status = 'ACTIVE' AND v.billing_mode = 'SUBSCRIPTION' AND s.ends_at > ${now} AND s.ends_at <= ${soon}
         AND NOT EXISTS (SELECT 1 FROM vendor_subscriptions n WHERE n.vendor_id = s.vendor_id AND n.status = 'ACTIVE' AND n.ends_at > s.ends_at)
         AND NOT EXISTS (SELECT 1 FROM outbox_events o WHERE o.aggregate = 'subscription' AND o.aggregate_id = s.id AND o.event_type = 'subscription.expiring')`;
    if (expired) clearHomeCache();
    return { expired, warned };
  }

  // ── internals ──
  private async subscription(id: string) {
    return subView(await this.prisma.vendorSubscription.findUniqueOrThrow({ where: { id }, include: subInclude }));
  }

  private async insertUnpaid(vendorId: string, planId: string, method: BillingPayMethod) {
    const plan = await this.prisma.subscriptionPlan.findFirst({ where: { id: planId, isActive: true } });
    if (!plan) throw AppError.rule('This plan is not available', [{ field: 'plan_id', issue: 'not_found' }]);
    try {
      return await this.prisma.vendorSubscription.create({
        data: { vendorId, planId, status: 'PENDING_PAYMENT', startsAt: new Date(), amountMinor: plan.priceMinor, currency: plan.currency, paymentMethod: method },
        include: subInclude,
      });
    } catch (e) {
      // Partial unique index: one unpaid subscription per vendor.
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
        throw AppError.conflict('IN_USE', 'This vendor already has a subscription waiting for payment. Set it as paid or cancel it first.');
      }
      throw e;
    }
  }

  private async lockSub(tx: Tx, id: string) {
    await tx.$queryRaw`SELECT id FROM vendor_subscriptions WHERE id = ${id}::uuid FOR UPDATE`;
    const sub = await tx.vendorSubscription.findUnique({ where: { id }, include: { plan: true } });
    if (!sub) throw AppError.notFound('Subscription');
    return sub;
  }

  /** Paid → the plan runs from now, or from the end of the plan already paid for (early renewal loses no days). */
  private async activateInTx(
    tx: Tx,
    sub: Awaited<ReturnType<BillingService['lockSub']>>,
    pay: { method: BillingPayMethod; reference: string | null; recordedBy: string | null; gatewayPaymentId?: string },
  ) {
    // Vendor row lock: two payments for one vendor can't both start from the same end date.
    await tx.$queryRaw`SELECT id FROM vendors WHERE id = ${sub.vendorId}::uuid FOR UPDATE`;
    const now = new Date();
    const last = await tx.vendorSubscription.findFirst({ where: { vendorId: sub.vendorId, status: 'ACTIVE', endsAt: { gt: now } }, orderBy: { endsAt: 'desc' }, select: { endsAt: true } });
    const startsAt = last?.endsAt ?? now;
    await tx.vendorSubscription.update({
      where: { id: sub.id },
      data: {
        status: 'ACTIVE',
        startsAt,
        endsAt: periodEnd(startsAt, sub.plan.interval),
        paidAt: now,
        cancelledAt: null,
        paymentMethod: pay.method,
        paymentReference: pay.reference?.slice(0, 80) ?? null,
        recordedBy: pay.recordedBy,
        gatewayPaymentId: pay.gatewayPaymentId,
      },
    });
    await tx.vendor.update({ where: { id: sub.vendorId }, data: { billingMode: 'SUBSCRIPTION', subscriptionPlanId: sub.planId } });
    if (sub.amountMinor > 0n) {
      const { net, gst } = splitGst(sub.amountMinor);
      const ref = sub.id.slice(0, 8);
      await this.ledger.post(
        tx,
        [
          { account: pay.gatewayPaymentId ? ACCOUNTS.gatewayClearing : ACCOUNTS.cashCollected, direction: 'D', amountMinor: sub.amountMinor, memo: `subscription ${ref}` },
          { account: ACCOUNTS.subscriptionRevenue, direction: 'C', amountMinor: net, memo: `subscription ${ref}` },
          { account: ACCOUNTS.gstOutput, direction: 'C', amountMinor: gst, memo: `GST on subscription ${ref}` },
        ],
        {},
      );
    }
    await tx.outboxEvent.create({ data: { aggregate: 'subscription', aggregateId: sub.id, eventType: 'subscription.activated', payload: { amount_minor: Number(sub.amountMinor) } } });
  }
}

const subInclude = { plan: true, vendor: { select: { id: true, businessName: true, status: true } } } satisfies Prisma.VendorSubscriptionInclude;
type SubRow = Prisma.VendorSubscriptionGetPayload<{ include: typeof subInclude }>;

function subView(s: SubRow) {
  const ended = s.status === 'ACTIVE' && !!s.endsAt && s.endsAt <= new Date();
  return {
    id: s.id,
    vendor: { id: s.vendor.id, name: s.vendor.businessName, status: s.vendor.status },
    plan: { id: s.planId, name: t(s.plan.name, 'en'), interval: s.plan.interval },
    status: ended ? ('EXPIRED' as const) : s.status,
    amount: money(s.amountMinor, s.currency),
    method: s.paymentMethod,
    reference: s.paymentReference,
    paid_at: s.paidAt,
    starts_at: s.paidAt ? s.startsAt : null,
    ends_at: s.endsAt,
    created_at: s.createdAt,
  };
}

const cleanFeatures = (f: string[]) => f.map((x) => x.trim()).filter(Boolean);

function planView(p: { id: string; name: unknown; priceMinor: bigint; currency: string; interval: PlanInterval; commissionBps: number; features: string[]; isActive: boolean }) {
  return { id: p.id, name: t(p.name, 'en'), price: money(p.priceMinor, p.currency), interval: p.interval, commission_bps: p.commissionBps, features: p.features, is_active: p.isActive };
}
