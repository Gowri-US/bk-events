import { parseLocale, t } from './i18n.js';
import { toSnake } from './serialize.js';

describe('i18n', () => {
  it('picks the requested language with English fallback', () => {
    expect(t({ en: 'Wedding', ml: 'വിവാഹം' }, 'ml')).toBe('വിവാഹം');
    expect(t({ en: 'Wedding' }, 'ml')).toBe('Wedding');
    expect(t(null, 'en')).toBeNull();
  });

  it('parses Accept-Language', () => {
    expect(parseLocale('ml-IN,ml;q=0.9,en;q=0.8')).toBe('ml');
    expect(parseLocale('fr-FR')).toBe('en');
    expect(parseLocale(undefined)).toBe('en');
  });
});

describe('toSnake', () => {
  it('snake-cases keys recursively and serializes dates/bigints', () => {
    const d = new Date('2026-12-20T09:30:00Z');
    expect(toSnake({ bookingModel: 'SLOT', createdAt: d, priceMinor: 12000000n, _count: { services: 2 }, name: { en: 'A' } })).toEqual({
      booking_model: 'SLOT',
      created_at: '2026-12-20T09:30:00.000Z',
      price_minor: '12000000',
      counts: { services: 2 },
      name: { en: 'A' },
    });
  });
});
