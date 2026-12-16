import { Prisma } from '../../generated/prisma/client.js';

export interface CommissionRow {
  id: string;
  code: string;
  vendor_id: string;
  vendor_name: string;
  settled_at: Date;
  rate_bps: number;
  gross_minor: bigint;
  commission_minor: bigint;
  deductions_minor: bigint;
  due_minor: bigint;
  state: 'DUE' | 'PAID' | 'DEDUCTED' | 'REVERSED';
  collected_at: Date | null;
  collected_reference: string | null;
}

/**
 * Bookings whose commission is final (completed, or cancelled with money kept), with what is still owed.
 * `online_minor` = the vendor's share of online payments for that booking, which the platform already holds.
 */
export const COMMISSION_ROWS = Prisma.sql`
  SELECT x.*,
         (CASE WHEN x.collected_at IS NOT NULL OR x.reversed THEN 0 ELSE GREATEST(x.deductions_minor - x.online_minor, 0) END)::bigint AS due_minor,
         CASE WHEN x.reversed THEN 'REVERSED'
              WHEN x.collected_at IS NOT NULL THEN 'PAID'
              WHEN x.deductions_minor > x.online_minor THEN 'DUE'
              ELSE 'DEDUCTED' END AS state
    FROM (
      SELECT b.id, b.code, b.vendor_id, v.business_name AS vendor_name,
             (b.commission_snapshot ->> 'settled_at')::timestamptz AS settled_at,
             COALESCE((b.commission_snapshot ->> 'rate_bps')::int, 0) AS rate_bps,
             COALESCE((b.commission_snapshot ->> 'gross_minor')::bigint, 0) AS gross_minor,
             COALESCE((b.commission_snapshot ->> 'commission_minor')::bigint, 0) AS commission_minor,
             COALESCE((b.commission_snapshot ->> 'commission_minor')::bigint, 0)
               + COALESCE((b.commission_snapshot ->> 'commission_gst_minor')::bigint, 0)
               + COALESCE((b.commission_snapshot ->> 'tcs_minor')::bigint, 0)
               + COALESCE((b.commission_snapshot ->> 'tds_minor')::bigint, 0) AS deductions_minor,
             (b.commission_snapshot ->> 'collected_at')::timestamptz AS collected_at,
             b.commission_snapshot ->> 'collected_reference' AS collected_reference,
             (b.commission_snapshot ->> 'reversed_at') IS NOT NULL AS reversed,
             COALESCE((SELECT sum(e.amount_minor)
                         FROM ledger_entries e JOIN ledger_accounts a ON a.id = e.account_id
                        WHERE e.booking_id = b.id AND e.payment_id IS NOT NULL AND e.direction = 'C' AND a.vendor_id = b.vendor_id), 0)::bigint AS online_minor
        FROM bookings b JOIN vendors v ON v.id = b.vendor_id
       WHERE b.commission_snapshot ->> 'settled_at' IS NOT NULL
    ) x`;
