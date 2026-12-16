import { Prisma } from '../../generated/prisma/client.js';
import { LISTABLE } from './vendor-status.js';

/**
 * Who customers can see and book: live vendors that pay the platform, either on commission or with a
 * subscription that is paid and not expired. One rule, in two forms (Prisma filter and raw SQL on alias `v`).
 */
export function listableVendor(now = new Date()): Prisma.VendorWhereInput {
  return {
    status: { in: LISTABLE },
    deletedAt: null,
    OR: [
      { billingMode: 'COMMISSION' },
      { billingMode: 'SUBSCRIPTION', subscriptions: { some: { status: 'ACTIVE', startsAt: { lte: now }, endsAt: { gt: now } } } },
    ],
  };
}

/** Same rule for raw SQL; the vendors table must be aliased `v`. */
export const LISTABLE_VENDOR_SQL = Prisma.sql`(v.status = 'ACTIVE' AND v.deleted_at IS NULL AND (
  v.billing_mode = 'COMMISSION'
  OR (v.billing_mode = 'SUBSCRIPTION' AND EXISTS (
    SELECT 1 FROM vendor_subscriptions vs
     WHERE vs.vendor_id = v.id AND vs.status = 'ACTIVE' AND vs.starts_at <= now() AND vs.ends_at > now()))))`;
