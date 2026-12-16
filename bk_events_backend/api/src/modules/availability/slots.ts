import { AppError, type ErrorDetail } from '../../common/errors/app-error.js';
import type { BookingModel, CapacityMode, ResourceType } from '../../generated/prisma/enums.js';
import { addDays, minutesOf, weekdayOf, zonedToUtc } from './time.js';

/** Which resource types each booking model consumes (docs/07 §11.2). First = primary. */
export const MODEL_RESOURCES: Record<BookingModel, ResourceType[]> = {
  SLOT: ['HALL'],
  CAPACITY: ['KITCHEN', 'EVENT_SLOT_UNIT'],
  TEAM: ['TEAM'],
  VEHICLE: ['VEHICLE', 'DRIVER'],
  ROOM_INVENTORY: ['ROOM_TYPE'],
  QUOTE_ONLY: ['HALL', 'KITCHEN', 'TEAM', 'VEHICLE', 'DRIVER', 'ROOM_TYPE', 'EVENT_SLOT_UNIT', 'OTHER'],
};

export const CAPACITY_MODE: Record<ResourceType, CapacityMode> = {
  HALL: 'EXCLUSIVE',
  TEAM: 'EXCLUSIVE',
  VEHICLE: 'EXCLUSIVE',
  DRIVER: 'EXCLUSIVE',
  OTHER: 'EXCLUSIVE',
  KITCHEN: 'QUANTITY',
  ROOM_TYPE: 'QUANTITY',
  EVENT_SLOT_UNIT: 'QUANTITY',
};

/** Weekly template row (local time). */
export interface RuleLike {
  weekday: number;
  slotName: unknown;
  startTime: string; // HH:MM
  endTime: string; // HH:MM
  crossesMidnight: boolean;
  priceMinor: bigint | null;
  qty: number | null;
  validFrom: string | null; // YYYY-MM-DD
  validTo: string | null;
}

/** Date override (`availability_overrides`). `slots` replaces the template for that date. */
export interface OverrideLike {
  isClosed: boolean;
  slots: Array<{ name?: unknown; start_time: string; end_time: string; crosses_midnight?: boolean; price_minor?: number | null }> | null;
  qty: number | null;
}

export interface Slot {
  key: string; // "15:00-23:00" — stable id the apps send back
  name: unknown;
  start: Date; // UTC
  end: Date; // UTC
  priceMinor: bigint | null;
}

/** Slots offered on a local `date` for one resource: override wins over weekly template. */
export function slotsForDate(date: string, tz: string, rules: RuleLike[], override: OverrideLike | null): Slot[] {
  if (override?.isClosed) return [];
  const source =
    override?.slots?.map((s) => ({
      slotName: s.name ?? null,
      startTime: s.start_time,
      endTime: s.end_time,
      crossesMidnight: !!s.crosses_midnight,
      priceMinor: s.price_minor == null ? null : BigInt(s.price_minor),
    })) ??
    rules.filter(
      (r) => r.weekday === weekdayOf(date) && (!r.validFrom || r.validFrom <= date) && (!r.validTo || r.validTo >= date),
    );
  return source
    .map((r) => {
      const endDate = r.crossesMidnight ? addDays(date, 1) : date;
      return {
        key: `${r.startTime}-${r.endTime}`,
        name: r.slotName ?? null,
        start: zonedToUtc(date, r.startTime, tz),
        end: zonedToUtc(endDate, r.endTime, tz),
        priceMinor: r.priceMinor,
      };
    })
    .sort((a, b) => a.start.getTime() - b.start.getTime());
}

/** Quantity offered on a date: override → weekday rule → resource default. */
export function qtyForDate(date: string, defaultQty: number, rules: RuleLike[], override: OverrideLike | null): number {
  if (override?.isClosed) return 0;
  if (override?.qty != null) return override.qty;
  const rule = rules.find(
    (r) => r.weekday === weekdayOf(date) && r.qty != null && (!r.validFrom || r.validFrom <= date) && (!r.validTo || r.validTo >= date),
  );
  return rule?.qty ?? defaultQty;
}

/**
 * Template slots on the same weekday may not partially overlap. Full containment is allowed
 * ("Full day 06–23" contains "Morning 06–14"): the exclusion constraint still prevents booking both.
 */
export function validateWeeklySlots(rows: Array<{ weekday: number; start_time: string; end_time: string; crosses_midnight?: boolean }>): void {
  const issues: ErrorDetail[] = [];
  const span = (r: (typeof rows)[number]) => {
    const s = minutesOf(r.start_time);
    const e = minutesOf(r.end_time) + (r.crosses_midnight ? 24 * 60 : 0);
    return [s, e] as const;
  };
  rows.forEach((r, i) => {
    const [s, e] = span(r);
    if (e <= s) issues.push({ field: `rules[${i}]`, issue: 'end must be after start (set crosses_midnight for overnight slots)' });
  });
  for (let i = 0; i < rows.length; i++) {
    for (let j = i + 1; j < rows.length; j++) {
      if (rows[i].weekday !== rows[j].weekday) continue;
      const [a1, a2] = span(rows[i]);
      const [b1, b2] = span(rows[j]);
      const overlap = a1 < b2 && b1 < a2;
      const contains = (a1 <= b1 && a2 >= b2) || (b1 <= a1 && b2 >= a2);
      if (overlap && !contains) issues.push({ field: `rules[${j}]`, issue: `partially overlaps rules[${i}]` });
      if (a1 === b1 && a2 === b2) issues.push({ field: `rules[${j}]`, issue: `duplicates rules[${i}]` });
    }
  }
  if (issues.length) throw AppError.rule('Invalid weekly schedule', issues);
}

/** Range actually blocked on the resource: service time plus setup/cleaning or travel buffers. */
export function blockedRange(start: Date, end: Date, bufferBeforeMin: number, bufferAfterMin: number): { start: Date; end: Date } {
  return { start: new Date(start.getTime() - bufferBeforeMin * 60_000), end: new Date(end.getTime() + bufferAfterMin * 60_000) };
}

/** Postgres `tstzrange` literal, half-open like the DB constraint. */
export function tstzrange(start: Date, end: Date): string {
  return `[${start.toISOString()},${end.toISOString()})`;
}
