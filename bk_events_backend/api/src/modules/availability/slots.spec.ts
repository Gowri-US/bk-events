import { blockedRange, qtyForDate, slotsForDate, tstzrange, validateWeeklySlots, type RuleLike } from './slots.js';
import { addDays, dateRange, daysBetween, localDate, localTime, weekdayOf, zonedToUtc } from './time.js';

const IST = 'Asia/Kolkata';
const rule = (p: Partial<RuleLike> & Pick<RuleLike, 'weekday' | 'startTime' | 'endTime'>): RuleLike => ({
  slotName: null, crossesMidnight: false, priceMinor: null, qty: null, validFrom: null, validTo: null, ...p,
});

describe('time zones', () => {
  it('converts IST wall-clock to UTC and back', () => {
    const d = zonedToUtc('2026-12-20', '15:00', IST);
    expect(d.toISOString()).toBe('2026-12-20T09:30:00.000Z');
    expect(localDate(d, IST)).toBe('2026-12-20');
    expect(localTime(d, IST)).toBe('15:00');
    expect(localDate(new Date('2026-12-20T19:00:00Z'), IST)).toBe('2026-12-21'); // 00:30 IST next day
  });

  it('handles DST zones for future expansion', () => {
    expect(zonedToUtc('2026-07-01', '10:00', 'America/New_York').toISOString()).toBe('2026-07-01T14:00:00.000Z'); // EDT
    expect(zonedToUtc('2026-12-01', '10:00', 'America/New_York').toISOString()).toBe('2026-12-01T15:00:00.000Z'); // EST
  });

  it('does date arithmetic', () => {
    expect(weekdayOf('2026-12-20')).toBe(0); // Sunday
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(dateRange('2026-02-27', '2026-03-01')).toEqual(['2026-02-27', '2026-02-28', '2026-03-01']);
    expect(daysBetween('2026-11-05', '2026-12-20')).toBe(45);
  });
});

describe('slot expansion', () => {
  const rules = [
    rule({ weekday: 0, startTime: '06:00', endTime: '14:00', slotName: { en: 'Morning' }, priceMinor: 6000000n }),
    rule({ weekday: 0, startTime: '15:00', endTime: '23:00', slotName: { en: 'Evening' }, priceMinor: 7000000n }),
    rule({ weekday: 0, startTime: '06:00', endTime: '23:00', slotName: { en: 'Full day' }, priceMinor: 12000000n }),
    rule({ weekday: 6, startTime: '20:00', endTime: '02:00', crossesMidnight: true }),
  ];

  it('builds UTC slots from the weekly template, sorted', () => {
    const slots = slotsForDate('2026-12-20', IST, rules, null);
    expect(slots.map((s) => s.key)).toEqual(['06:00-14:00', '06:00-23:00', '15:00-23:00']);
    expect(slots.find((s) => s.key === '15:00-23:00')!.start.toISOString()).toBe('2026-12-20T09:30:00.000Z');
  });

  it('handles overnight slots', () => {
    const [s] = slotsForDate('2026-12-19', IST, rules, null); // Saturday
    expect(s.end.toISOString()).toBe('2026-12-19T20:30:00.000Z'); // 02:00 IST on the 20th
  });

  it('applies overrides: closed day, or replacement slots', () => {
    expect(slotsForDate('2026-12-20', IST, rules, { isClosed: true, slots: null, qty: null })).toEqual([]);
    const special = slotsForDate('2026-12-20', IST, rules, { isClosed: false, slots: [{ start_time: '10:00', end_time: '18:00', price_minor: 9000000 }], qty: null });
    expect(special.map((s) => [s.key, s.priceMinor])).toEqual([['10:00-18:00', 9000000n]]);
  });

  it('respects valid_from/valid_to', () => {
    const seasonal = [rule({ weekday: 0, startTime: '09:00', endTime: '17:00', validFrom: '2027-01-01' })];
    expect(slotsForDate('2026-12-20', IST, seasonal, null)).toEqual([]);
  });

  it('resolves quantity: override → rule → default', () => {
    const qtyRules = [rule({ weekday: 0, startTime: '00:00', endTime: '23:59', qty: 1500 })];
    expect(qtyForDate('2026-12-20', 1000, qtyRules, null)).toBe(1500);
    expect(qtyForDate('2026-12-21', 1000, qtyRules, null)).toBe(1000);
    expect(qtyForDate('2026-12-20', 1000, qtyRules, { isClosed: false, slots: null, qty: 400 })).toBe(400);
    expect(qtyForDate('2026-12-20', 1000, qtyRules, { isClosed: true, slots: null, qty: null })).toBe(0);
  });
});

describe('weekly template validation', () => {
  it('allows containment (full day ⊃ morning) but not partial overlap', () => {
    expect(() =>
      validateWeeklySlots([
        { weekday: 0, start_time: '06:00', end_time: '14:00' },
        { weekday: 0, start_time: '06:00', end_time: '23:00' },
        { weekday: 0, start_time: '15:00', end_time: '23:00' },
      ]),
    ).not.toThrow();
    expect(() =>
      validateWeeklySlots([
        { weekday: 1, start_time: '06:00', end_time: '14:00' },
        { weekday: 1, start_time: '12:00', end_time: '20:00' },
      ]),
    ).toThrow(expect.objectContaining({ code: 'BUSINESS_RULE' }));
  });

  it('rejects inverted times and duplicates; overnight needs the flag', () => {
    expect(() => validateWeeklySlots([{ weekday: 2, start_time: '20:00', end_time: '02:00' }])).toThrow();
    expect(() => validateWeeklySlots([{ weekday: 2, start_time: '20:00', end_time: '02:00', crosses_midnight: true }])).not.toThrow();
    expect(() =>
      validateWeeklySlots([
        { weekday: 3, start_time: '09:00', end_time: '17:00' },
        { weekday: 3, start_time: '09:00', end_time: '17:00' },
      ]),
    ).toThrow();
  });
});

describe('buffers', () => {
  it('extends the blocked range by setup/cleaning buffers (docs/16 T4)', () => {
    const b = blockedRange(new Date('2026-12-20T09:30:00Z'), new Date('2026-12-20T17:30:00Z'), 120, 90);
    expect(tstzrange(b.start, b.end)).toBe('[2026-12-20T07:30:00.000Z,2026-12-20T19:00:00.000Z)');
  });
});
