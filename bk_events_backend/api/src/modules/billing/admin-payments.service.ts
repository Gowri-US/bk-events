import { Injectable } from '@nestjs/common';
import { money } from '../../common/business-defaults.js';
import { t } from '../../common/i18n.js';
import { PrismaService } from '../../infra/prisma/prisma.service.js';
import { Prisma } from '../../generated/prisma/client.js';

export interface PaymentListInput {
  type?: string;
  method?: string;
  vendor_id?: string;
  from?: string;
  to?: string;
  page: number;
  page_size: number;
}

interface Row {
  id: string;
  type: 'BOOKING' | 'SUBSCRIPTION' | 'COMMISSION';
  paid_at: Date;
  amount_minor: bigint;
  method: 'ONLINE' | 'OFFLINE';
  channel: string | null;
  reference: string | null;
  kind: string;
  vendor_id: string;
  vendor_name: string;
  payer: string | null;
  booking_id: string | null;
  code: string | null;
  title: unknown;
}

/** Money that has arrived: customers paying for bookings, vendors paying for plans, vendors handing over commission. */
const PAID = Prisma.sql`
  SELECT p.id, 'BOOKING' AS type, p.captured_at AS paid_at, p.amount_minor, p.method_type::text AS method, p.gateway_method AS channel,
         COALESCE(p.gateway_payment_id, p.failure_reason) AS reference, p.kind::text AS kind,
         v.id AS vendor_id, v.business_name AS vendor_name, u.full_name AS payer, b.id AS booking_id, b.code, s.title
    FROM payments p JOIN bookings b ON b.id = p.booking_id JOIN vendors v ON v.id = b.vendor_id
    JOIN users u ON u.id = b.customer_id JOIN services s ON s.id = b.service_id
   WHERE p.status = 'CAPTURED' AND p.captured_at IS NOT NULL
  UNION ALL
  SELECT x.id, 'SUBSCRIPTION', x.paid_at, x.amount_minor, CASE WHEN x.payment_method = 'ONLINE' THEN 'ONLINE' ELSE 'OFFLINE' END, x.payment_method::text,
         x.payment_reference, pl.interval::text, v.id, v.business_name, v.business_name, NULL, NULL, pl.name
    FROM vendor_subscriptions x JOIN vendors v ON v.id = x.vendor_id JOIN subscription_plans pl ON pl.id = x.plan_id
   WHERE x.paid_at IS NOT NULL
  UNION ALL
  SELECT b.id, 'COMMISSION', (b.commission_snapshot ->> 'collected_at')::timestamptz, (b.commission_snapshot ->> 'collected_minor')::bigint, 'OFFLINE', 'CASH',
         b.commission_snapshot ->> 'collected_reference', 'COMMISSION', v.id, v.business_name, v.business_name, b.id, b.code, s.title
    FROM bookings b JOIN vendors v ON v.id = b.vendor_id JOIN services s ON s.id = b.service_id
   WHERE b.commission_snapshot ->> 'collected_at' IS NOT NULL`;

@Injectable()
export class AdminPaymentsService {
  constructor(private readonly prisma: PrismaService) {}

  async list(q: PaymentListInput) {
    const where = Prisma.join(
      [
        Prisma.sql`true`,
        ...(q.type ? [Prisma.sql`r.type = ${q.type}`] : []),
        ...(q.method ? [Prisma.sql`r.method = ${q.method}`] : []),
        ...(q.vendor_id ? [Prisma.sql`r.vendor_id = ${q.vendor_id}::uuid`] : []),
        // Days are IST calendar days.
        ...(q.from ? [Prisma.sql`r.paid_at >= ${new Date(`${q.from}T00:00:00+05:30`)}`] : []),
        ...(q.to ? [Prisma.sql`r.paid_at < ${new Date(new Date(`${q.to}T00:00:00+05:30`).getTime() + 86_400_000)}`] : []),
      ],
      ' AND ',
    );
    const [rows, [sum]] = await Promise.all([
      this.prisma.$queryRaw<Row[]>`SELECT r.* FROM (${PAID}) r WHERE ${where} ORDER BY r.paid_at DESC, r.id LIMIT ${q.page_size} OFFSET ${(q.page - 1) * q.page_size}`,
      this.prisma.$queryRaw<Array<{ n: bigint; total: bigint; online: bigint; offline: bigint }>>`
        SELECT count(*) AS n, COALESCE(sum(r.amount_minor), 0)::bigint AS total,
               COALESCE(sum(r.amount_minor) FILTER (WHERE r.method = 'ONLINE'), 0)::bigint AS online,
               COALESCE(sum(r.amount_minor) FILTER (WHERE r.method = 'OFFLINE'), 0)::bigint AS offline
          FROM (${PAID}) r WHERE ${where}`,
    ]);
    return {
      data: rows.map((r) => ({
        id: r.id,
        type: r.type,
        kind: r.kind,
        paid_at: r.paid_at,
        amount: money(BigInt(r.amount_minor)),
        method: r.method,
        channel: r.channel,
        reference: r.reference?.replace(/^ref: /, '') ?? null,
        payer: r.payer,
        vendor: { id: r.vendor_id, name: r.vendor_name },
        booking: r.booking_id ? { id: r.booking_id, code: r.code } : null,
        title: t(r.title, 'en'),
      })),
      totals: { total: money(BigInt(sum.total)), online: money(BigInt(sum.online)), offline: money(BigInt(sum.offline)) },
      page: { page: q.page, page_size: q.page_size, total: Number(sum.n) },
    };
  }
}
