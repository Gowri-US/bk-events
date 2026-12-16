import { Prisma } from '../../generated/prisma/client.js';
import { buildConditions, decodeCursor, encodeCursor, orderBy, parseAttrFilters } from './search-sql.js';
import { chip, SearchService } from './search.service.js';

const sqlText = (parts: Prisma.Sql[]) => Prisma.join(parts, ' AND ');

describe('attribute filters', () => {
  it('parses operators from query-string shape', () => {
    expect(parseAttrFilters({ seating_capacity: { gte: '300' }, ac: 'true', cuisines: { has: 'kerala' }, hall_type: { in: 'indoor,open_air' } })).toEqual([
      { key: 'seating_capacity', op: 'gte', value: '300' },
      { key: 'ac', op: 'eq', value: 'true' },
      { key: 'cuisines', op: 'has', value: 'kerala' },
      { key: 'hall_type', op: 'in', value: 'indoor,open_air' },
    ]);
  });

  it('rejects bad keys, operators and non-numeric comparisons', () => {
    expect(() => parseAttrFilters({ "ac'; DROP TABLE services;--": 'true' })).toThrow(expect.objectContaining({ code: 'BUSINESS_RULE' }));
    expect(() => parseAttrFilters({ ac: { like: '%' } })).toThrow();
    expect(() => parseAttrFilters({ seating_capacity: { gte: 'lots' } })).toThrow();
    expect(() => parseAttrFilters(Object.fromEntries(Array.from({ length: 11 }, (_, i) => [`k${i}x`, 'a'])))).toThrow();
  });
});

describe('search SQL', () => {
  it('binds every user value as a parameter (never spliced into SQL text)', () => {
    const evil = "x' OR 1=1 --";
    const sql = sqlText(
      buildConditions({ q: evil, category_id: '11111111-1111-1111-1111-111111111111', guests: 300, price_max: 15_000_000, attrs: { hall_type: evil.replace(/\s/g, '') } }),
    );
    expect(sql.sql).not.toContain(evil);
    expect(sql.sql).not.toContain('OR 1=1');
    expect(sql.values).toEqual(expect.arrayContaining([evil, 300, 15_000_000]));
  });

  it('always restricts to published listings of active vendors', () => {
    const sql = sqlText(buildConditions({})).sql;
    expect(sql).toContain("s.status = 'PUBLISHED'");
    expect(sql).toContain("v.status = 'ACTIVE'");
    // Only vendors on commission or with a paid, unexpired subscription.
    expect(sql).toContain("v.billing_mode = 'COMMISSION'");
    expect(sql).toContain('vs.ends_at > now()');
  });

  it('escapes LIKE wildcards in free text', () => {
    const sql = sqlText(buildConditions({ q: '100%_off' }));
    expect(sql.values).toContain('%100\\%\\_off%');
  });

  it('geo radius includes vendors that travel to the customer', () => {
    const sql = sqlText(buildConditions({ lat: 8.52, lng: 76.94, radius_km: 10 })).sql;
    expect(sql).toContain('ST_DWithin(s.location');
    expect(sql).toContain('s.service_radius_km * 1000');
  });

  it('distance sort needs a location', () => {
    expect(() => orderBy('distance', {})).toThrow(expect.objectContaining({ code: 'BUSINESS_RULE' }));
    expect(orderBy('distance', { lat: 8.5, lng: 76.9 }).sql).toContain('ST_Distance');
    expect(orderBy('relevance', { q: 'lotus' }).sql).toContain('ts_rank');
  });

  it('opaque cursors round-trip and reject tampering', () => {
    expect(decodeCursor(encodeCursor(40))).toBe(40);
    expect(decodeCursor(undefined)).toBe(0);
    expect(() => decodeCursor('not-a-cursor')).toThrow();
    expect(() => decodeCursor(Buffer.from('{"o":-5}').toString('base64url'))).toThrow();
  });
});

describe('card chips', () => {
  it('formats attribute values compactly', () => {
    expect(chip('AC', true, null, null, 'en')).toBe('AC');
    expect(chip('AC', false, null, null, 'en')).toBeNull();
    expect(chip('Seats', 800, null, null, 'en')).toBe('Seats 800');
    expect(chip('Parking', { min: 100, max: 150 }, 'cars', null, 'en')).toBe('Parking 100–150 cars');
    expect(chip('Cuisine', ['kerala', 'arabic', 'chinese'], null, [{ value: 'kerala', label: { en: 'Kerala', ml: 'കേരള' } }], 'ml')).toBe('Cuisine: കേരള, arabic…');
  });
});

describe('SearchService.search', () => {
  const row = (id: string, total = 3) => ({
    id, slug: id, title: { en: `Hall ${id}`, ml: `ഹാൾ ${id}` }, category_id: 'cat', category_slug: 'auditoriums', attributes: { seating_capacity: 800, ac: true },
    price_from_minor: 6_000_000n, currency: 'INR', rating_avg: 4.6, rating_count: 128, featured: false, vendor_name: 'Lotus Events', verified: true,
    locality_name: { en: 'Kazhakkoottam' }, city_name: { en: 'Thiruvananthapuram' }, cover_url: null, distance_m: 6400, total: BigInt(total),
  });

  function setup(statuses: string[] = []) {
    const prisma: any = {
      $queryRaw: vi.fn(async (strings: TemplateStringsArray) => (strings.join('').includes('min(s.price_from_minor)') ? [{ min: 2_500_000n, max: 30_000_000n }] : [row('a'), row('b')])),
      category: { findMany: vi.fn(async () => [{ id: 'cat', parentId: null }]) },
      categoryAttribute: {
        findMany: vi.fn(async () => [
          { categoryId: 'cat', key: 'seating_capacity', label: { en: 'Seats' }, unit: null, options: null },
          { categoryId: 'cat', key: 'ac', label: { en: 'AC' }, unit: null, options: null },
        ]),
      },
    };
    const availability: any = { dayStatus: vi.fn(async () => statuses.shift() ?? 'AVAILABLE') };
    return { svc: new SearchService(prisma, availability, { currentUrl: (u: string) => u } as never), availability };
  }

  it('returns localized cards with chips, distance, price facet and a next cursor', async () => {
    const out = await setup().svc.search({ limit: 2 }, 'ml');
    expect(out.data[0]).toMatchObject({ title: 'ഹാൾ a', distance_km: 6.4, chips: ['Seats 800', 'AC'], price_from: { amount_minor: 6_000_000, formatted: '₹60,000' } });
    expect(out.page).toMatchObject({ has_more: true, total: 3 });
    expect(decodeCursor(out.page.next_cursor!)).toBe(2);
    expect(out.facets.price).toEqual({ min: 2_500_000, max: 30_000_000 });
  });

  it('adds availability badges for a date and can keep only bookable ones', async () => {
    const { svc, availability } = setup(['UNAVAILABLE', 'LIMITED']);
    const out = await svc.search({ date: '2026-12-20', slot: '15:00-23:00', available_only: true }, 'en');
    expect(availability.dayStatus).toHaveBeenCalledWith('a', '2026-12-20', '15:00-23:00');
    expect(out.data.map((d) => [d.id, d.availability?.status])).toEqual([['b', 'LIMITED']]);
  });
});
