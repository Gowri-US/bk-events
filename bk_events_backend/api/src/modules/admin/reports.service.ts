import { Injectable } from '@nestjs/common';
import { istMonthRange } from '../../common/business-defaults.js';
import { AppError } from '../../common/errors/app-error.js';
import { t } from '../../common/i18n.js';
import { PrismaService } from '../../infra/prisma/prisma.service.js';
import type { Period } from './dashboard.service.js';

const MAX_ROWS = 10_000;

/**
 * CSV with spreadsheet-formula injection protection: cells starting with = + - @ (or tab/CR) are prefixed
 * with an apostrophe so Excel/Sheets treat them as text (OWASP CSV injection).
 */
export function toCsv(header: string[], rows: Array<Array<string | number | null | undefined>>): string {
  const cell = (v: string | number | null | undefined) => {
    if (v === null || v === undefined) return '';
    let s = String(v);
    if (typeof v === 'string' && /^[=+\-@\t\r]/.test(s)) s = `'${s}`;
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return [header, ...rows].map((r) => r.map(cell).join(',')).join('\r\n') + '\r\n';
}

const rupees = (minor: bigint | number | null | undefined) => (minor === null || minor === undefined ? '' : (Number(minor) / 100).toFixed(2));

/** Finance & ops reports (docs/05 C7, docs/14 A13). Synchronous up to 10k rows; async export jobs later. */
@Injectable()
export class ReportsService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Monthly tax summary per vendor from settled commission snapshots: basis for GSTR-8 (TCS),
   * Form 26Q (TDS 194-O) and the commission invoices to vendors. Needs CA review before filing [A].
   */
  async taxSummary(month: string) {
    if (!/^\d{4}-\d{2}$/.test(month)) throw AppError.rule('month must be YYYY-MM');
    const { from, to } = istMonthRange(month);
    const rows = await this.prisma.$queryRaw<
      Array<{ vendor_id: string; business_name: string; gstin: string | null; pan_last4: string | null; bookings: bigint; taxable: bigint; gross: bigint; commission: bigint; commission_gst: bigint; tcs: bigint; tds: bigint }>
    >`
      SELECT v.id AS vendor_id, v.business_name, v.gstin, v.pan_last4, count(*) AS bookings,
             sum((b.commission_snapshot ->> 'taxable_minor')::bigint) AS taxable,
             sum((b.commission_snapshot ->> 'gross_minor')::bigint) AS gross,
             sum((b.commission_snapshot ->> 'commission_minor')::bigint) AS commission,
             sum((b.commission_snapshot ->> 'commission_gst_minor')::bigint) AS commission_gst,
             sum((b.commission_snapshot ->> 'tcs_minor')::bigint) AS tcs,
             sum((b.commission_snapshot ->> 'tds_minor')::bigint) AS tds
        FROM bookings b JOIN vendors v ON v.id = b.vendor_id
       WHERE b.commission_snapshot ? 'settled_at' AND NOT (b.commission_snapshot ? 'reversed_at')
         AND (b.commission_snapshot ->> 'settled_at')::timestamptz >= ${from}
         AND (b.commission_snapshot ->> 'settled_at')::timestamptz < ${to}
       GROUP BY v.id, v.business_name, v.gstin, v.pan_last4
       ORDER BY v.business_name`;
    const n = (x: bigint | null) => Number(x ?? 0n);
    const totals = rows.reduce(
      (acc, r) => ({ taxable: acc.taxable + n(r.taxable), commission: acc.commission + n(r.commission), commission_gst: acc.commission_gst + n(r.commission_gst), tcs: acc.tcs + n(r.tcs), tds: acc.tds + n(r.tds) }),
      { taxable: 0, commission: 0, commission_gst: 0, tcs: 0, tds: 0 },
    );
    return {
      month,
      totals_minor: totals,
      vendors: rows.map((r) => ({
        vendor_id: r.vendor_id,
        name: r.business_name,
        gstin: r.gstin,
        pan_last4: r.pan_last4,
        bookings: Number(r.bookings),
        taxable_minor: n(r.taxable),
        gross_minor: n(r.gross),
        commission_minor: n(r.commission),
        commission_gst_minor: n(r.commission_gst),
        tcs_minor: n(r.tcs),
        tds_minor: n(r.tds),
      })),
    };
  }

  taxSummaryCsv(report: Awaited<ReturnType<ReportsService['taxSummary']>>): string {
    return toCsv(
      ['vendor_id', 'vendor', 'gstin', 'pan_last4', 'bookings', 'taxable_inr', 'gross_inr', 'commission_inr', 'gst_on_commission_inr', 'tcs_inr', 'tds_194o_inr'],
      report.vendors.map((v) => [v.vendor_id, v.name, v.gstin, v.pan_last4, v.bookings, rupees(v.taxable_minor), rupees(v.gross_minor), rupees(v.commission_minor), rupees(v.commission_gst_minor), rupees(v.tcs_minor), rupees(v.tds_minor)]),
    );
  }

  /** Bookings export for ops/finance. */
  async bookingsCsv(p: Period, cityId?: string): Promise<string> {
    const rows = await this.prisma.booking.findMany({
      where: { createdAt: { gte: p.from, lt: p.to }, ...(cityId && { service: { cityId } }) },
      orderBy: { createdAt: 'asc' },
      take: MAX_ROWS + 1,
      select: {
        code: true, status: true, paymentStatus: true, createdAt: true, startsAt: true, guestCount: true,
        totalMinor: true, paidMinor: true, refundedMinor: true, feeMinor: true, commissionSnapshot: true,
        customer: { select: { fullName: true } }, vendor: { select: { businessName: true } },
        service: { select: { title: true, category: { select: { slug: true } }, city: { select: { slug: true } } } },
      },
    });
    if (rows.length > MAX_ROWS) throw AppError.rule(`More than ${MAX_ROWS} rows; narrow the date range`);
    return toCsv(
      ['code', 'created_at', 'event_at', 'status', 'payment_status', 'customer', 'vendor', 'service', 'category', 'city', 'guests', 'total_inr', 'paid_inr', 'refunded_inr', 'fee_inr', 'commission_rate_pct', 'commission_inr'],
      rows.map((b) => {
        const s = (b.commissionSnapshot ?? {}) as Record<string, number | undefined>;
        return [
          b.code, b.createdAt.toISOString(), b.startsAt.toISOString(), b.status, b.paymentStatus, b.customer.fullName, b.vendor.businessName,
          t(b.service.title, 'en'), b.service.category.slug, b.service.city.slug, b.guestCount,
          rupees(b.totalMinor), rupees(b.paidMinor), rupees(b.refundedMinor), rupees(b.feeMinor),
          s.rate_bps !== undefined ? s.rate_bps / 100 : '', rupees(s.commission_minor),
        ];
      }),
    );
  }
}
