import { Injectable } from '@nestjs/common';
import { money } from '../../common/business-defaults.js';
import { AppError } from '../../common/errors/app-error.js';
import { t } from '../../common/i18n.js';
import { PrismaService } from '../../infra/prisma/prisma.service.js';
import { Prisma } from '../../generated/prisma/client.js';

const CACHE_MS = 60_000;
const MAX_DAYS = 366;
const COMMITTED = Prisma.sql`('CONFIRMED','IN_PROGRESS','COMPLETED','DISPUTED')`;

export interface Period {
  from: Date;
  to: Date; // exclusive
}

/** Previous period of equal length, for Δ% tiles. */
export function previousPeriod(p: Period): Period {
  const len = p.to.getTime() - p.from.getTime();
  return { from: new Date(p.from.getTime() - len), to: p.from };
}

export function delta(current: number, previous: number): number | null {
  if (previous === 0) return current === 0 ? 0 : null; // "new" — no meaningful %
  return Math.round(((current - previous) / previous) * 1000) / 10;
}

/** Defaults to the last 30 days (IST calendar days). */
export function parsePeriod(from?: string, to?: string, now = new Date()): Period {
  const endDay = to ?? new Date(now.getTime() + 5.5 * 3_600_000).toISOString().slice(0, 10);
  const end = new Date(`${endDay}T00:00:00+05:30`);
  end.setUTCDate(end.getUTCDate() + 1);
  const start = from ? new Date(`${from}T00:00:00+05:30`) : new Date(end.getTime() - 30 * 86_400_000);
  if (!(end > start)) throw AppError.rule('from must be before to', [{ field: 'from', issue: 'after_to' }]);
  if (end.getTime() - start.getTime() > MAX_DAYS * 86_400_000) throw AppError.rule(`At most ${MAX_DAYS} days`, [{ field: 'from', issue: 'range_too_long' }]);
  return { from: start, to: end };
}

/** Admin dashboard (docs/05 C1, docs/14 A2): KPI tiles with Δ vs previous period, trends, work queues. */
@Injectable()
export class DashboardService {
  private cache = new Map<string, { at: number; value: unknown }>();

  constructor(private readonly prisma: PrismaService) {}

  /**
   * Admin notification feed: vendor sign-ups, new customers and new bookings, newest first.
   * `since` defaults to 7 days ago; capped at 30 items per kind. The client polls with the returned `now`.
   */
  async activity(since?: Date) {
    const now = new Date();
    const from = since && since.getTime() > now.getTime() - 30 * 86_400_000 ? since : new Date(now.getTime() - 7 * 86_400_000);
    const take = 30;
    const [vendors, customers, bookings] = await Promise.all([
      this.prisma.vendor.findMany({
        where: { createdAt: { gt: from }, deletedAt: null },
        orderBy: { createdAt: 'desc' },
        take,
        select: { id: true, businessName: true, status: true, createdAt: true, city: { select: { name: true } } },
      }),
      this.prisma.user.findMany({
        where: { createdAt: { gt: from }, deletedAt: null, roles: { some: { role: { key: 'CUSTOMER' } } }, ownedVendors: { none: {} } },
        orderBy: { createdAt: 'desc' },
        take,
        select: { id: true, fullName: true, phone: true, createdAt: true },
      }),
      this.prisma.booking.findMany({
        where: { createdAt: { gt: from }, status: { not: 'DRAFT' } },
        orderBy: { createdAt: 'desc' },
        take,
        select: { id: true, code: true, status: true, totalMinor: true, createdAt: true, service: { select: { title: true } }, customer: { select: { fullName: true } } },
      }),
    ]);
    const items = [
      ...vendors.map((v) => ({ id: `vendor:${v.id}`, kind: 'vendor' as const, title: 'New vendor sign-up', body: [v.businessName, t(v.city?.name, 'en')].filter(Boolean).join(' · '), status: v.status, href: `/vendors/${v.id}`, at: v.createdAt })),
      ...customers.map((u) => ({ id: `customer:${u.id}`, kind: 'customer' as const, title: 'New customer', body: u.fullName ?? u.phone ?? 'Customer', status: null, href: `/customers/${u.id}`, at: u.createdAt })),
      ...bookings.map((b) => ({ id: `booking:${b.id}`, kind: 'booking' as const, title: `New booking ${b.code}`, body: [t(b.service.title, 'en'), b.customer.fullName, money(b.totalMinor)?.formatted].filter(Boolean).join(' · '), status: b.status, href: `/bookings/${b.id}`, at: b.createdAt })),
    ].sort((a, b) => b.at.getTime() - a.at.getTime());
    return { data: items, now };
  }

  async dashboard(period: Period, cityId?: string) {
    const key = `${period.from.toISOString()}|${period.to.toISOString()}|${cityId ?? ''}`;
    const hit = this.cache.get(key);
    if (hit && Date.now() - hit.at < CACHE_MS) return hit.value;

    const prev = previousPeriod(period);
    const [cur, before, platform, trends, byCategory, cities, queues] = await Promise.all([
      this.periodKpis(period, cityId),
      this.periodKpis(prev, cityId),
      this.platformKpis(cityId),
      this.daily(period, cityId),
      this.byCategory(period, cityId),
      this.topCities(period),
      this.queues(),
    ]);
    const tile = (k: keyof typeof cur, isMoney = false) => ({
      value: isMoney ? money(cur[k]) : Number(cur[k]),
      previous: isMoney ? money(before[k]) : Number(before[k]),
      delta_pct: delta(Number(cur[k]), Number(before[k])),
    });
    const value = {
      period: { from: period.from, to: period.to, city_id: cityId ?? null },
      tiles: {
        new_customers: tile('new_customers'),
        new_vendors: tile('new_vendors'),
        bookings_requested: tile('bookings_created'),
        bookings_confirmed: tile('bookings_confirmed'),
        bookings_cancelled: tile('bookings_cancelled'),
        gross_booking_value: tile('gbv', true),
        commission_revenue: tile('commission', true),
        fee_revenue: tile('fees', true),
        refunds_paid: tile('refunds', true),
        conversion_pct: {
          value: pctOf(cur.bookings_confirmed, cur.bookings_created),
          previous: pctOf(before.bookings_confirmed, before.bookings_created),
          delta_pct: null,
        },
      },
      platform,
      trends,
      bookings_by_category: byCategory,
      top_cities: cities,
      queues,
    };
    this.cache.set(key, { at: Date.now(), value });
    if (this.cache.size > 200) this.cache.delete(this.cache.keys().next().value!);
    return value;
  }

  private async periodKpis(p: Period, cityId?: string) {
    const city = cityId ? Prisma.sql`AND s.city_id = ${cityId}::uuid` : Prisma.empty;
    const [b] = await this.prisma.$queryRaw<Array<Record<string, bigint | null>>>`
      SELECT
        count(*) FILTER (WHERE b.created_at >= ${p.from} AND b.created_at < ${p.to}) AS bookings_created,
        count(*) FILTER (WHERE b.confirmed_at >= ${p.from} AND b.confirmed_at < ${p.to}) AS bookings_confirmed,
        count(*) FILTER (WHERE b.cancelled_at >= ${p.from} AND b.cancelled_at < ${p.to}) AS bookings_cancelled,
        COALESCE(sum(b.total_minor) FILTER (WHERE b.confirmed_at >= ${p.from} AND b.confirmed_at < ${p.to} AND b.status IN ${COMMITTED}), 0) AS gbv
      FROM bookings b JOIN services s ON s.id = b.service_id
      WHERE (b.created_at >= ${p.from} OR b.confirmed_at >= ${p.from} OR b.cancelled_at >= ${p.from}) ${city}`;
    const [l] = await this.prisma.$queryRaw<Array<Record<string, bigint | null>>>`
      SELECT
        COALESCE(sum(CASE WHEN e.direction = 'C' THEN e.amount_minor ELSE -e.amount_minor END) FILTER (WHERE a.key = 'platform_commission'), 0) AS commission,
        COALESCE(sum(CASE WHEN e.direction = 'C' THEN e.amount_minor ELSE -e.amount_minor END) FILTER (WHERE a.key = 'platform_fee_revenue'), 0) AS fees
      FROM ledger_entries e JOIN ledger_accounts a ON a.id = e.account_id
      ${cityId ? Prisma.sql`JOIN bookings b ON b.id = e.booking_id JOIN services s ON s.id = b.service_id` : Prisma.empty}
      WHERE e.created_at >= ${p.from} AND e.created_at < ${p.to} AND a.key IN ('platform_commission', 'platform_fee_revenue') ${city}`;
    const [r] = await this.prisma.$queryRaw<Array<{ refunds: bigint | null }>>`
      SELECT COALESCE(sum(r.amount_minor), 0) AS refunds
        FROM refunds r JOIN bookings b ON b.id = r.booking_id JOIN services s ON s.id = b.service_id
       WHERE r.status = 'PROCESSED' AND r.processed_at >= ${p.from} AND r.processed_at < ${p.to} ${city}`;
    const [newCustomers, newVendors] = await Promise.all([
      this.prisma.user.count({ where: { createdAt: { gte: p.from, lt: p.to }, deletedAt: null, roles: { some: { role: { key: 'CUSTOMER' } } }, ...(cityId && { defaultCityId: cityId }) } }),
      this.prisma.vendor.count({ where: { createdAt: { gte: p.from, lt: p.to }, deletedAt: null, ...(cityId && { cityId }) } }),
    ]);
    return {
      bookings_created: b.bookings_created ?? 0n,
      bookings_confirmed: b.bookings_confirmed ?? 0n,
      bookings_cancelled: b.bookings_cancelled ?? 0n,
      gbv: b.gbv ?? 0n,
      commission: l.commission ?? 0n,
      fees: l.fees ?? 0n,
      refunds: r.refunds ?? 0n,
      new_customers: BigInt(newCustomers),
      new_vendors: BigInt(newVendors),
    };
  }

  /** Point-in-time totals (not period-bound). */
  private async platformKpis(cityId?: string) {
    const vCity = cityId ? { cityId } : {};
    const [customers, vendorsTotal, vendorsActive, pendingApprovals, published, pendingReview, payable, openPayouts] = await Promise.all([
      this.prisma.user.count({ where: { deletedAt: null, status: 'ACTIVE', roles: { some: { role: { key: 'CUSTOMER' } } }, ...(cityId && { defaultCityId: cityId }) } }),
      this.prisma.vendor.count({ where: { deletedAt: null, ...vCity } }),
      this.prisma.vendor.count({ where: { deletedAt: null, status: 'ACTIVE', ...vCity } }),
      this.prisma.vendor.count({ where: { deletedAt: null, status: { in: ['PENDING', 'UNDER_REVIEW', 'RESUBMITTED'] }, ...vCity } }),
      this.prisma.service.count({ where: { deletedAt: null, status: 'PUBLISHED', ...(cityId && { cityId }) } }),
      this.prisma.service.count({ where: { deletedAt: null, status: 'PENDING_REVIEW', ...(cityId && { cityId }) } }),
      this.prisma.$queryRaw<Array<{ total: bigint | null }>>`
        SELECT COALESCE(sum(CASE WHEN e.direction = 'C' THEN e.amount_minor ELSE -e.amount_minor END), 0) AS total
          FROM ledger_entries e JOIN ledger_accounts a ON a.id = e.account_id WHERE a.key LIKE 'vendor_payable:%'`,
      this.prisma.payout.aggregate({ where: { status: { in: ['REQUESTED', 'APPROVED', 'PROCESSING'] } }, _sum: { amountMinor: true }, _count: true }),
    ]);
    return {
      customers,
      vendors: { total: vendorsTotal, active: vendorsActive, pending_approval: pendingApprovals },
      services: { published, pending_review: pendingReview },
      vendor_payable_outstanding: money(payable[0]?.total ?? 0n),
      payouts_in_progress: { count: openPayouts._count, amount: money(openPayouts._sum.amountMinor ?? 0n) },
    };
  }

  /** Per IST day: requests, confirmations, GBV (zero-filled). */
  private async daily(p: Period, cityId?: string) {
    const city = cityId ? Prisma.sql`AND s.city_id = ${cityId}::uuid` : Prisma.empty;
    const rows = await this.prisma.$queryRaw<Array<{ day: Date; requested: bigint; confirmed: bigint; gbv: bigint }>>`
      WITH days AS (
        SELECT generate_series((${p.from}::timestamptz AT TIME ZONE 'Asia/Kolkata')::date, ((${p.to}::timestamptz - interval '1 second') AT TIME ZONE 'Asia/Kolkata')::date, interval '1 day')::date AS day
      )
      SELECT d.day,
        (SELECT count(*) FROM bookings b JOIN services s ON s.id = b.service_id WHERE (b.created_at AT TIME ZONE 'Asia/Kolkata')::date = d.day ${city}) AS requested,
        (SELECT count(*) FROM bookings b JOIN services s ON s.id = b.service_id WHERE (b.confirmed_at AT TIME ZONE 'Asia/Kolkata')::date = d.day ${city}) AS confirmed,
        (SELECT COALESCE(sum(b.total_minor), 0) FROM bookings b JOIN services s ON s.id = b.service_id
          WHERE (b.confirmed_at AT TIME ZONE 'Asia/Kolkata')::date = d.day AND b.status IN ${COMMITTED} ${city}) AS gbv
      FROM days d ORDER BY d.day`;
    return rows.map((r) => ({ date: r.day.toISOString().slice(0, 10), requested: Number(r.requested), confirmed: Number(r.confirmed), gbv_minor: Number(r.gbv) }));
  }

  private async byCategory(p: Period, cityId?: string) {
    const city = cityId ? Prisma.sql`AND s.city_id = ${cityId}::uuid` : Prisma.empty;
    const rows = await this.prisma.$queryRaw<Array<{ id: string; name: unknown; bookings: bigint; gbv: bigint }>>`
      SELECT root.id, root.name, count(*) AS bookings, COALESCE(sum(b.total_minor), 0) AS gbv
        FROM bookings b JOIN services s ON s.id = b.service_id JOIN categories c ON c.id = s.category_id
        JOIN categories root ON root.id = COALESCE(c.parent_id, c.id)
       WHERE b.confirmed_at >= ${p.from} AND b.confirmed_at < ${p.to} AND b.status IN ${COMMITTED} ${city}
       GROUP BY root.id, root.name ORDER BY gbv DESC`;
    return rows.map((r) => ({ category_id: r.id, name: t(r.name, 'en'), bookings: Number(r.bookings), gbv: money(r.gbv) }));
  }

  private async topCities(p: Period) {
    const rows = await this.prisma.$queryRaw<Array<{ id: string; name: unknown; bookings: bigint; gbv: bigint }>>`
      SELECT ci.id, ci.name, count(*) AS bookings, COALESCE(sum(b.total_minor), 0) AS gbv
        FROM bookings b JOIN services s ON s.id = b.service_id JOIN cities ci ON ci.id = s.city_id
       WHERE b.confirmed_at >= ${p.from} AND b.confirmed_at < ${p.to} AND b.status IN ${COMMITTED}
       GROUP BY ci.id, ci.name ORDER BY gbv DESC LIMIT 10`;
    return rows.map((r) => ({ city_id: r.id, name: t(r.name, 'en'), bookings: Number(r.bookings), gbv: money(r.gbv) }));
  }

  /** Oldest-first work for ops/finance (docs/14 A2). */
  private async queues() {
    const take = 5;
    const [approvals, reviews, disputes, failedRefunds, failedPayouts, webhookErrors, overdueTickets] = await Promise.all([
      this.prisma.vendor.findMany({ where: { deletedAt: null, status: { in: ['PENDING', 'RESUBMITTED', 'UNDER_REVIEW'] } }, orderBy: { updatedAt: 'asc' }, take, select: { id: true, businessName: true, status: true, updatedAt: true } }),
      this.prisma.service.findMany({ where: { deletedAt: null, status: 'PENDING_REVIEW' }, orderBy: { updatedAt: 'asc' }, take, select: { id: true, title: true, updatedAt: true } }),
      this.prisma.dispute.findMany({ where: { status: { in: ['OPEN', 'UNDER_REVIEW'] } }, orderBy: { createdAt: 'asc' }, take, select: { id: true, reasonCode: true, createdAt: true, booking: { select: { code: true } } } }),
      this.prisma.refund.count({ where: { status: 'FAILED' } }),
      this.prisma.payout.count({ where: { status: 'FAILED' } }),
      this.prisma.paymentEvent.count({ where: { processedAt: null, error: { not: null } } }),
      this.prisma.ticket.count({ where: { status: { notIn: ['RESOLVED', 'CLOSED'] }, slaDueAt: { lt: new Date() } } }),
    ]);
    return {
      vendor_approvals: approvals.map((v) => ({ id: v.id, name: v.businessName, status: v.status, waiting_since: v.updatedAt })),
      service_reviews: reviews.map((s) => ({ id: s.id, title: t(s.title, 'en'), waiting_since: s.updatedAt })),
      disputes: disputes.map((d) => ({ id: d.id, booking_code: d.booking.code, reason: d.reasonCode, opened_at: d.createdAt })),
      alerts: { failed_refunds: failedRefunds, failed_payouts: failedPayouts, webhook_errors: webhookErrors, overdue_tickets: overdueTickets },
    };
  }
}

function pctOf(part: bigint, whole: bigint): number | null {
  return whole === 0n ? null : Math.round((Number(part) / Number(whole)) * 1000) / 10;
}
