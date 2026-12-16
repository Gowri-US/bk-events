import { nextBookingStatus } from './booking-state.js';
import { chargeQty, pct, price, type PricingInput } from './pricing.js';

const NOW = new Date('2026-11-12T06:00:00Z');
const base = (p: Partial<PricingInput>): PricingInput => ({
  slot: null, pkg: null, addons: [], gstBps: 1800, sacCode: '997212', vendorGstRegistered: true, feeMinor: 19_900n, feeGstBps: 1800,
  advancePct: 25, balanceDueDays: 7, eventStart: new Date('2026-12-20T09:30:00Z'), now: NOW, ...p,
});

describe('pricing (docs/01 §4.3 worked examples)', () => {
  it('auditorium: ₹1,20,000 slot + 18% GST + ₹199 fee, 25% advance, balance 7 days before', () => {
    const b = price(base({ slot: { name: 'Evening', priceMinor: 12_000_000n } }));
    expect(b.subtotal_minor).toBe(12_000_000n);
    expect(b.tax_minor).toBe(2_160_000n); // ₹21,600
    expect(b.fee_minor).toBe(19_900n + 3_582n); // ₹199 + ₹35.82 GST
    expect(b.total_minor).toBe(14_160_000n + 23_482n);
    expect(b.schedule).toEqual([
      { kind: 'ADVANCE', amount_minor: 3_540_000n + 23_482n, due_at: null }, // ₹35,400 + fee
      { kind: 'BALANCE', amount_minor: 10_620_000n, due_at: new Date('2026-12-13T09:30:00Z') }, // ₹1,06,200
    ]);
    expect(b.schedule.reduce((n, s) => n + s.amount_minor, 0n)).toBe(b.total_minor);
  });

  it('catering: 500 × ₹650 per plate at 5% GST', () => {
    const b = price(base({ gstBps: 500, guests: 500, pkg: { id: 'p', name: 'Premium', priceModel: 'PER_PERSON', priceMinor: 65_000n, minQty: 100, maxQty: 2000, includedHours: null } }));
    expect(b.subtotal_minor).toBe(32_500_000n); // ₹3,25,000
    expect(b.tax_minor).toBe(1_625_000n); // ₹16,250
  });

  it('non-GST vendor (docs example B) is charged no GST on the service', () => {
    const b = price(base({ vendorGstRegistered: false, pkg: { id: 'p', name: 'Photo', priceModel: 'FLAT', priceMinor: 8_500_000n, minQty: 1, maxQty: null, includedHours: null } }));
    expect(b.tax_minor).toBe(0n);
    expect(b.fee_tax_minor).toBe(3_582n); // platform fee still has GST
  });

  it('requires full payment when the balance due date has already passed', () => {
    const b = price(base({ slot: { name: 'Evening', priceMinor: 12_000_000n }, eventStart: new Date('2026-11-15T09:30:00Z') }));
    expect(b.schedule).toEqual([{ kind: 'FULL', amount_minor: b.total_minor, due_at: null }]);
  });

  it('rounds the advance up to a whole rupee', () => {
    const b = price(base({ pkg: { id: 'p', name: 'X', priceModel: 'FLAT', priceMinor: 100_500n, minQty: 1, maxQty: null, includedHours: null }, vendorGstRegistered: false }));
    expect(b.schedule[0].amount_minor - b.fee_minor).toBe(25_200n); // 25% of ₹1,005 = ₹251.25 → ₹252
  });

  it('per-hour packages charge at least the included hours; add-ons multiply by their unit', () => {
    const b = price(base({
      hours: 3,
      guests: 300,
      pkg: { id: 'p', name: 'DJ', priceModel: 'PER_HOUR', priceMinor: 500_000n, minQty: 1, maxQty: null, includedHours: 4 },
      addons: [{ id: 'a', name: 'Welcome drink', priceModel: 'PER_PERSON', priceMinor: 5_000n, maxQty: null, qty: 1 }],
    }));
    expect(b.lines.map((l) => [l.name, l.qty, l.amount_minor])).toEqual([
      ['DJ', 4, 2_000_000n],
      ['Welcome drink', 300, 1_500_000n],
      ['Convenience fee', 1, 19_900n],
    ]);
  });

  it('validates package quantity limits and missing inputs', () => {
    const pkg = { id: 'p', name: 'Basic', priceModel: 'PER_PERSON' as const, priceMinor: 25_000n, minQty: 100, maxQty: 500, includedHours: null };
    expect(() => price(base({ pkg, guests: 50 }))).toThrow(expect.objectContaining({ code: 'BUSINESS_RULE' }));
    expect(() => price(base({ pkg, guests: 600 }))).toThrow();
    expect(() => price(base({ pkg }))).toThrow(); // guests missing
  });

  it('helpers', () => {
    expect(pct(10_000n, 1800)).toBe(1_800n);
    expect(pct(19_900n, 1800)).toBe(3_582n);
    expect(chargeQty('PER_NIGHT', { nights: 2, units: 6 })).toBe(12);
    expect(chargeQty('PER_DAY', { hours: 30 })).toBe(2);
  });
});

describe('booking state machine (docs/06 §10.1)', () => {
  it('request → accept → pay → start → complete', () => {
    let s = nextBookingStatus('DRAFT', 'SUBMIT');
    expect(s).toBe('PENDING_VENDOR_APPROVAL');
    s = nextBookingStatus(s, 'VENDOR_ACCEPT');
    expect(s).toBe('AWAITING_PAYMENT');
    s = nextBookingStatus(s, 'PAYMENT_CAPTURED');
    expect(s).toBe('CONFIRMED');
    expect(nextBookingStatus(nextBookingStatus(s, 'START'), 'COMPLETE')).toBe('COMPLETED');
  });

  it('expiry, rejection and illegal moves', () => {
    expect(nextBookingStatus('PENDING_VENDOR_APPROVAL', 'REQUEST_EXPIRED')).toBe('EXPIRED');
    expect(nextBookingStatus('AWAITING_PAYMENT', 'PAYMENT_WINDOW_EXPIRED')).toBe('EXPIRED');
    expect(nextBookingStatus('PENDING_VENDOR_APPROVAL', 'SLOT_TAKEN')).toBe('REJECTED');
    expect(() => nextBookingStatus('PENDING_VENDOR_APPROVAL', 'PAYMENT_CAPTURED')).toThrow(expect.objectContaining({ code: 'INVALID_STATE_TRANSITION', status: 409 }));
    expect(() => nextBookingStatus('COMPLETED', 'CUSTOMER_CANCEL')).toThrow();
    expect(() => nextBookingStatus('PENDING_VENDOR_APPROVAL', 'VENDOR_CANCEL')).toThrow(); // vendors reject requests, not cancel
  });
});
