import { Injectable } from '@nestjs/common';
import { BUSINESS_DEFAULTS } from '../../common/business-defaults.js';
import { PrismaService } from '../../infra/prisma/prisma.service.js';
import type { Prisma } from '../../generated/prisma/client.js';
import { pct } from '../bookings/pricing.js';
import { ACCOUNTS, LedgerService } from './ledger.service.js';

type Tx = Prisma.TransactionClient;

/** Frozen on the booking at creation (docs/13 §18.4) so later rule changes never alter it. */
export interface CommissionSnapshot {
  rate_bps: number;
  source: 'SUBSCRIPTION_PLAN' | 'VENDOR_OVERRIDE' | 'VENDOR_RULE' | 'PLAN_RULE' | 'CATEGORY_RULE' | 'CATEGORY_DEFAULT' | 'PLATFORM_RULE' | 'PLATFORM_DEFAULT';
  rule_id: string | null;
  min_minor: number | null;
  max_minor: number | null;
  base: 'TAXABLE_SERVICE_VALUE';
  vendor_gst_registered: boolean;
  settled_at?: string; // set once deductions are posted
}

export interface Deductions {
  commission: bigint;
  commissionGst: bigint;
  tcs: bigint;
  tds: bigint;
  total: bigint;
}

/**
 * Pure deduction maths (docs/01 §4.3 example: taxable ₹1,20,000, gross ₹1,41,600 at 6 % →
 * commission ₹7,200, GST ₹1,296, TCS ₹1,200, TDS ₹141.60).
 */
export function computeDeductions(taxableMinor: bigint, grossMinor: bigint, snap: Pick<CommissionSnapshot, 'rate_bps' | 'min_minor' | 'max_minor' | 'vendor_gst_registered'>): Deductions {
  let commission = pct(taxableMinor, snap.rate_bps);
  if (snap.min_minor != null && commission < BigInt(snap.min_minor)) commission = BigInt(snap.min_minor);
  if (snap.max_minor != null && commission > BigInt(snap.max_minor)) commission = BigInt(snap.max_minor);
  if (commission > taxableMinor) commission = taxableMinor;
  const commissionGst = pct(commission, BUSINESS_DEFAULTS.commissionGstBps);
  const tcs = snap.vendor_gst_registered ? pct(taxableMinor, BUSINESS_DEFAULTS.tcsBps) : 0n;
  const tds = pct(grossMinor, BUSINESS_DEFAULTS.tdsBps);
  return { commission, commissionGst, tcs, tds, total: commission + commissionGst + tcs + tds };
}

/**
 * Commission resolution + settlement postings. Revenue is recognised when the service is delivered
 * (COMPLETED) or when a cancellation leaves money with the vendor (docs/13 §18.4).
 */
@Injectable()
export class CommissionsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly ledger: LedgerService,
  ) {}

  /** subscription plan rate → vendor override → vendor rule → plan rule → category rule (sub, then main) → category default → platform rule → default. */
  async snapshotFor(serviceId: string, at = new Date()): Promise<CommissionSnapshot> {
    const s = await this.prisma.service.findUniqueOrThrow({
      where: { id: serviceId },
      select: {
        vendor: { select: { id: true, gstin: true, commissionOverrideBps: true, subscriptionPlanId: true, billingMode: true, subscriptionPlan: { select: { commissionBps: true } } } },
        category: { select: { id: true, parentId: true, defaultCommissionBps: true } },
      },
    });
    const base = { base: 'TAXABLE_SERVICE_VALUE' as const, vendor_gst_registered: !!s.vendor.gstin, min_minor: null, max_minor: null };
    // Subscribers pay their plan's rate (often 0 %) instead of the marketplace commission (docs/20 §3.2).
    if (s.vendor.billingMode === 'SUBSCRIPTION') return { ...base, rate_bps: s.vendor.subscriptionPlan?.commissionBps ?? 0, source: 'SUBSCRIPTION_PLAN', rule_id: null };
    if (s.vendor.commissionOverrideBps != null) return { ...base, rate_bps: s.vendor.commissionOverrideBps, source: 'VENDOR_OVERRIDE', rule_id: null };

    const active = { validFrom: { lte: at }, OR: [{ validTo: null }, { validTo: { gt: at } }] };
    const pick = (scope: 'VENDOR' | 'PLAN' | 'CATEGORY' | 'PLATFORM', scopeId: string | null) =>
      this.prisma.commissionRule.findFirst({ where: { scope, scopeId, ...active }, orderBy: { validFrom: 'desc' } });
    const asSnap = (r: { id: string; rateBps: number; minMinor: bigint | null; maxMinor: bigint | null }, source: CommissionSnapshot['source']): CommissionSnapshot => ({
      ...base,
      rate_bps: r.rateBps,
      source,
      rule_id: r.id,
      min_minor: r.minMinor === null ? null : Number(r.minMinor),
      max_minor: r.maxMinor === null ? null : Number(r.maxMinor),
    });

    const vendorRule = await pick('VENDOR', s.vendor.id);
    if (vendorRule) return asSnap(vendorRule, 'VENDOR_RULE');
    if (s.vendor.subscriptionPlanId) {
      const planRule = await pick('PLAN', s.vendor.subscriptionPlanId);
      if (planRule) return asSnap(planRule, 'PLAN_RULE');
    }
    for (const catId of [s.category.id, s.category.parentId].filter((x): x is string => !!x)) {
      const r = await pick('CATEGORY', catId);
      if (r) return asSnap(r, 'CATEGORY_RULE');
    }
    if (s.category.defaultCommissionBps != null) return { ...base, rate_bps: s.category.defaultCommissionBps, source: 'CATEGORY_DEFAULT', rule_id: null };
    const platform = await pick('PLATFORM', null);
    if (platform) return asSnap(platform, 'PLATFORM_RULE');
    return { ...base, rate_bps: BUSINESS_DEFAULTS.platformCommissionBps, source: 'PLATFORM_DEFAULT', rule_id: null };
  }

  /** On COMPLETED: deductions on the full service value, once. Returns null if already settled. */
  async settleCompletionInTx(tx: Tx, bookingId: string): Promise<Deductions | null> {
    const b = await tx.booking.findUniqueOrThrow({ where: { id: bookingId }, select: { id: true, code: true, vendorId: true, subtotalMinor: true, taxMinor: true, commissionSnapshot: true } });
    return this.post(tx, b, b.subtotalMinor, b.subtotalMinor + b.taxMinor, 'completion');
  }

  /**
   * On cancellation with money kept by the vendor (customer cancelled late): deductions on the retained
   * service amount only (docs/01 §4.5). Vendor-caused cancellations add a penalty instead (docs/07 §11.10).
   */
  async settleCancellationInTx(tx: Tx, bookingId: string, retainedServiceGrossMinor: bigint, vendorPenaltyMinor: bigint): Promise<void> {
    const b = await tx.booking.findUniqueOrThrow({ where: { id: bookingId }, select: { id: true, code: true, vendorId: true, subtotalMinor: true, taxMinor: true, commissionSnapshot: true } });
    if (retainedServiceGrossMinor > 0n) {
      const gross = b.subtotalMinor + b.taxMinor;
      const taxable = gross > 0n ? (retainedServiceGrossMinor * b.subtotalMinor) / gross : 0n;
      await this.post(tx, b, taxable, retainedServiceGrossMinor, 'cancellation');
    }
    if (vendorPenaltyMinor > 0n) {
      await this.ledger.post(
        tx,
        [
          { account: ACCOUNTS.vendorPayable(b.vendorId), direction: 'D', amountMinor: vendorPenaltyMinor, memo: `cancellation penalty ${b.code}` },
          { account: ACCOUNTS.penalty, direction: 'C', amountMinor: vendorPenaltyMinor, memo: `cancellation penalty ${b.code}` },
        ],
        { bookingId: b.id },
      );
    }
  }

  /**
   * Full refund after completion (dispute upheld): give back the deductions taken at completion so the
   * vendor isn't charged commission/taxes on money they returned. Idempotent via `reversed_at`.
   */
  async reverseSettlementInTx(tx: Tx, bookingId: string): Promise<boolean> {
    const b = await tx.booking.findUniqueOrThrow({ where: { id: bookingId }, select: { id: true, code: true, vendorId: true, commissionSnapshot: true } });
    const s = b.commissionSnapshot as unknown as (CommissionSnapshot & Record<string, number | string | undefined>) | null;
    if (!s?.settled_at || s.reversed_at) return false;
    const amt = (k: string) => BigInt(Number(s[k] ?? 0));
    const total = amt('commission_minor') + amt('commission_gst_minor') + amt('tcs_minor') + amt('tds_minor');
    await this.ledger.post(
      tx,
      [
        { account: ACCOUNTS.commission, direction: 'D', amountMinor: amt('commission_minor'), memo: `commission reversal ${b.code}` },
        { account: ACCOUNTS.gstOutput, direction: 'D', amountMinor: amt('commission_gst_minor'), memo: `GST reversal ${b.code}` },
        { account: ACCOUNTS.tcsPayable, direction: 'D', amountMinor: amt('tcs_minor'), memo: `TCS reversal ${b.code}` },
        { account: ACCOUNTS.tdsPayable, direction: 'D', amountMinor: amt('tds_minor'), memo: `TDS reversal ${b.code}` },
        { account: ACCOUNTS.vendorPayable(b.vendorId), direction: 'C', amountMinor: total, memo: `deductions reversed ${b.code}` },
      ],
      { bookingId: b.id },
    );
    await tx.booking.update({ where: { id: b.id }, data: { commissionSnapshot: { ...s, reversed_at: new Date().toISOString() } as unknown as Prisma.InputJsonValue } });
    return true;
  }

  private async post(
    tx: Tx,
    b: { id: string; code: string; vendorId: string; commissionSnapshot: Prisma.JsonValue },
    taxable: bigint,
    gross: bigint,
    reason: 'completion' | 'cancellation',
  ): Promise<Deductions | null> {
    const snap = b.commissionSnapshot as unknown as CommissionSnapshot | null;
    if (!snap) throw new Error(`Booking ${b.code} has no commission snapshot`);
    if (snap.settled_at) return null; // idempotent
    const d = computeDeductions(taxable, gross, snap);
    await this.ledger.post(
      tx,
      [
        { account: ACCOUNTS.vendorPayable(b.vendorId), direction: 'D', amountMinor: d.total, memo: `deductions (${reason}) ${b.code}` },
        { account: ACCOUNTS.commission, direction: 'C', amountMinor: d.commission, memo: `commission ${snap.rate_bps / 100}% ${b.code}` },
        { account: ACCOUNTS.gstOutput, direction: 'C', amountMinor: d.commissionGst, memo: `GST on commission ${b.code}` },
        { account: ACCOUNTS.tcsPayable, direction: 'C', amountMinor: d.tcs, memo: `TCS ${b.code}` },
        { account: ACCOUNTS.tdsPayable, direction: 'C', amountMinor: d.tds, memo: `TDS 194-O ${b.code}` },
      ],
      { bookingId: b.id },
    );
    await tx.booking.update({
      where: { id: b.id },
      data: {
        commissionSnapshot: {
          ...snap,
          settled_at: new Date().toISOString(),
          settled_on: reason,
          taxable_minor: Number(taxable),
          gross_minor: Number(gross),
          commission_minor: Number(d.commission),
          commission_gst_minor: Number(d.commissionGst),
          tcs_minor: Number(d.tcs),
          tds_minor: Number(d.tds),
        } as unknown as Prisma.InputJsonValue,
      },
    });
    return d;
  }
}
