/**
 * Business limits pending the Settings module (docs/00-INDEX open decisions [D]).
 * Move to platform_settings once SettingsModule exists; keep these as fallbacks.
 */
export const BUSINESS_DEFAULTS = {
  advancePctMin: 10,
  advancePctMax: 50,
  maxServiceImages: 30,
  maxServiceVideos: 3,
  maxPackagesPerService: 20,
  maxAddonsPerService: 30,

  // Booking engine (docs/07 §11.4, docs/01 R-04/R-05) — open decisions [D]
  requestSlaHours: 48, // vendor must answer a request within this
  paymentWindowMin: 30, // HARD hold after vendor accepts
  instantHoldMin: 15, // HARD hold for instant book
  quoteTtlMin: 10,
  maxOpenRequestsPerDate: 5, // anti-abuse per customer per event date
  convenienceFeeMinor: 19_900, // ₹199 per booking, non-refundable [D]
  platformGstBps: 1_800, // GST on platform fee
  disputeWindowHours: 48,

  // Commission & settlement (docs/13 §18.4–18.7) — tax rates need CA sign-off [A]
  platformCommissionBps: 1_000, // fallback when no rule/category default applies
  commissionGstBps: 1_800, // GST on platform commission (platform → vendor invoice)
  tcsBps: 100, // GST §52 TCS, GST-registered vendors only
  tdsBps: 10, // Income-tax §194-O, 0.1 % of gross
  payoutMinMinor: 50_000, // ₹500
  payoutDualApprovalMinor: 50_000_000, // ₹5 lakh: needs a second finance approver [D]
} as const;

/** Money is integer paise in DB (bigint) and API (`*_minor` numbers, always < 2^53). */
export function money(minor: bigint | number | null | undefined, currency = 'INR') {
  if (minor === null || minor === undefined) return null;
  const n = Number(minor);
  return { amount_minor: n, currency, formatted: formatInr(n, currency) };
}

export function formatInr(minor: number, currency = 'INR'): string {
  return new Intl.NumberFormat('en-IN', { style: 'currency', currency, maximumFractionDigits: minor % 100 === 0 ? 0 : 2 }).format(minor / 100);
}

/**
 * IST calendar month "YYYY-MM" → [from, to) instants. Built from strings, not Date arithmetic:
 * `setMonth` on the 1st-of-month-IST instant (the 31st/30th 18:30 UTC) overflows into the wrong month.
 */
export function istMonthRange(month: string): { from: Date; to: Date } {
  const [y, m] = month.split('-').map(Number);
  const next = m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`;
  return { from: new Date(`${month}-01T00:00:00+05:30`), to: new Date(`${next}-01T00:00:00+05:30`) };
}
