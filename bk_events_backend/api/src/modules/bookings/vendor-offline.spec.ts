import { describe, expect, it } from 'vitest';
import { validDeepLink } from '../admin/banners.module.js';
import { withoutFee, type BreakdownSnapshot } from './booking-engine.service.js';
import { istHour, REMINDER_DAYS } from './booking-reminders.service.js';
import { nextBookingStatus } from './booking-state.js';

describe('vendor offline booking', () => {
  it('VENDOR_CREATE goes straight from DRAFT to CONFIRMED and nowhere else', () => {
    expect(nextBookingStatus('DRAFT', 'VENDOR_CREATE')).toBe('CONFIRMED');
    expect(() => nextBookingStatus('PENDING_VENDOR_APPROVAL', 'VENDOR_CREATE')).toThrow();
  });

  it('drops the platform fee line and its amount', () => {
    const b: BreakdownSnapshot = {
      lines: [
        { type: 'PACKAGE', ref_id: 'p', name: 'Hall', qty: 1, unit_price_minor: 3_050_000, amount_minor: 3_050_000, tax_rate_bps: 0, tax_minor: 0, sac_code: null },
        { type: 'FEE', ref_id: null, name: 'Convenience fee', qty: 1, unit_price_minor: 19_900, amount_minor: 19_900, tax_rate_bps: 1800, tax_minor: 3_582, sac_code: '998599' },
      ],
      subtotal_minor: 3_050_000,
      tax_minor: 0,
      fee_minor: 23_482,
      discount_minor: 0,
      total_minor: 3_073_482,
    };
    const out = withoutFee(b);
    expect(out.lines.map((l) => l.type)).toEqual(['PACKAGE']);
    expect(out.fee_minor).toBe(0);
    expect(out.total_minor).toBe(3_050_000);
    expect(withoutFee(out).total_minor).toBe(3_050_000); // idempotent
  });
});

describe('booking reminders', () => {
  it('reminds 2 days before, the day before and on the day', () => {
    expect([...REMINDER_DAYS]).toEqual([2, 1, 0]);
  });
  it('computes the IST hour (UTC+5:30)', () => {
    expect(istHour(new Date('2026-11-27T01:30:00Z'))).toBe(7);
    expect(istHour(new Date('2026-11-27T18:29:00Z'))).toBe(23);
    expect(istHour(new Date('2026-11-27T18:30:00Z'))).toBe(0);
  });
});

describe('banner deep links', () => {
  it('accepts app paths and https only', () => {
    expect(validDeepLink(null)).toBe(true);
    expect(validDeepLink('/service/123')).toBe(true);
    expect(validDeepLink('https://bkevents.in/offer')).toBe(true);
    expect(validDeepLink('javascript:alert(1)')).toBe(false);
    expect(validDeepLink('http://insecure.example')).toBe(false);
    expect(validDeepLink('data:text/html,x')).toBe(false);
  });
});
