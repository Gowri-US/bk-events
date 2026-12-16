import { Injectable } from '@nestjs/common';
import { AppError, type ErrorDetail } from '../../common/errors/app-error.js';
import { PrismaService } from '../../infra/prisma/prisma.service.js';
import type { BookingModel } from '../../generated/prisma/enums.js';
import { listableVendor } from '../vendors/vendor-visibility.js';
import type { VendorContext } from '../vendors/vendor-access.js';
import { toOverrideLike, toRuleLike } from './resources.service.js';
import { blockedRange, qtyForDate, slotsForDate, tstzrange, type Slot } from './slots.js';
import { addDays, dateRange, daysBetween, isDate, localDate } from './time.js';

/** What the customer asks for; which fields matter depends on the booking model (docs/11 §16.4). */
export interface AvailabilityRequest {
  service_id: string;
  date?: string; // SLOT, CAPACITY, TEAM/VEHICLE (with times)
  slot?: string; // SLOT: slot key "15:00-23:00"
  start_at?: string; // TEAM / VEHICLE: ISO instants
  end_at?: string;
  guests?: number;
  check_in?: string; // ROOM_INVENTORY
  check_out?: string;
  qty?: number; // rooms / vehicles / plates override
}

export interface ExclusiveNeed {
  pool: boolean; // pool: any one candidate; otherwise: every candidate
  candidates: Array<{ resourceId: string; blocked: { start: Date; end: Date } }>;
}

export interface QuantityNeed {
  resourceId: string;
  dates: string[];
  qty: number;
}

/** Fully-resolved demand for one booking: shared by check (read) and reserve (write). */
export interface Plan {
  serviceId: string;
  vendorId: string;
  model: BookingModel;
  start: Date;
  end: Date;
  slot: Slot | null;
  exclusive: ExclusiveNeed[];
  quantity: QuantityNeed[];
}

export interface CheckResult {
  available: boolean;
  reasons: ErrorDetail[];
  slot?: { key: string; start_at: Date; end_at: Date; price_minor: number | null };
  alternatives?: Array<{ key: string; start_at: Date; end_at: Date }>;
}

type ServiceForPlan = NonNullable<Awaited<ReturnType<AvailabilityService['loadService']>>>;

@Injectable()
export class AvailabilityService {
  constructor(private readonly prisma: PrismaService) {}

  /** Public read path. Never trusted for writes: the booking engine re-checks inside its transaction. */
  async check(req: AvailabilityRequest): Promise<CheckResult> {
    const service = await this.loadService(req.service_id, true);
    const { plan, reasons } = this.buildPlan(service, req);
    if (!plan) return { available: false, reasons };

    reasons.push(...(await this.conflictsFor(plan)));
    const result: CheckResult = { available: reasons.length === 0, reasons };
    if (plan.slot) {
      result.slot = { key: plan.slot.key, start_at: plan.slot.start, end_at: plan.slot.end, price_minor: plan.slot.priceMinor === null ? null : Number(plan.slot.priceMinor) };
      if (!result.available && req.date) result.alternatives = await this.freeSlots(service, req.date, plan.slot.key);
    }
    return result;
  }

  /** Booking engine entry point: same rules, but the caller decides how to persist. */
  async plan(req: AvailabilityRequest, requirePublished = true): Promise<Plan> {
    const service = await this.loadService(req.service_id, requirePublished);
    const { plan, reasons } = this.buildPlan(service, req);
    if (!plan) throw AppError.rule('Booking request is not valid for this service', reasons);
    return plan;
  }

  /** Customer calendar for a month: per-day state the apps colour (docs/14 C10). */
  async monthCalendar(serviceId: string, month: string) {
    if (!/^\d{4}-\d{2}$/.test(month)) throw AppError.rule('month must be YYYY-MM', [{ field: 'month', issue: 'format' }]);
    const service = await this.loadService(serviceId, true);
    const first = `${month}-01`;
    const last = addDays(addDays(first, 32).slice(0, 8) + '01', -1);
    const days = dateRange(first, last);
    const resources = service.resources.map((sr) => sr.resource);
    const ids = resources.map((r) => r.id);
    const from = new Date(`${addDays(first, -1)}T00:00:00Z`);
    const to = new Date(`${addDays(last, 2)}T00:00:00Z`);

    const allocations = ids.length
      ? await this.prisma.$queryRaw<Array<{ resource_id: string; lo: Date; hi: Date }>>`
          SELECT resource_id, lower(blocked_range) AS lo, upper(blocked_range) AS hi FROM resource_allocations
           WHERE resource_id = ANY(${ids}::uuid[]) AND status IN ('HELD','CONFIRMED','BLOCKED')
             AND blocked_range && tstzrange(${from}, ${to})`
      : [];
    const inventory = await this.prisma.resourceInventory.findMany({
      where: { resourceId: { in: ids }, invDate: { gte: new Date(`${first}T00:00:00Z`), lte: new Date(`${last}T00:00:00Z`) } },
    });
    const pending = await this.prisma.booking.findMany({
      where: { serviceId, status: 'PENDING_VENDOR_APPROVAL', startsAt: { gte: from, lt: to } },
      select: { startsAt: true },
    });

    const tz = resources[0]?.timezone ?? 'Asia/Kolkata';
    const minDate = addDays(localDate(new Date(), tz), service.minLeadDays);
    const maxDate = addDays(localDate(new Date(), tz), service.maxAdvanceDays);
    const model = service.category.bookingModel;

    return {
      service_id: serviceId,
      month,
      booking_model: model,
      days: days.map((date) => {
        if (date < minDate || date > maxDate) return { date, status: 'unbookable' as const };
        const busy = (rid: string, s: Date, e: Date) => allocations.some((a) => a.resource_id === rid && a.lo < e && a.hi > s);

        if (model === 'SLOT') {
          const hall = service.resources.find((sr) => sr.resource.resourceType === 'HALL')?.resource;
          if (!hall) return { date, status: 'unbookable' as const };
          const slots = slotsForDate(date, hall.timezone, hall.rules.map(toRuleLike), toOverrideLike(hall.overrides.find((o) => o.onDate.toISOString().startsWith(date))));
          const view = slots.map((s) => {
            const b = blockedRange(s.start, s.end, hall.bufferBeforeMin, hall.bufferAfterMin);
            const taken = service.resources.filter((sr) => sr.resource.resourceType === 'HALL').some((sr) => busy(sr.resource.id, b.start, b.end));
            const requested = pending.filter((p) => p.startsAt.getTime() === s.start.getTime()).length;
            return { key: s.key, name: s.name, start_at: s.start, end_at: s.end, price_minor: s.priceMinor === null ? null : Number(s.priceMinor), status: taken ? 'booked' : requested ? 'requested' : 'available', pending_requests: requested };
          });
          const status = view.length === 0 ? 'closed' : view.every((v) => v.status === 'booked') ? 'booked' : view.some((v) => v.status === 'available') ? 'available' : 'requested';
          return { date, status, slots: view };
        }

        if (model === 'CAPACITY' || model === 'ROOM_INVENTORY') {
          const sr = service.resources.find((x) => x.resource.capacityMode === 'QUANTITY' && x.resource.resourceType !== 'EVENT_SLOT_UNIT');
          if (!sr) return { date, status: 'unbookable' as const };
          const r = sr.resource;
          const row = inventory.find((i) => i.resourceId === r.id && i.invDate.toISOString().startsWith(date));
          const total = row?.totalQty ?? qtyForDate(date, r.defaultQty, r.rules.map(toRuleLike), toOverrideLike(r.overrides.find((o) => o.onDate.toISOString().startsWith(date))));
          const remaining = row ? row.totalQty - row.heldQty - row.confirmedQty - row.blockedQty : total;
          return { date, status: remaining <= 0 ? (total === 0 ? 'closed' : 'booked') : 'available', remaining };
        }

        if (model === 'TEAM' || model === 'VEHICLE') {
          const units = service.resources.filter((sr) => sr.resource.resourceType === (model === 'TEAM' ? 'TEAM' : 'VEHICLE')).map((sr) => sr.resource);
          const dayStart = new Date(`${date}T00:00:00Z`); // approximate: whole UTC day window for the hint
          const dayEnd = new Date(`${addDays(date, 1)}T00:00:00Z`);
          const freeUnits = units.filter((u) => !busy(u.id, dayStart, dayEnd)).length;
          return { date, status: units.length === 0 ? 'unbookable' : freeUnits === 0 ? 'limited' : 'available', free_units: freeUnits, total_units: units.length };
        }

        return { date, status: 'on_request' as const }; // QUOTE_ONLY
      }),
    };
  }

  /**
   * One-day badge for search/compare cards (docs/14 C9): AVAILABLE | LIMITED | UNAVAILABLE | ON_REQUEST | CLOSED.
   * A hint only — the quote/booking path re-checks precisely.
   */
  async dayStatus(serviceId: string, date: string, slot?: string): Promise<string> {
    try {
      const cal = await this.monthCalendar(serviceId, date.slice(0, 7));
      const day = cal.days.find((d) => d.date === date) as { status: string; slots?: Array<{ key: string; status: string }>; remaining?: number } | undefined;
      if (!day) return 'UNAVAILABLE';
      if (slot && day.slots) {
        const s = day.slots.find((x) => x.key === slot);
        return !s ? 'CLOSED' : s.status === 'available' ? 'AVAILABLE' : s.status === 'requested' ? 'LIMITED' : 'UNAVAILABLE';
      }
      return { available: 'AVAILABLE', requested: 'LIMITED', limited: 'LIMITED', booked: 'UNAVAILABLE', closed: 'CLOSED', unbookable: 'UNAVAILABLE', on_request: 'ON_REQUEST' }[day.status] ?? 'UNAVAILABLE';
    } catch {
      return 'UNAVAILABLE';
    }
  }

  /** Vendor calendar: raw allocations + inventory for the resources in view (docs/14 V7). */
  async vendorCalendar(ctx: VendorContext, from: string, to: string, resourceIds?: string[]) {
    if (!isDate(from) || !isDate(to) || to < from || daysBetween(from, to) > 92) {
      throw AppError.rule('Invalid range (YYYY-MM-DD, at most 92 days)', [{ field: 'from', issue: 'invalid' }]);
    }
    const resources = await this.prisma.resource.findMany({
      where: { vendorId: ctx.vendorId, deletedAt: null, ...(resourceIds?.length && { id: { in: resourceIds } }) },
      select: { id: true, name: true, resourceType: true, capacityMode: true, timezone: true },
    });
    const ids = resources.map((r) => r.id);
    const lo = new Date(`${from}T00:00:00Z`);
    const hi = new Date(`${addDays(to, 1)}T00:00:00Z`);
    const allocations = ids.length
      ? await this.prisma.$queryRaw<Array<{ id: string; resource_id: string; status: string; block_reason: string | null; booking_id: string | null; code: string | null; booking_status: string | null; start_at: Date; end_at: Date; expires_at: Date | null }>>`
          SELECT a.id, a.resource_id, a.status, a.block_reason, a.booking_id, b.code, b.status AS booking_status,
                 lower(a.service_range) AS start_at, upper(a.service_range) AS end_at, a.expires_at
            FROM resource_allocations a LEFT JOIN bookings b ON b.id = a.booking_id
           WHERE a.resource_id = ANY(${ids}::uuid[]) AND a.status IN ('HELD','CONFIRMED','BLOCKED')
             AND a.blocked_range && tstzrange(${lo}, ${hi})
           ORDER BY lower(a.service_range)`
      : [];
    const inventory = await this.prisma.resourceInventory.findMany({
      where: { resourceId: { in: ids }, invDate: { gte: lo, lt: hi } },
      orderBy: { invDate: 'asc' },
    });
    // Requests don't hold capacity (SOFT holds) but vendors need to see them on the calendar.
    const requests = await this.prisma.booking.findMany({
      where: { vendorId: ctx.vendorId, status: 'PENDING_VENDOR_APPROVAL', startsAt: { lt: hi }, endsAt: { gt: lo } },
      select: { id: true, code: true, serviceId: true, startsAt: true, endsAt: true, guestCount: true, vendorResponseDueAt: true },
    });
    return {
      resources: resources.map((r) => ({ id: r.id, name: r.name, resource_type: r.resourceType, capacity_mode: r.capacityMode, timezone: r.timezone })),
      allocations: allocations.map((a) => ({ ...a, kind: a.status === 'BLOCKED' ? 'block' : a.status === 'HELD' ? 'held' : 'confirmed' })),
      inventory: inventory.map((i) => ({ resource_id: i.resourceId, date: i.invDate.toISOString().slice(0, 10), total: i.totalQty, held: i.heldQty, confirmed: i.confirmedQty, blocked: i.blockedQty, remaining: i.totalQty - i.heldQty - i.confirmedQty - i.blockedQty })),
      requests: requests.map((b) => ({ id: b.id, code: b.code, service_id: b.serviceId, start_at: b.startsAt, end_at: b.endsAt, guests: b.guestCount, respond_by: b.vendorResponseDueAt })),
    };
  }

  // ── internals ──
  async loadService(id: string, requirePublished: boolean) {
    const s = await this.prisma.service.findFirst({
      where: {
        id,
        deletedAt: null,
        ...(requirePublished && { status: 'PUBLISHED', vendor: listableVendor() }),
      },
      include: {
        category: { select: { bookingModel: true } },
        resources: {
          where: { resource: { deletedAt: null, isActive: true } },
          include: { resource: { include: { rules: true, overrides: true } } },
        },
      },
    });
    if (!s) throw AppError.notFound('Service');
    return s;
  }

  /** Pure rules → Plan (or reasons why the request itself is invalid). */
  buildPlan(s: ServiceForPlan, req: AvailabilityRequest): { plan: Plan | null; reasons: ErrorDetail[] } {
    const reasons: ErrorDetail[] = [];
    const model = s.category.bookingModel;
    const linked = s.resources.map((sr) => ({ ...sr.resource, qtyPerBooking: sr.qtyPerBooking, isPool: sr.isPool }));
    const tz = linked[0]?.timezone ?? 'Asia/Kolkata';
    const today = localDate(new Date(), tz);
    const bad = (field: string, issue: string) => ({ plan: null, reasons: [...reasons, { field, issue }] });

    if (model !== 'QUOTE_ONLY' && linked.length === 0) return bad('service', 'no_resources_configured');
    if (req.guests != null) {
      if (s.minGuests != null && req.guests < s.minGuests) reasons.push({ field: 'guests', issue: `min_${s.minGuests}` });
      if (s.maxGuests != null && req.guests > s.maxGuests) reasons.push({ field: 'guests', issue: `max_${s.maxGuests}` });
    }
    const leadCheck = (date: string) => {
      if (date < addDays(today, s.minLeadDays)) reasons.push({ field: 'date', issue: `book_at_least_${s.minLeadDays}_days_ahead` });
      if (date > addDays(today, s.maxAdvanceDays)) reasons.push({ field: 'date', issue: 'too_far_ahead' });
    };
    const ruleOf = (r: (typeof linked)[number]) => r.rules.map(toRuleLike);
    const overrideOf = (r: (typeof linked)[number], date: string) => toOverrideLike(r.overrides.find((o) => o.onDate.toISOString().startsWith(date)));
    const exclusiveNeed = (units: typeof linked, start: Date, end: Date, pool: boolean): ExclusiveNeed => ({
      pool,
      candidates: units.map((u) => ({ resourceId: u.id, blocked: blockedRange(start, end, u.bufferBeforeMin, u.bufferAfterMin) })),
    });
    const timed = (): { start: Date; end: Date } | null => {
      if (!req.start_at || !req.end_at) return null;
      const start = new Date(req.start_at);
      const end = new Date(req.end_at);
      if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || end <= start) return null;
      return { start, end };
    };

    switch (model) {
      case 'SLOT': {
        if (!req.date || !isDate(req.date)) return bad('date', 'required');
        if (!req.slot) return bad('slot', 'required');
        const halls = linked.filter((r) => r.resourceType === 'HALL');
        const slot = slotsForDate(req.date, halls[0].timezone, ruleOf(halls[0]), overrideOf(halls[0], req.date)).find((x) => x.key === req.slot);
        if (!slot) return bad('slot', 'not_offered_on_this_date');
        leadCheck(req.date);
        const seats = halls.reduce((n, h) => n + (h.seatingCapacity ?? 0), 0);
        if (req.guests != null && seats > 0 && req.guests > seats) reasons.push({ field: 'guests', issue: `hall_seats_${seats}` });
        if (reasons.length) return { plan: null, reasons };
        // Combined halls: every linked hall must be free.
        const plan: Plan = { serviceId: s.id, vendorId: s.vendorId, model, start: slot.start, end: slot.end, slot, exclusive: [exclusiveNeed(halls, slot.start, slot.end, false)], quantity: [] };
        return { plan, reasons };
      }

      case 'CAPACITY': {
        if (!req.date || !isDate(req.date)) return bad('date', 'required');
        const plates = req.qty ?? req.guests;
        if (!plates || plates < 1) return bad('guests', 'required');
        leadCheck(req.date);
        if (reasons.length) return { plan: null, reasons };
        const quantity: QuantityNeed[] = linked
          .filter((r) => r.capacityMode === 'QUANTITY')
          .map((r) => ({ resourceId: r.id, dates: [req.date!], qty: r.resourceType === 'EVENT_SLOT_UNIT' ? r.qtyPerBooking : plates * r.qtyPerBooking }));
        const start = new Date(`${req.date}T00:00:00Z`);
        return { plan: { serviceId: s.id, vendorId: s.vendorId, model, start, end: new Date(start.getTime() + 86_400_000), slot: null, exclusive: [], quantity }, reasons };
      }

      case 'TEAM':
      case 'VEHICLE': {
        const t = timed();
        if (!t) return bad('start_at', 'start_at and end_at required (end after start)');
        leadCheck(localDate(t.start, tz));
        if (reasons.length) return { plan: null, reasons };
        const primary = model === 'TEAM' ? 'TEAM' : 'VEHICLE';
        const units = linked.filter((r) => r.resourceType === primary);
        const exclusive = [exclusiveNeed(units, t.start, t.end, true)];
        const drivers = linked.filter((r) => r.resourceType === 'DRIVER');
        if (model === 'VEHICLE' && drivers.length) exclusive.push(exclusiveNeed(drivers, t.start, t.end, true));
        const count = req.qty ?? 1; // e.g. 2 buses
        const needs = Array.from({ length: count }, () => exclusive).flat();
        return { plan: { serviceId: s.id, vendorId: s.vendorId, model, start: t.start, end: t.end, slot: null, exclusive: needs, quantity: [] }, reasons };
      }

      case 'ROOM_INVENTORY': {
        if (!req.check_in || !req.check_out || !isDate(req.check_in) || !isDate(req.check_out) || req.check_out <= req.check_in) {
          return bad('check_in', 'check_in and check_out required (check_out after check_in)');
        }
        if (daysBetween(req.check_in, req.check_out) > 30) return bad('check_out', 'max_30_nights');
        leadCheck(req.check_in);
        if (reasons.length) return { plan: null, reasons };
        const nights = dateRange(req.check_in, addDays(req.check_out, -1));
        const rooms = req.qty ?? 1;
        const quantity = linked.filter((r) => r.resourceType === 'ROOM_TYPE').map((r) => ({ resourceId: r.id, dates: nights, qty: rooms * r.qtyPerBooking }));
        return {
          plan: { serviceId: s.id, vendorId: s.vendorId, model, start: new Date(`${req.check_in}T00:00:00Z`), end: new Date(`${req.check_out}T00:00:00Z`), slot: null, exclusive: [], quantity },
          reasons,
        };
      }

      case 'QUOTE_ONLY': {
        const date = req.date ?? (req.start_at ? localDate(new Date(req.start_at), tz) : undefined);
        if (!date || !isDate(date)) return bad('date', 'required');
        leadCheck(date);
        const start = new Date(`${date}T00:00:00Z`);
        return { plan: reasons.length ? null : { serviceId: s.id, vendorId: s.vendorId, model, start, end: new Date(start.getTime() + 86_400_000), slot: null, exclusive: [], quantity: [] }, reasons };
      }
    }
  }

  /** Read-only conflict scan for a plan (no locks). */
  /** Read-only conflict scan (no locks): used by check() and by the booking engine before creating requests. */
  async conflictsFor(plan: Plan): Promise<ErrorDetail[]> {
    const reasons: ErrorDetail[] = [];
    const taken = new Set<string>(); // pool units already counted for an earlier need (e.g. 2 buses)
    for (const need of plan.exclusive) {
      const free: string[] = [];
      for (const c of need.candidates) {
        if (taken.has(c.resourceId)) continue;
        const [row] = await this.prisma.$queryRaw<Array<{ busy: boolean }>>`
          SELECT EXISTS (SELECT 1 FROM resource_allocations WHERE resource_id = ${c.resourceId}::uuid
                          AND status IN ('HELD','CONFIRMED','BLOCKED') AND blocked_range && ${tstzrange(c.blocked.start, c.blocked.end)}::tstzrange) AS busy`;
        if (!row.busy) free.push(c.resourceId);
      }
      if (need.pool) {
        if (free.length === 0) reasons.push({ field: 'availability', issue: 'no_free_unit' });
        else taken.add(free[0]);
      } else if (free.length !== need.candidates.length) {
        reasons.push({ field: 'availability', issue: 'slot_taken' });
      }
    }
    for (const q of plan.quantity) {
      const rows = await this.prisma.resourceInventory.findMany({ where: { resourceId: q.resourceId, invDate: { in: q.dates.map((d) => new Date(`${d}T00:00:00Z`)) } } });
      const res = await this.prisma.resource.findUniqueOrThrow({ where: { id: q.resourceId }, include: { rules: true, overrides: true } });
      for (const d of q.dates) {
        const row = rows.find((r) => r.invDate.toISOString().startsWith(d));
        const remaining = row
          ? row.totalQty - row.heldQty - row.confirmedQty - row.blockedQty
          : qtyForDate(d, res.defaultQty, res.rules.map(toRuleLike), toOverrideLike(res.overrides.find((o) => o.onDate.toISOString().startsWith(d))));
        if (remaining < q.qty) reasons.push({ field: `availability.${d}`, issue: `only_${Math.max(remaining, 0)}_left` });
      }
    }
    return reasons;
  }

  private async freeSlots(s: ServiceForPlan, date: string, exceptKey: string) {
    const out: Array<{ key: string; start_at: Date; end_at: Date }> = [];
    const hall = s.resources.find((sr) => sr.resource.resourceType === 'HALL')?.resource;
    if (!hall) return out;
    const slots = slotsForDate(date, hall.timezone, hall.rules.map(toRuleLike), toOverrideLike(hall.overrides.find((o) => o.onDate.toISOString().startsWith(date))));
    for (const slot of slots.filter((x) => x.key !== exceptKey)) {
      const { plan } = this.buildPlan(s, { service_id: s.id, date, slot: slot.key });
      if (plan && (await this.conflictsFor(plan)).length === 0) out.push({ key: slot.key, start_at: slot.start, end_at: slot.end });
    }
    return out;
  }
}
