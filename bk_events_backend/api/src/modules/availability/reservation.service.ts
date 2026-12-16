import { HttpStatus, Injectable } from '@nestjs/common';
import { AppError } from '../../common/errors/app-error.js';
import type { Prisma } from '../../generated/prisma/client.js';
import type { Plan } from './availability.service.js';
import { ResourcesService } from './resources.service.js';
import { tstzrange } from './slots.js';

type Tx = Prisma.TransactionClient;

export interface ReservationSummary {
  allocationIds: string[];
  inventoryReservationIds: string[];
}

/**
 * Write path of the booking engine (docs/07 §11.3–11.5). MUST run inside the caller's transaction.
 * Correctness comes from the database:
 *  - EXCLUSIVE resources: INSERT into resource_allocations; the EXCLUDE constraint rejects overlaps (23P01).
 *  - QUANTITY resources: conditional UPDATE … WHERE remaining >= qty (0 rows = sold out) + CHECK constraint.
 * Pools (teams, vehicles) try each unit under a SAVEPOINT so one conflict doesn't abort the transaction.
 */
@Injectable()
export class ReservationService {
  constructor(private readonly resources: ResourcesService) {}

  async reserve(tx: Tx, plan: Plan, opts: { bookingId: string; holdId?: string | null; status: 'HELD' | 'CONFIRMED'; expiresAt?: Date | null }): Promise<ReservationSummary> {
    const allocationIds: string[] = [];
    const used = new Set<string>();
    const serviceRange = tstzrange(plan.start, plan.end);
    let sp = 0;

    for (const need of plan.exclusive) {
      if (!need.pool) {
        for (const c of need.candidates) {
          allocationIds.push(await this.insertAllocation(tx, c.resourceId, serviceRange, tstzrange(c.blocked.start, c.blocked.end), opts));
          used.add(c.resourceId);
        }
        continue;
      }
      let got: string | null = null;
      for (const c of need.candidates) {
        if (used.has(c.resourceId)) continue;
        const name = `bk_pool_${sp++}`;
        await tx.$executeRawUnsafe(`SAVEPOINT ${name}`); // name is generated here, never user input
        try {
          got = await this.insertAllocation(tx, c.resourceId, serviceRange, tstzrange(c.blocked.start, c.blocked.end), opts);
          await tx.$executeRawUnsafe(`RELEASE SAVEPOINT ${name}`);
          used.add(c.resourceId);
          break;
        } catch (e) {
          await tx.$executeRawUnsafe(`ROLLBACK TO SAVEPOINT ${name}`);
          if (!isExclusionViolation(e)) throw e;
        }
      }
      if (!got) throw AppError.conflict('SLOT_UNAVAILABLE', 'No team or vehicle is free for this time anymore.');
      allocationIds.push(got);
    }

    // Consistent lock order (resource, then date) prevents deadlocks between concurrent multi-night bookings.
    const lines = plan.quantity
      .flatMap((q) => q.dates.map((date) => ({ resourceId: q.resourceId, date, qty: q.qty })))
      .sort((a, b) => a.resourceId.localeCompare(b.resourceId) || a.date.localeCompare(b.date));
    const inventoryReservationIds: string[] = [];
    for (const l of lines) {
      await this.resources.ensureInventoryRow(tx, l.resourceId, l.date);
      const col = opts.status === 'HELD' ? 'held' : 'confirmed';
      const rows =
        col === 'held'
          ? await tx.$queryRaw<Array<{ id: string }>>`
              UPDATE resource_inventory SET held_qty = held_qty + ${l.qty}, version = version + 1, updated_at = now()
               WHERE resource_id = ${l.resourceId}::uuid AND inv_date = ${l.date}::date
                 AND total_qty - held_qty - confirmed_qty - blocked_qty >= ${l.qty}
              RETURNING id`
          : await tx.$queryRaw<Array<{ id: string }>>`
              UPDATE resource_inventory SET confirmed_qty = confirmed_qty + ${l.qty}, version = version + 1, updated_at = now()
               WHERE resource_id = ${l.resourceId}::uuid AND inv_date = ${l.date}::date
                 AND total_qty - held_qty - confirmed_qty - blocked_qty >= ${l.qty}
              RETURNING id`;
      if (rows.length === 0) {
        throw new AppError('CAPACITY_UNAVAILABLE', `Not enough capacity left on ${l.date}`, HttpStatus.CONFLICT, [{ field: `availability.${l.date}`, issue: 'sold_out' }]);
      }
      const r = await tx.inventoryReservation.create({
        data: { inventoryId: rows[0].id, bookingId: opts.bookingId, holdId: opts.holdId ?? null, qty: l.qty, status: opts.status },
        select: { id: true },
      });
      inventoryReservationIds.push(r.id);
    }
    return { allocationIds, inventoryReservationIds };
  }

  /** HELD → CONFIRMED (payment captured). Idempotent: already-confirmed rows are untouched. */
  async confirm(tx: Tx, bookingId: string): Promise<void> {
    await tx.$executeRaw`
      UPDATE resource_allocations SET status = 'CONFIRMED', expires_at = NULL, updated_at = now()
       WHERE booking_id = ${bookingId}::uuid AND status = 'HELD'`;
    await tx.$executeRaw`
      UPDATE resource_inventory i
         SET held_qty = i.held_qty - r.qty, confirmed_qty = i.confirmed_qty + r.qty, version = i.version + 1, updated_at = now()
        FROM inventory_reservations r
       WHERE r.inventory_id = i.id AND r.booking_id = ${bookingId}::uuid AND r.status = 'HELD'`;
    await tx.$executeRaw`
      UPDATE inventory_reservations SET status = 'CONFIRMED', updated_at = now()
       WHERE booking_id = ${bookingId}::uuid AND status = 'HELD'`;
  }

  /** Frees everything a booking holds (expiry, rejection, cancellation). Idempotent. */
  async release(tx: Tx, bookingId: string): Promise<void> {
    await tx.$executeRaw`
      UPDATE resource_allocations SET status = 'RELEASED', updated_at = now()
       WHERE booking_id = ${bookingId}::uuid AND status IN ('HELD','CONFIRMED')`;
    await tx.$executeRaw`
      UPDATE resource_inventory i
         SET held_qty = i.held_qty - CASE WHEN r.status = 'HELD' THEN r.qty ELSE 0 END,
             confirmed_qty = i.confirmed_qty - CASE WHEN r.status = 'CONFIRMED' THEN r.qty ELSE 0 END,
             version = i.version + 1, updated_at = now()
        FROM inventory_reservations r
       WHERE r.inventory_id = i.id AND r.booking_id = ${bookingId}::uuid AND r.status IN ('HELD','CONFIRMED')`;
    await tx.$executeRaw`
      UPDATE inventory_reservations SET status = 'RELEASED', updated_at = now()
       WHERE booking_id = ${bookingId}::uuid AND status IN ('HELD','CONFIRMED')`;
  }

  private async insertAllocation(
    tx: Tx,
    resourceId: string,
    serviceRange: string,
    blocked: string,
    opts: { bookingId: string; holdId?: string | null; status: 'HELD' | 'CONFIRMED'; expiresAt?: Date | null },
  ): Promise<string> {
    try {
      const rows = await tx.$queryRaw<Array<{ id: string }>>`
        INSERT INTO resource_allocations (resource_id, booking_id, hold_id, status, service_range, blocked_range, expires_at, updated_at)
        VALUES (${resourceId}::uuid, ${opts.bookingId}::uuid, ${opts.holdId ?? null}::uuid, ${opts.status}::"AllocStatus",
                ${serviceRange}::tstzrange, ${blocked}::tstzrange, ${opts.expiresAt ?? null}, now())
        RETURNING id`;
      return rows[0].id;
    } catch (e) {
      if (isExclusionViolation(e)) throw Object.assign(AppError.conflict('SLOT_UNAVAILABLE', 'This slot was just booked by someone else.'), { cause: e });
      throw e;
    }
  }
}

/** SQLSTATE 23P01 (exclusion_violation), possibly wrapped by Prisma's driver adapter. */
export function isExclusionViolation(e: unknown, depth = 0): boolean {
  if (!e || typeof e !== 'object' || depth > 5) return false;
  const x = e as { code?: unknown; cause?: unknown; meta?: { code?: unknown; driverAdapterError?: unknown } };
  if (x.code === '23P01' || x.meta?.code === '23P01') return true;
  return isExclusionViolation(x.cause ?? x.meta?.driverAdapterError, depth + 1);
}
