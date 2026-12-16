import { HttpStatus, Injectable } from '@nestjs/common';
import { AppError } from '../../common/errors/app-error.js';
import { AuditService } from '../../infra/audit/audit.service.js';
import { PrismaService } from '../../infra/prisma/prisma.service.js';
import { Prisma } from '../../generated/prisma/client.js';
import type { ResourceType } from '../../generated/prisma/enums.js';
import type { AuthUser } from '../auth/auth.types.js';
import type { VendorContext } from '../vendors/vendor-access.js';
import { CAPACITY_MODE, MODEL_RESOURCES, qtyForDate, tstzrange, validateWeeklySlots, type OverrideLike, type RuleLike } from './slots.js';
import { dateRange, isDate, localDate } from './time.js';

export interface ResourceInput {
  resource_type: ResourceType;
  name: string;
  default_qty?: number;
  seating_capacity?: number | null;
  dining_capacity?: number | null;
  buffer_before_min?: number;
  buffer_after_min?: number;
  group_key?: string | null;
  attributes?: Record<string, unknown>;
  timezone?: string;
  is_active?: boolean;
  lat?: number;
  lng?: number;
}

export interface RuleInput {
  weekday: number;
  slot_name?: Record<string, string> | null;
  start_time: string;
  end_time: string;
  crosses_midnight?: boolean;
  price_minor?: number | null;
  qty?: number | null;
  valid_from?: string | null;
  valid_to?: string | null;
}

export interface OverrideInput {
  is_closed?: boolean;
  slots?: Array<{ name?: Record<string, string>; start_time: string; end_time: string; crosses_midnight?: boolean; price_minor?: number | null }> | null;
  qty?: number | null;
  note?: string | null;
}

export interface BlockInput {
  resource_id: string;
  start_at: string;
  end_at: string;
  reason: 'MAINTENANCE' | 'PRIVATE' | 'OFFLINE_BOOKING' | 'STAFF_LEAVE';
  qty?: number; // QUANTITY resources: units blocked per date (default: all)
}

const timeToDb = (t: string) => new Date(`1970-01-01T${t}:00.000Z`);
const timeFromDb = (d: Date) => d.toISOString().slice(11, 16);
const dateToDb = (s: string) => new Date(`${s}T00:00:00.000Z`);
const dateFromDb = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null);

/** Prisma rows → pure-function inputs (slots.ts). */
export function toRuleLike(r: {
  weekday: number; slotName: unknown; startTime: Date; endTime: Date; crossesMidnight: boolean; priceMinor: bigint | null; qty: number | null; validFrom: Date | null; validTo: Date | null;
}): RuleLike {
  return {
    weekday: r.weekday,
    slotName: r.slotName,
    startTime: timeFromDb(r.startTime),
    endTime: timeFromDb(r.endTime),
    crossesMidnight: r.crossesMidnight,
    priceMinor: r.priceMinor,
    qty: r.qty,
    validFrom: dateFromDb(r.validFrom),
    validTo: dateFromDb(r.validTo),
  };
}

export function toOverrideLike(o: { isClosed: boolean; slots: unknown; qty: number | null } | null | undefined): OverrideLike | null {
  return o ? { isClosed: o.isClosed, slots: (o.slots as OverrideLike['slots']) ?? null, qty: o.qty } : null;
}

/** Vendor resources, schedules, blocks and inventory (docs/04 B4–B5). All queries scoped by ctx.vendorId. */
@Injectable()
export class ResourcesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  // ── Resources ──
  async list(ctx: VendorContext, type?: ResourceType) {
    const rows = await this.prisma.resource.findMany({
      where: { vendorId: ctx.vendorId, deletedAt: null, ...(type && { resourceType: type }) },
      orderBy: [{ resourceType: 'asc' }, { name: 'asc' }],
      include: { services: { select: { serviceId: true } } },
    });
    return rows.map((r) => ({ ...resourceView(r), service_ids: r.services.map((s) => s.serviceId) }));
  }

  async create(user: AuthUser, ctx: VendorContext, input: ResourceInput) {
    validateTimezone(input.timezone);
    const r = await this.prisma.$transaction(async (tx) => {
      const row = await tx.resource.create({
        data: {
          vendorId: ctx.vendorId,
          resourceType: input.resource_type,
          capacityMode: CAPACITY_MODE[input.resource_type],
          name: input.name.trim(),
          defaultQty: input.default_qty ?? 1,
          seatingCapacity: input.seating_capacity,
          diningCapacity: input.dining_capacity,
          bufferBeforeMin: input.buffer_before_min,
          bufferAfterMin: input.buffer_after_min,
          groupKey: input.group_key,
          attributes: (input.attributes ?? {}) as Prisma.InputJsonValue,
          timezone: input.timezone,
          isActive: input.is_active,
        },
      });
      await setLocation(tx, row.id, input);
      await this.audit.record(user, 'resource.create', 'resource', row.id, { after: input }, tx);
      return row;
    });
    return resourceView(r);
  }

  /** Type can't change (capacity mode + existing allocations depend on it). */
  async update(user: AuthUser, ctx: VendorContext, id: string, input: Partial<Omit<ResourceInput, 'resource_type'>>) {
    const before = await this.owned(ctx, id);
    validateTimezone(input.timezone);
    if (input.seating_capacity != null && input.dining_capacity != null && input.dining_capacity > input.seating_capacity) {
      throw AppError.rule('Dining capacity cannot exceed seating capacity', [{ field: 'dining_capacity', issue: 'gt_seating' }]);
    }
    const r = await this.prisma.$transaction(async (tx) => {
      const row = await tx.resource.update({
        where: { id },
        data: {
          name: input.name?.trim(),
          defaultQty: input.default_qty,
          seatingCapacity: input.seating_capacity,
          diningCapacity: input.dining_capacity,
          bufferBeforeMin: input.buffer_before_min,
          bufferAfterMin: input.buffer_after_min,
          groupKey: input.group_key,
          attributes: input.attributes as Prisma.InputJsonValue | undefined,
          timezone: input.timezone,
          isActive: input.is_active,
        },
      });
      await setLocation(tx, id, input);
      await this.audit.record(user, 'resource.update', 'resource', id, { before: resourceView(before), after: input }, tx);
      return row;
    });
    return resourceView(r);
  }

  async remove(user: AuthUser, ctx: VendorContext, id: string) {
    await this.owned(ctx, id);
    const future = await this.prisma.$queryRaw<Array<{ n: bigint }>>`
      SELECT count(*) AS n FROM resource_allocations
       WHERE resource_id = ${id}::uuid AND status IN ('HELD','CONFIRMED') AND upper(blocked_range) > now()`;
    if (Number(future[0]?.n ?? 0) > 0) throw AppError.conflict('IN_USE', 'This resource has upcoming bookings. Deactivate it instead.');
    await this.prisma.$transaction([
      this.prisma.serviceResource.deleteMany({ where: { resourceId: id } }),
      this.prisma.resource.update({ where: { id }, data: { deletedAt: new Date(), isActive: false } }),
    ]);
    await this.audit.record(user, 'resource.delete', 'resource', id);
  }

  // ── Service ↔ resource links ──
  /**
   * Replaces the resources a listing consumes. Types must match the category's booking model:
   * SLOT→halls, CAPACITY→kitchen (+events/day unit), TEAM→teams (pool), VEHICLE→vehicles (+drivers), ROOM_INVENTORY→room types.
   */
  async setServiceResources(user: AuthUser, ctx: VendorContext, serviceId: string, links: Array<{ resource_id: string; qty_per_booking?: number; is_pool?: boolean }>) {
    const service = await this.prisma.service.findFirst({
      where: { id: serviceId, vendorId: ctx.vendorId, deletedAt: null },
      select: { category: { select: { bookingModel: true } } },
    });
    if (!service) throw AppError.notFound('Service');
    const model = service.category.bookingModel;
    const ids = links.map((l) => l.resource_id);
    const resources = await this.prisma.resource.findMany({ where: { id: { in: ids }, vendorId: ctx.vendorId, deletedAt: null } });
    if (resources.length !== new Set(ids).size) throw AppError.rule('Unknown resource', [{ field: 'resources', issue: 'not_found' }]);

    const allowed = MODEL_RESOURCES[model];
    const wrong = resources.filter((r) => !allowed.includes(r.resourceType));
    if (wrong.length) {
      throw AppError.rule(`This category books ${allowed.join(' / ')} resources`, wrong.map((r) => ({ field: `resources.${r.id}`, issue: `type ${r.resourceType} not allowed` })));
    }
    if (model !== 'QUOTE_ONLY' && links.length && !resources.some((r) => r.resourceType === allowed[0])) {
      throw AppError.rule(`Link at least one ${allowed[0]}`, [{ field: 'resources', issue: `missing_${allowed[0]}` }]);
    }
    // Teams and vehicles are pools (any free unit serves the booking); halls are all-required (combined halls).
    const poolTypes: ResourceType[] = ['TEAM', 'VEHICLE', 'DRIVER'];

    await this.prisma.$transaction(async (tx) => {
      await tx.serviceResource.deleteMany({ where: { serviceId } });
      await tx.serviceResource.createMany({
        data: links.map((l) => {
          const type = resources.find((r) => r.id === l.resource_id)!.resourceType;
          return { serviceId, resourceId: l.resource_id, qtyPerBooking: l.qty_per_booking ?? 1, isPool: l.is_pool ?? poolTypes.includes(type) };
        }),
      });
      await this.audit.record(user, 'service.resources', 'service', serviceId, { after: links }, tx);
    });
    return this.prisma.serviceResource.findMany({ where: { serviceId } }).then((rows) =>
      rows.map((r) => ({ resource_id: r.resourceId, qty_per_booking: r.qtyPerBooking, is_pool: r.isPool })),
    );
  }

  // ── Weekly rules ──
  async getRules(ctx: VendorContext, resourceId: string) {
    await this.owned(ctx, resourceId);
    const rows = await this.prisma.availabilityRule.findMany({ where: { resourceId }, orderBy: [{ weekday: 'asc' }, { startTime: 'asc' }] });
    return rows.map((r) => {
      const l = toRuleLike(r);
      return { id: r.id, weekday: l.weekday, slot_name: l.slotName, start_time: l.startTime, end_time: l.endTime, crosses_midnight: l.crossesMidnight, price_minor: r.priceMinor === null ? null : Number(r.priceMinor), qty: l.qty, valid_from: l.validFrom, valid_to: l.validTo };
    });
  }

  /** Replace the whole weekly template (simpler for the vendor app editor than row-by-row edits). */
  async setRules(user: AuthUser, ctx: VendorContext, resourceId: string, rules: RuleInput[]) {
    const r = await this.owned(ctx, resourceId);
    validateWeeklySlots(rules);
    if (r.capacityMode === 'EXCLUSIVE' && rules.some((x) => x.qty != null)) {
      throw AppError.rule('qty applies to quantity resources only (kitchens, room types)', [{ field: 'rules', issue: 'qty_not_allowed' }]);
    }
    for (const x of rules) {
      if ((x.valid_from && !isDate(x.valid_from)) || (x.valid_to && !isDate(x.valid_to))) throw AppError.rule('Invalid valid_from/valid_to');
      if (x.valid_from && x.valid_to && x.valid_to < x.valid_from) throw AppError.rule('valid_to must be after valid_from');
    }
    await this.prisma.$transaction(async (tx) => {
      await tx.availabilityRule.deleteMany({ where: { resourceId } });
      await tx.availabilityRule.createMany({
        data: rules.map((x) => ({
          resourceId,
          weekday: x.weekday,
          slotName: x.slot_name === null || x.slot_name === undefined ? Prisma.DbNull : x.slot_name,
          startTime: timeToDb(x.start_time),
          endTime: timeToDb(x.end_time),
          crossesMidnight: !!x.crosses_midnight,
          priceMinor: x.price_minor == null ? null : BigInt(x.price_minor),
          qty: x.qty ?? null,
          validFrom: x.valid_from ? dateToDb(x.valid_from) : null,
          validTo: x.valid_to ? dateToDb(x.valid_to) : null,
        })),
      });
      await this.audit.record(user, 'resource.rules', 'resource', resourceId, { after: rules }, tx);
    });
    return this.getRules(ctx, resourceId);
  }

  // ── Date overrides ──
  async setOverride(user: AuthUser, ctx: VendorContext, resourceId: string, date: string, input: OverrideInput) {
    await this.owned(ctx, resourceId);
    if (!isDate(date)) throw AppError.rule('Invalid date', [{ field: 'date', issue: 'YYYY-MM-DD' }]);
    if (input.slots) validateWeeklySlots(input.slots.map((s) => ({ ...s, weekday: 0 })));
    const row = await this.prisma.availabilityOverride.upsert({
      where: { resourceId_onDate: { resourceId, onDate: dateToDb(date) } },
      create: { resourceId, onDate: dateToDb(date), isClosed: !!input.is_closed, slots: (input.slots ?? Prisma.DbNull) as Prisma.InputJsonValue, qty: input.qty ?? null, note: input.note ?? null },
      update: { isClosed: input.is_closed, slots: input.slots === undefined ? undefined : ((input.slots ?? Prisma.DbNull) as Prisma.InputJsonValue), qty: input.qty, note: input.note },
    });
    if (input.qty != null) await this.syncInventoryTotal(resourceId, date, input.qty);
    await this.audit.record(user, 'resource.override', 'resource', resourceId, { after: { date, ...input } });
    return { date, is_closed: row.isClosed, slots: row.slots, qty: row.qty, note: row.note };
  }

  async removeOverride(user: AuthUser, ctx: VendorContext, resourceId: string, date: string) {
    await this.owned(ctx, resourceId);
    const { count } = await this.prisma.availabilityOverride.deleteMany({ where: { resourceId, onDate: dateToDb(date) } });
    if (!count) throw AppError.notFound('Override');
    await this.audit.record(user, 'resource.override_remove', 'resource', resourceId, { before: { date } });
  }

  // ── Inventory (QUANTITY resources) ──
  /** Sets total units per date. Never below what's already held/confirmed/blocked (DB CHECK enforces too). */
  async setInventory(user: AuthUser, ctx: VendorContext, resourceId: string, from: string, to: string, totalQty: number) {
    const r = await this.owned(ctx, resourceId);
    if (r.capacityMode !== 'QUANTITY') throw AppError.rule('Inventory applies to kitchens, room types and event-slot units');
    const dates = this.span(from, to, 366);
    const conflicts: string[] = [];
    await this.prisma.$transaction(async (tx) => {
      for (const d of dates) {
        const rows = await tx.$queryRaw<Array<{ id: string }>>`
          INSERT INTO resource_inventory (resource_id, inv_date, total_qty, updated_at)
          VALUES (${resourceId}::uuid, ${d}::date, ${totalQty}, now())
          ON CONFLICT (resource_id, inv_date) DO UPDATE
             SET total_qty = EXCLUDED.total_qty, version = resource_inventory.version + 1, updated_at = now()
           WHERE resource_inventory.held_qty + resource_inventory.confirmed_qty + resource_inventory.blocked_qty <= EXCLUDED.total_qty
          RETURNING id`;
        if (rows.length === 0) conflicts.push(d);
      }
      if (conflicts.length) {
        throw new AppError('CAPACITY_UNAVAILABLE', 'Some dates already have more units booked than the new total', HttpStatus.CONFLICT, conflicts.map((d) => ({ field: d, issue: 'below_booked' })));
      }
      await this.audit.record(user, 'resource.inventory', 'resource', resourceId, { after: { from, to, total_qty: totalQty } }, tx);
    });
    return { from, to, total_qty: totalQty, days: dates.length };
  }

  // ── Blocks ──
  /**
   * EXCLUSIVE: a BLOCKED allocation (the exclusion constraint rejects it if a held/confirmed booking overlaps → 409).
   * QUANTITY: increments blocked_qty on each local date in range. Pending requests (SOFT holds) don't stop a block.
   */
  async block(user: AuthUser, ctx: VendorContext, input: BlockInput) {
    const r = await this.owned(ctx, input.resource_id);
    const start = new Date(input.start_at);
    const end = new Date(input.end_at);
    if (!(end > start)) throw AppError.rule('end_at must be after start_at', [{ field: 'end_at', issue: 'lte_start' }]);

    if (r.capacityMode === 'EXCLUSIVE') {
      const rows = await this.prisma.$queryRaw<Array<{ id: string }>>`
        INSERT INTO resource_allocations (resource_id, status, block_reason, service_range, blocked_range, updated_at)
        VALUES (${r.id}::uuid, 'BLOCKED', ${input.reason}, ${tstzrange(start, end)}::tstzrange, ${tstzrange(start, end)}::tstzrange, now())
        RETURNING id`; // 23P01 → 409 SLOT_UNAVAILABLE via AllExceptionsFilter
      await this.audit.record(user, 'resource.block', 'resource', r.id, { after: input });
      return { id: rows[0].id, resource_id: r.id, start_at: start, end_at: end, reason: input.reason };
    }


    const dates = this.span(localDate(start, r.timezone), localDate(new Date(end.getTime() - 1), r.timezone), 366);
    await this.prisma.$transaction(async (tx) => {
      for (const d of dates) {
        await this.ensureInventoryRow(tx, r.id, d);
        const qty = input.qty ?? null;
        const rows = await tx.$queryRaw<Array<{ id: string }>>`
          UPDATE resource_inventory
             SET blocked_qty = blocked_qty + COALESCE(${qty}::int, total_qty - held_qty - confirmed_qty - blocked_qty),
                 version = version + 1, updated_at = now()
           WHERE resource_id = ${r.id}::uuid AND inv_date = ${d}::date
             AND total_qty - held_qty - confirmed_qty - blocked_qty >= COALESCE(${qty}::int, 0)
          RETURNING id`;
        if (rows.length === 0) throw AppError.conflict('CAPACITY_UNAVAILABLE', `Not enough free units to block on ${d}`);
      }
      await this.audit.record(user, 'resource.block', 'resource', r.id, { after: input }, tx);
    });
    return { resource_id: r.id, dates, reason: input.reason, qty: input.qty ?? 'all_free' };
  }

  async unblock(user: AuthUser, ctx: VendorContext, allocationId: string) {
    const rows = await this.prisma.$queryRaw<Array<{ id: string }>>`
      UPDATE resource_allocations a SET status = 'RELEASED', updated_at = now()
        FROM resources r
       WHERE a.id = ${allocationId}::uuid AND a.status = 'BLOCKED' AND r.id = a.resource_id AND r.vendor_id = ${ctx.vendorId}::uuid
      RETURNING a.id`;
    if (!rows.length) throw AppError.notFound('Block');
    await this.audit.record(user, 'resource.unblock', 'resource_allocation', allocationId);
  }

  /** Reset quantity blocks for a date range (QUANTITY resources). */
  async unblockQuantity(user: AuthUser, ctx: VendorContext, resourceId: string, from: string, to: string) {
    await this.owned(ctx, resourceId);
    const dates = this.span(from, to, 366);
    await this.prisma.$executeRaw`
      UPDATE resource_inventory SET blocked_qty = 0, version = version + 1, updated_at = now()
       WHERE resource_id = ${resourceId}::uuid AND inv_date BETWEEN ${dates[0]}::date AND ${dates.at(-1)}::date`;
    await this.audit.record(user, 'resource.unblock_qty', 'resource', resourceId, { after: { from, to } });
  }

  // ── helpers shared with availability/reservation services ──
  async owned(ctx: VendorContext, id: string) {
    const r = await this.prisma.resource.findFirst({ where: { id, vendorId: ctx.vendorId, deletedAt: null } });
    if (!r) throw AppError.notFound('Resource');
    return r;
  }

  /** Lazily create the inventory row for a date with total = override → rule → default (docs/07 §11.3). */
  async ensureInventoryRow(tx: Prisma.TransactionClient | PrismaService, resourceId: string, date: string) {
    const [res, rules, override] = await Promise.all([
      tx.resource.findUniqueOrThrow({ where: { id: resourceId }, select: { defaultQty: true } }),
      tx.availabilityRule.findMany({ where: { resourceId } }),
      tx.availabilityOverride.findUnique({ where: { resourceId_onDate: { resourceId, onDate: dateToDb(date) } } }),
    ]);
    const total = qtyForDate(date, res.defaultQty, rules.map(toRuleLike), toOverrideLike(override));
    await tx.$executeRaw`
      INSERT INTO resource_inventory (resource_id, inv_date, total_qty, updated_at)
      VALUES (${resourceId}::uuid, ${date}::date, ${total}, now())
      ON CONFLICT (resource_id, inv_date) DO NOTHING`;
  }

  private async syncInventoryTotal(resourceId: string, date: string, qty: number) {
    const rows = await this.prisma.$queryRaw<Array<{ id: string }>>`
      UPDATE resource_inventory SET total_qty = ${qty}, version = version + 1, updated_at = now()
       WHERE resource_id = ${resourceId}::uuid AND inv_date = ${date}::date AND held_qty + confirmed_qty + blocked_qty <= ${qty}
      RETURNING id`;
    const exists = await this.prisma.resourceInventory.count({ where: { resourceId, invDate: dateToDb(date) } });
    if (exists && !rows.length) throw AppError.conflict('CAPACITY_UNAVAILABLE', 'More units are already booked on this date than the new quantity');
  }

  private span(from: string, to: string, max: number): string[] {
    if (!isDate(from) || !isDate(to) || to < from) throw AppError.rule('Invalid date range', [{ field: 'from', issue: 'YYYY-MM-DD, from ≤ to' }]);
    const dates = dateRange(from, to);
    if (dates.length > max) throw AppError.rule(`At most ${max} days at once`);
    return dates;
  }
}

export function resourceView(r: {
  id: string; resourceType: string; name: string; capacityMode: string; defaultQty: number; seatingCapacity: number | null; diningCapacity: number | null;
  bufferBeforeMin: number; bufferAfterMin: number; groupKey: string | null; attributes: unknown; timezone: string; isActive: boolean;
}) {
  return {
    id: r.id,
    resource_type: r.resourceType,
    name: r.name,
    capacity_mode: r.capacityMode,
    default_qty: r.defaultQty,
    seating_capacity: r.seatingCapacity,
    dining_capacity: r.diningCapacity,
    buffer_before_min: r.bufferBeforeMin,
    buffer_after_min: r.bufferAfterMin,
    group_key: r.groupKey,
    attributes: r.attributes,
    timezone: r.timezone,
    is_active: r.isActive,
  };
}

function validateTimezone(tz?: string) {
  if (!tz) return;
  try {
    new Intl.DateTimeFormat('en', { timeZone: tz });
  } catch {
    throw AppError.rule('Unknown timezone', [{ field: 'timezone', issue: 'IANA name, e.g. Asia/Kolkata' }]);
  }
}

async function setLocation(tx: Prisma.TransactionClient, id: string, input: { lat?: number; lng?: number }) {
  if (input.lat === undefined || input.lng === undefined) return;
  await tx.$executeRaw`UPDATE resources SET location = ST_SetSRID(ST_MakePoint(${input.lng}, ${input.lat}), 4326)::geography WHERE id = ${id}::uuid`;
}
