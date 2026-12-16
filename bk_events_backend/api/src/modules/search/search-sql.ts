import { AppError, type ErrorDetail } from '../../common/errors/app-error.js';
import { Prisma } from '../../generated/prisma/client.js';
import { LISTABLE_VENDOR_SQL } from '../vendors/vendor-visibility.js';

/**
 * Builds parameterised SQL fragments for service search (docs/02 FR-SRCH-02/03, docs/11 §16.3).
 * Everything user-supplied is a bind parameter; only whitelisted constants are spliced (sort expressions).
 */
export interface SearchFilters {
  q?: string;
  category_id?: string;
  city_id?: string;
  lat?: number;
  lng?: number;
  radius_km?: number;
  guests?: number;
  price_min?: number;
  price_max?: number;
  rating_min?: number;
  verified?: boolean;
  featured_only?: boolean;
  service_ids?: string[];
  attrs?: Record<string, unknown>;
}

export type SortKey = 'relevance' | 'distance' | 'price_asc' | 'price_desc' | 'rating' | 'popularity';

const KEY = /^[a-z][a-z0-9_]{1,49}$/;
const OPS = ['gte', 'lte', 'gt', 'lt', 'eq', 'in', 'has'] as const;
type Op = (typeof OPS)[number];
const MAX_ATTR_FILTERS = 10;

/** `attrs[seating_capacity][gte]=300&attrs[ac]=true&attrs[cuisines][has]=kerala` → typed predicates. */
export function parseAttrFilters(attrs: Record<string, unknown> | undefined): Array<{ key: string; op: Op; value: string }> {
  if (!attrs) return [];
  const out: Array<{ key: string; op: Op; value: string }> = [];
  const issues: ErrorDetail[] = [];
  for (const [key, raw] of Object.entries(attrs)) {
    if (!KEY.test(key)) {
      issues.push({ field: `attrs.${key.slice(0, 50)}`, issue: 'invalid key' });
      continue;
    }
    const entries: Array<[string, unknown]> = raw !== null && typeof raw === 'object' && !Array.isArray(raw) ? Object.entries(raw) : [['eq', raw]];
    for (const [op, value] of entries) {
      if (!(OPS as readonly string[]).includes(op)) issues.push({ field: `attrs.${key}`, issue: `unknown operator ${op.slice(0, 10)}` });
      else if (typeof value !== 'string' || value.length > 100) issues.push({ field: `attrs.${key}.${op}`, issue: 'value must be a short string' });
      else if (['gte', 'lte', 'gt', 'lt'].includes(op) && !Number.isFinite(Number(value))) issues.push({ field: `attrs.${key}.${op}`, issue: 'must be a number' });
      else out.push({ key, op: op as Op, value });
    }
  }
  if (out.length > MAX_ATTR_FILTERS) issues.push({ field: 'attrs', issue: `at most ${MAX_ATTR_FILTERS} filters` });
  if (issues.length) throw AppError.rule('Invalid attribute filter', issues);
  return out;
}

function attrPredicate(f: { key: string; op: Op; value: string }): Prisma.Sql {
  const jsonVal = Prisma.sql`s.attributes -> ${f.key}`;
  const textVal = Prisma.sql`s.attributes ->> ${f.key}`;
  // Numeric comparisons only when the stored value is a JSON number (no cast errors on bad data).
  const num = Prisma.sql`(CASE WHEN jsonb_typeof(${jsonVal}) = 'number' THEN (${textVal})::numeric END)`;
  // RANGE attributes ({min,max}) compare against their max for gte/gt and min for lte/lt.
  const rangeMax = Prisma.sql`(CASE WHEN jsonb_typeof(${jsonVal} -> 'max') = 'number' THEN (${jsonVal} ->> 'max')::numeric END)`;
  const rangeMin = Prisma.sql`(CASE WHEN jsonb_typeof(${jsonVal} -> 'min') = 'number' THEN (${jsonVal} ->> 'min')::numeric END)`;
  const n = Number(f.value);
  switch (f.op) {
    case 'gte':
      return Prisma.sql`COALESCE(${num}, ${rangeMax}) >= ${n}`;
    case 'gt':
      return Prisma.sql`COALESCE(${num}, ${rangeMax}) > ${n}`;
    case 'lte':
      return Prisma.sql`COALESCE(${num}, ${rangeMin}) <= ${n}`;
    case 'lt':
      return Prisma.sql`COALESCE(${num}, ${rangeMin}) < ${n}`;
    case 'has': // MULTISELECT array contains
      return Prisma.sql`(jsonb_typeof(${jsonVal}) = 'array' AND ${jsonVal} ? ${f.value})`;
    case 'in':
      return Prisma.sql`${textVal} = ANY(${f.value.split(',').map((x) => x.trim())}::text[])`;
    case 'eq':
      if (f.value === 'true' || f.value === 'false') return Prisma.sql`${jsonVal} = to_jsonb(${f.value === 'true'})`;
      return Prisma.sql`${textVal} = ${f.value}`;
  }
}

export function pointSql(lat: number, lng: number): Prisma.Sql {
  return Prisma.sql`ST_SetSRID(ST_MakePoint(${lng}, ${lat}), 4326)::geography`;
}

/** WHERE conditions for listable services matching the filters. */
export function buildConditions(f: SearchFilters): Prisma.Sql[] {
  const c: Prisma.Sql[] = [
    Prisma.sql`s.status = 'PUBLISHED'`,
    Prisma.sql`s.deleted_at IS NULL`,
    LISTABLE_VENDOR_SQL,
    Prisma.sql`c.is_active AND c.deleted_at IS NULL`,
  ];
  if (f.service_ids?.length) c.push(Prisma.sql`s.id = ANY(${f.service_ids}::uuid[])`);
  if (f.category_id) c.push(Prisma.sql`(s.category_id = ${f.category_id}::uuid OR c.parent_id = ${f.category_id}::uuid)`);
  if (f.city_id) c.push(Prisma.sql`s.city_id = ${f.city_id}::uuid`);
  if (f.lat !== undefined && f.lng !== undefined && f.radius_km) {
    const p = pointSql(f.lat, f.lng);
    // Inside the search radius, or the vendor travels to the customer (caterers, photographers).
    c.push(Prisma.sql`(ST_DWithin(s.location, ${p}, ${f.radius_km * 1000}) OR (s.service_radius_km IS NOT NULL AND ST_DWithin(s.location, ${p}, s.service_radius_km * 1000)))`);
  }
  if (f.q) {
    const like = `%${f.q.replace(/[\\%_]/g, (m) => `\\${m}`)}%`;
    c.push(Prisma.sql`(
      s.search_vector @@ websearch_to_tsquery('simple', ${f.q})
      OR (s.title ->> 'en') ILIKE ${like} OR (s.title ->> 'ml') ILIKE ${like}
      OR v.business_name % ${f.q} OR v.business_name ILIKE ${like}
      OR (c.name ->> 'en') ILIKE ${like} OR (c.name ->> 'ml') ILIKE ${like})`);
  }
  if (f.guests) {
    c.push(Prisma.sql`(s.min_guests IS NULL OR s.min_guests <= ${f.guests})`);
    c.push(Prisma.sql`(s.max_guests IS NULL OR s.max_guests >= ${f.guests})`);
    // Venues: at least one linked hall seats the party (combined halls are checked precisely at booking time).
    c.push(Prisma.sql`(NOT EXISTS (SELECT 1 FROM service_resources sr JOIN resources r ON r.id = sr.resource_id WHERE sr.service_id = s.id AND r.resource_type = 'HALL')
      OR EXISTS (SELECT 1 FROM service_resources sr JOIN resources r ON r.id = sr.resource_id WHERE sr.service_id = s.id AND r.resource_type = 'HALL' AND COALESCE(r.seating_capacity, 0) >= ${f.guests}))`);
  }
  if (f.price_min !== undefined) c.push(Prisma.sql`s.price_from_minor >= ${f.price_min}`);
  if (f.price_max !== undefined) c.push(Prisma.sql`s.price_from_minor <= ${f.price_max}`);
  if (f.rating_min !== undefined) c.push(Prisma.sql`s.rating_avg >= ${f.rating_min}`);
  if (f.verified) c.push(Prisma.sql`v.verified_at IS NOT NULL`);
  if (f.featured_only) c.push(Prisma.sql`s.is_featured AND (s.featured_until IS NULL OR s.featured_until > now())`);
  for (const a of parseAttrFilters(f.attrs)) c.push(attrPredicate(a));
  return c;
}

/** Popularity: rating confidence + recent confirmed bookings (90 days). */
export const POPULARITY = Prisma.sql`(s.rating_avg * ln(s.rating_count + 2) + 0.5 * (
  SELECT count(*) FROM bookings b WHERE b.service_id = s.id AND b.status IN ('CONFIRMED','IN_PROGRESS','COMPLETED') AND b.created_at > now() - interval '90 days'))`;

const FEATURED = Prisma.sql`(s.is_featured AND (s.featured_until IS NULL OR s.featured_until > now()))`;

export function orderBy(sort: SortKey, f: SearchFilters): Prisma.Sql {
  const hasPoint = f.lat !== undefined && f.lng !== undefined;
  const distance = hasPoint ? Prisma.sql`ST_Distance(s.location, ${pointSql(f.lat!, f.lng!)})` : null;
  switch (sort) {
    case 'distance':
      if (!distance) throw AppError.rule('Distance sort needs lat and lng', [{ field: 'sort', issue: 'needs_location' }]);
      return Prisma.sql`${distance} ASC NULLS LAST, s.id`;
    case 'price_asc':
      return Prisma.sql`s.price_from_minor ASC NULLS LAST, s.id`;
    case 'price_desc':
      return Prisma.sql`s.price_from_minor DESC NULLS LAST, s.id`;
    case 'rating':
      return Prisma.sql`s.rating_avg DESC, s.rating_count DESC, s.id`;
    case 'popularity':
      return Prisma.sql`${POPULARITY} DESC, s.id`;
    case 'relevance':
      if (f.q) {
        return Prisma.sql`${FEATURED} DESC, (ts_rank(s.search_vector, websearch_to_tsquery('simple', ${f.q})) + similarity(v.business_name, ${f.q}) + similarity(COALESCE(s.title ->> 'en', ''), ${f.q})) DESC, ${POPULARITY} DESC, s.id`;
      }
      return Prisma.sql`${FEATURED} DESC, ${POPULARITY} DESC, s.id`;
  }
}

/** Opaque offset cursor (sorts vary, so keyset paging isn't practical here). */
export function encodeCursor(offset: number): string {
  return Buffer.from(JSON.stringify({ o: offset })).toString('base64url');
}

export function decodeCursor(cursor?: string): number {
  if (!cursor) return 0;
  try {
    const o = (JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')) as { o?: unknown }).o;
    if (typeof o === 'number' && Number.isInteger(o) && o >= 0 && o <= 10_000) return o;
  } catch {
    /* fall through */
  }
  throw AppError.rule('Invalid cursor', [{ field: 'cursor', issue: 'invalid' }]);
}
