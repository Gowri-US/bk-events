import { AvailabilityService, type Plan } from './availability.service.js';
import { ReservationService } from './reservation.service.js';
import { addDays, localDate } from './time.js';

const IST = 'Asia/Kolkata';
const future = (days: number) => addDays(localDate(new Date(), IST), days);
const t = (s: string) => new Date(`1970-01-01T${s}:00.000Z`);

function res(p: Record<string, unknown>) {
  return {
    id: 'r1', resourceType: 'HALL', capacityMode: 'EXCLUSIVE', defaultQty: 1, seatingCapacity: null, bufferBeforeMin: 0, bufferAfterMin: 0,
    timezone: IST, rules: [], overrides: [], ...p,
  };
}

function service(model: string, resources: any[], extra: Record<string, unknown> = {}) {
  return {
    id: 's1', vendorId: 'v1', minGuests: null, maxGuests: null, minLeadDays: 1, maxAdvanceDays: 730,
    category: { bookingModel: model },
    resources: resources.map((r) => ({ qtyPerBooking: 1, isPool: false, ...('qtyPerBooking' in r ? { qtyPerBooking: r.qtyPerBooking } : {}), resource: r })),
    ...extra,
  } as any;
}

const svc = new AvailabilityService({} as any);
const allWeek = (start: string, end: string) => Array.from({ length: 7 }, (_, weekday) => ({
  weekday, slotName: null, startTime: t(start), endTime: t(end), crossesMidnight: false, priceMinor: 7000000n, qty: null, validFrom: null, validTo: null,
}));

describe('AvailabilityService.buildPlan', () => {
  it('SLOT: requires an offered slot; combined halls all required; buffers applied', () => {
    const halls = [
      res({ id: 'hallA', seatingCapacity: 500, bufferBeforeMin: 120, bufferAfterMin: 90, rules: allWeek('15:00', '23:00') }),
      res({ id: 'hallB', seatingCapacity: 300 }),
    ];
    const s = service('SLOT', halls);
    const date = future(30);
    expect(svc.buildPlan(s, { service_id: 's1', date, slot: '10:00-12:00' }).reasons).toEqual([{ field: 'slot', issue: 'not_offered_on_this_date' }]);

    const { plan } = svc.buildPlan(s, { service_id: 's1', date, slot: '15:00-23:00', guests: 700 });
    expect(plan!.exclusive).toHaveLength(1);
    expect(plan!.exclusive[0].pool).toBe(false);
    const a = plan!.exclusive[0].candidates.find((c) => c.resourceId === 'hallA')!;
    expect(a.blocked.end.getTime() - plan!.end.getTime()).toBe(90 * 60_000);
    expect(svc.buildPlan(s, { service_id: 's1', date, slot: '15:00-23:00', guests: 900 }).reasons).toContainEqual({ field: 'guests', issue: 'hall_seats_800' });
  });

  it('enforces lead time and booking window', () => {
    const s = service('SLOT', [res({ rules: allWeek('15:00', '23:00') })], { minLeadDays: 3 });
    expect(svc.buildPlan(s, { service_id: 's1', date: future(1), slot: '15:00-23:00' }).reasons).toContainEqual({ field: 'date', issue: 'book_at_least_3_days_ahead' });
    expect(svc.buildPlan(s, { service_id: 's1', date: future(800), slot: '15:00-23:00' }).reasons).toContainEqual({ field: 'date', issue: 'too_far_ahead' });
  });

  it('CAPACITY: plates from guests × qty_per_booking, one events/day unit', () => {
    const s = service('CAPACITY', [
      res({ id: 'kitchen', resourceType: 'KITCHEN', capacityMode: 'QUANTITY', defaultQty: 1000 }),
      res({ id: 'events', resourceType: 'EVENT_SLOT_UNIT', capacityMode: 'QUANTITY', defaultQty: 3 }),
    ]);
    const { plan } = svc.buildPlan(s, { service_id: 's1', date: future(10), guests: 400 });
    expect(plan!.quantity).toEqual([
      { resourceId: 'kitchen', dates: [future(10)], qty: 400 },
      { resourceId: 'events', dates: [future(10)], qty: 1 },
    ]);
  });

  it('VEHICLE: pools of vehicles and drivers, repeated per vehicle requested', () => {
    const s = service('VEHICLE', [
      res({ id: 'bus1', resourceType: 'VEHICLE' }), res({ id: 'bus2', resourceType: 'VEHICLE' }), res({ id: 'drv1', resourceType: 'DRIVER' }),
    ]);
    const start = new Date(Date.now() + 10 * 86_400_000);
    const { plan } = svc.buildPlan(s, { service_id: 's1', start_at: start.toISOString(), end_at: new Date(start.getTime() + 8 * 3_600_000).toISOString(), qty: 2 });
    expect(plan!.exclusive.map((n) => [n.pool, n.candidates.map((c) => c.resourceId)])).toEqual([
      [true, ['bus1', 'bus2']], [true, ['drv1']], [true, ['bus1', 'bus2']], [true, ['drv1']],
    ]);
  });

  it('ROOM_INVENTORY: one line per night, check-out night excluded', () => {
    const s = service('ROOM_INVENTORY', [res({ id: 'deluxe', resourceType: 'ROOM_TYPE', capacityMode: 'QUANTITY', defaultQty: 10 })]);
    const { plan } = svc.buildPlan(s, { service_id: 's1', check_in: future(20), check_out: future(22), qty: 6 });
    expect(plan!.quantity).toEqual([{ resourceId: 'deluxe', dates: [future(20), future(21)], qty: 6 }]);
  });

  it('refuses bookable models with no linked resources', () => {
    expect(svc.buildPlan(service('TEAM', []), { service_id: 's1' }).reasons).toEqual([{ field: 'service', issue: 'no_resources_configured' }]);
  });
});

describe('ReservationService', () => {
  const plan = (p: Partial<Plan>): Plan => ({
    serviceId: 's1', vendorId: 'v1', model: 'TEAM', start: new Date('2026-12-20T09:30:00Z'), end: new Date('2026-12-20T17:30:00Z'), slot: null, exclusive: [], quantity: [], ...p,
  });
  const blocked = { start: new Date('2026-12-20T09:00:00Z'), end: new Date('2026-12-20T18:00:00Z') };
  const exclusion = Object.assign(new Error('conflict'), { cause: { code: '23P01' } });

  function tx(opts: { busy?: string[]; soldOut?: boolean } = {}) {
    const log: string[] = [];
    const t: any = {
      log,
      $executeRawUnsafe: vi.fn(async (sql: string) => void log.push(sql.split(' ')[0])),
      $queryRaw: vi.fn(async (strings: TemplateStringsArray, ...values: unknown[]) => {
        const sql = strings.join('?');
        if (sql.includes('INSERT INTO resource_allocations')) {
          const rid = String(values[0]);
          if (opts.busy?.includes(rid)) throw exclusion;
          log.push(`alloc:${rid}`);
          return [{ id: `a-${rid}` }];
        }
        if (sql.includes('UPDATE resource_inventory')) {
          log.push(`inv:${String(values[1])}:${String(values[2])}`);
          return opts.soldOut ? [] : [{ id: 'inv' }];
        }
        return [];
      }),
      inventoryReservation: { create: vi.fn(async () => ({ id: 'ir' })) },
    };
    return t;
  }
  const resources = { ensureInventoryRow: vi.fn(async () => {}) } as any;
  const svc2 = new ReservationService(resources);

  it('falls through a busy pool unit to the next under a savepoint', async () => {
    const t = tx({ busy: ['team1'] });
    const out = await svc2.reserve(t, plan({ exclusive: [{ pool: true, candidates: [{ resourceId: 'team1', blocked }, { resourceId: 'team2', blocked }] }] }), { bookingId: 'b1', status: 'HELD' });
    expect(out.allocationIds).toEqual(['a-team2']);
    expect(t.log).toEqual(['SAVEPOINT', 'ROLLBACK', 'SAVEPOINT', 'alloc:team2', 'RELEASE']);
  });

  it('409 when every pool unit is taken', async () => {
    const t = tx({ busy: ['team1', 'team2'] });
    await expect(
      svc2.reserve(t, plan({ exclusive: [{ pool: true, candidates: [{ resourceId: 'team1', blocked }, { resourceId: 'team2', blocked }] }] }), { bookingId: 'b1', status: 'HELD' }),
    ).rejects.toMatchObject({ code: 'SLOT_UNAVAILABLE', status: 409 });
  });

  it('does not reuse a unit already taken by this booking (2 buses → 2 different buses)', async () => {
    const need = { pool: true, candidates: [{ resourceId: 'bus1', blocked }, { resourceId: 'bus2', blocked }] };
    const out = await svc2.reserve(tx(), plan({ exclusive: [need, need] }), { bookingId: 'b1', status: 'HELD' });
    expect(out.allocationIds).toEqual(['a-bus1', 'a-bus2']);
  });

  it('non-pool conflict surfaces as SLOT_UNAVAILABLE', async () => {
    await expect(
      svc2.reserve(tx({ busy: ['hall'] }), plan({ exclusive: [{ pool: false, candidates: [{ resourceId: 'hall', blocked }] }] }), { bookingId: 'b1', status: 'HELD' }),
    ).rejects.toMatchObject({ code: 'SLOT_UNAVAILABLE' });
  });

  it('reserves quantity in resource/date order and fails atomically when sold out', async () => {
    const t = tx();
    await svc2.reserve(t, plan({ quantity: [{ resourceId: 'r2', dates: ['2026-12-21', '2026-12-20'], qty: 5 }, { resourceId: 'r1', dates: ['2026-12-20'], qty: 5 }] }), { bookingId: 'b1', status: 'HELD' });
    expect(t.log).toEqual(['inv:r1:2026-12-20', 'inv:r2:2026-12-20', 'inv:r2:2026-12-21']);
    await expect(
      svc2.reserve(tx({ soldOut: true }), plan({ quantity: [{ resourceId: 'r1', dates: ['2026-12-20'], qty: 5 }] }), { bookingId: 'b1', status: 'HELD' }),
    ).rejects.toMatchObject({ code: 'CAPACITY_UNAVAILABLE' });
  });
});
