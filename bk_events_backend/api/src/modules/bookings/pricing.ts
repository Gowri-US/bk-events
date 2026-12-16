import { AppError, type ErrorDetail } from '../../common/errors/app-error.js';
import type { ItemType, PriceModel } from '../../generated/prisma/enums.js';

/**
 * Pure price engine (docs/07 §11.7, docs/01 §4.3). All amounts in paise (bigint).
 * GST applies to service lines only when the vendor is GST-registered; the platform fee always carries 18 % GST.
 */
export interface PricingInput {
  slot?: { name: string; priceMinor: bigint | null } | null;
  pkg: { id: string; name: string; priceModel: PriceModel; priceMinor: bigint; minQty: number; maxQty: number | null; includedHours: number | null } | null;
  addons: Array<{ id: string; name: string; priceModel: PriceModel; priceMinor: bigint; maxQty: number | null; qty: number }>;
  guests?: number;
  hours?: number; // duration of a timed booking
  days?: number;
  nights?: number;
  units?: number; // rooms / vehicles
  estKm?: number;
  gstBps: number;
  sacCode: string | null;
  vendorGstRegistered: boolean;
  feeMinor: bigint;
  feeGstBps: number;
  advancePct: number;
  balanceDueDays: number;
  eventStart: Date;
  now: Date;
}

export interface PriceLine {
  type: ItemType;
  ref_id: string | null;
  name: string;
  qty: number;
  unit_price_minor: bigint;
  amount_minor: bigint;
  tax_rate_bps: number;
  tax_minor: bigint;
  sac_code: string | null;
}

export interface PriceBreakdown {
  lines: PriceLine[];
  subtotal_minor: bigint; // service lines before tax
  tax_minor: bigint; // GST on service lines
  fee_minor: bigint; // platform fee incl. its GST (non-refundable)
  fee_tax_minor: bigint;
  discount_minor: bigint;
  total_minor: bigint;
  /** discount_minor: platform-funded coupon share inside this payment (ledger needs it at capture). */
  schedule: Array<{ kind: 'ADVANCE' | 'BALANCE' | 'FULL'; amount_minor: bigint; due_at: Date | null; discount_minor?: bigint }>;
  /** Customer pays the vendor directly; nothing is collected by the platform. */
  payment_offline?: boolean;
}

/**
 * Price when no money goes through the platform (vendor's own booking, or online payment switched off):
 * no convenience fee, one amount the customer pays the vendor directly. `payment_offline` is stored with the
 * quote and the booking, so each booking keeps the mode it was made in.
 */
export function payVendorDirectly(b: PriceBreakdown): PriceBreakdown {
  const total = b.total_minor - b.fee_minor;
  return {
    ...b,
    lines: b.lines.filter((l) => l.type !== 'FEE'),
    fee_minor: 0n,
    fee_tax_minor: 0n,
    total_minor: total,
    schedule: [{ kind: 'FULL', amount_minor: total, due_at: null }],
    payment_offline: true,
  };
}

/** Round half up to whole paise. */
export function pct(amount: bigint, bps: number): bigint {
  return (amount * BigInt(bps) + 5_000n) / 10_000n;
}

/** Round up to the next whole rupee (100 paise). */
function ceilRupee(minor: bigint): bigint {
  return ((minor + 99n) / 100n) * 100n;
}

/** Quantity a price model charges for. */
export function chargeQty(model: PriceModel, i: Pick<PricingInput, 'guests' | 'hours' | 'days' | 'nights' | 'units' | 'estKm'>, includedHours?: number | null): number | null {
  switch (model) {
    case 'FLAT':
      return 1;
    case 'PER_PERSON':
      return i.guests ?? null;
    case 'PER_HOUR':
      if (i.hours == null) return null;
      return Math.max(Math.ceil(i.hours), includedHours ? Math.ceil(includedHours) : 1);
    case 'PER_DAY':
      return i.days ?? (i.hours != null ? Math.max(1, Math.ceil(i.hours / 24)) : 1);
    case 'PER_NIGHT':
      return i.nights == null ? null : i.nights * (i.units ?? 1);
    case 'PER_KM':
      return i.estKm ?? null;
  }
}

export function price(input: PricingInput): PriceBreakdown {
  const issues: ErrorDetail[] = [];
  const lines: PriceLine[] = [];
  const serviceTax = input.vendorGstRegistered ? input.gstBps : 0;
  const line = (type: ItemType, refId: string | null, name: string, qty: number, unit: bigint): PriceLine => {
    const amount = unit * BigInt(qty);
    return { type, ref_id: refId, name, qty, unit_price_minor: unit, amount_minor: amount, tax_rate_bps: serviceTax, tax_minor: pct(amount, serviceTax), sac_code: input.sacCode };
  };

  // Slot price (auditoriums price by slot, docs/04 B4); package price adds on top when non-zero.
  if (input.slot?.priceMinor != null) lines.push(line('PACKAGE', null, input.slot.name, 1, input.slot.priceMinor));
  if (input.pkg && (input.pkg.priceMinor > 0n || !input.slot?.priceMinor)) {
    const q = chargeQty(input.pkg.priceModel, input, input.pkg.includedHours);
    if (q == null) issues.push({ field: 'package', issue: `${input.pkg.priceModel.toLowerCase()} pricing needs ${needs(input.pkg.priceModel)}` });
    else {
      if (q < input.pkg.minQty) issues.push({ field: 'package', issue: `minimum ${input.pkg.minQty}` });
      if (input.pkg.maxQty != null && q > input.pkg.maxQty) issues.push({ field: 'package', issue: `maximum ${input.pkg.maxQty}` });
      lines.push(line('PACKAGE', input.pkg.id, input.pkg.name, q, input.pkg.priceMinor));
    }
  }
  for (const a of input.addons) {
    const base = chargeQty(a.priceModel, input);
    if (base == null) {
      issues.push({ field: `addons.${a.id}`, issue: `needs ${needs(a.priceModel)}` });
      continue;
    }
    if (a.maxQty != null && a.qty > a.maxQty) issues.push({ field: `addons.${a.id}`, issue: `maximum ${a.maxQty}` });
    lines.push(line('ADDON', a.id, a.name, base * a.qty, a.priceMinor));
  }
  if (lines.length === 0) issues.push({ field: 'package_id', issue: 'nothing_to_charge' });
  if (issues.length) throw AppError.rule('Cannot price this request', issues);

  const subtotal = lines.reduce((n, l) => n + l.amount_minor, 0n);
  const tax = lines.reduce((n, l) => n + l.tax_minor, 0n);
  const feeTax = pct(input.feeMinor, input.feeGstBps);
  const fee = input.feeMinor + feeTax;
  lines.push({ type: 'FEE', ref_id: null, name: 'Convenience fee', qty: 1, unit_price_minor: input.feeMinor, amount_minor: input.feeMinor, tax_rate_bps: input.feeGstBps, tax_minor: feeTax, sac_code: '998599' });

  const serviceTotal = subtotal + tax;
  const total = serviceTotal + fee;
  const balanceDue = new Date(input.eventStart.getTime() - input.balanceDueDays * 86_400_000);
  // Too close to the event for a balance window → full payment up front.
  const fullNow = balanceDue.getTime() <= input.now.getTime() || input.advancePct >= 100;
  const advance = fullNow ? serviceTotal : ceilRupee(pct(serviceTotal, input.advancePct * 100));
  const schedule: PriceBreakdown['schedule'] = fullNow || advance >= serviceTotal
    ? [{ kind: 'FULL', amount_minor: total, due_at: null }]
    : [
        { kind: 'ADVANCE', amount_minor: advance + fee, due_at: null },
        { kind: 'BALANCE', amount_minor: serviceTotal - advance, due_at: balanceDue },
      ];

  return { lines, subtotal_minor: subtotal, tax_minor: tax, fee_minor: fee, fee_tax_minor: feeTax, discount_minor: 0n, total_minor: total, schedule };
}

/**
 * Platform-funded coupon (docs/13 §18.4 example B): the customer pays less, the vendor's taxable value and
 * commission base don't change — the platform makes up the difference. Taken from the advance first.
 */
export function applyDiscount(b: PriceBreakdown, discountMinor: bigint, label: string): PriceBreakdown {
  const serviceTotal = b.subtotal_minor + b.tax_minor;
  const discount = discountMinor > serviceTotal ? serviceTotal : discountMinor < 0n ? 0n : discountMinor;
  if (discount === 0n) return b;
  let left = discount;
  const schedule = b.schedule.map((s) => {
    const servicePart = s.kind === 'BALANCE' ? s.amount_minor : s.amount_minor - b.fee_minor; // fee rides on the first payment
    const take = left < servicePart ? left : servicePart;
    left -= take;
    return { ...s, amount_minor: s.amount_minor - take, discount_minor: take };
  });
  return {
    ...b,
    lines: [...b.lines, { type: 'DISCOUNT', ref_id: null, name: label, qty: 1, unit_price_minor: -discount, amount_minor: -discount, tax_rate_bps: 0, tax_minor: 0n, sac_code: null }],
    discount_minor: discount,
    total_minor: b.total_minor - discount,
    schedule,
  };
}

function needs(model: PriceModel): string {
  return { FLAT: '-', PER_PERSON: 'guests', PER_HOUR: 'start/end time', PER_DAY: 'dates', PER_NIGHT: 'check-in/out', PER_KM: 'est_km' }[model];
}

/** JSON-safe snapshot (bigint → number; all values < 2^53). */
export function serializeBreakdown(b: PriceBreakdown) {
  return JSON.parse(JSON.stringify(b, (_, v: unknown) => (typeof v === 'bigint' ? Number(v) : v))) as Record<string, unknown>;
}
