import { Injectable } from '@nestjs/common';
import { money } from '../../common/business-defaults.js';
import { AppError } from '../../common/errors/app-error.js';
import { t, type Locale } from '../../common/i18n.js';
import { StorageService } from '../../infra/storage/storage.service.js';
import { PrismaService } from '../../infra/prisma/prisma.service.js';
import { Prisma } from '../../generated/prisma/client.js';
import { AvailabilityService } from '../availability/availability.service.js';
import { listableVendor, LISTABLE_VENDOR_SQL } from '../vendors/vendor-visibility.js';
import { homeCache } from './home-cache.js';
import { buildConditions, decodeCursor, encodeCursor, orderBy, pointSql, POPULARITY, type SearchFilters, type SortKey } from './search-sql.js';

interface CardRow {
  id: string;
  slug: string;
  title: unknown;
  category_id: string;
  category_slug: string;
  attributes: Record<string, unknown>;
  price_from_minor: bigint | null;
  currency: string;
  rating_avg: Prisma.Decimal | number;
  rating_count: number;
  featured: boolean;
  vendor_name: string;
  verified: boolean;
  locality_name: unknown;
  city_name: unknown;
  cover_url: string | null;
  distance_m: number | null;
  total: bigint;
}

export interface SearchQuery extends SearchFilters {
  date?: string;
  slot?: string;
  available_only?: boolean;
  sort?: SortKey;
  cursor?: string;
  limit?: number;
}

const HOME_TTL_MS = 5 * 60_000;

/** Discovery: search, suggestions, comparison, home rails, favourites (docs/03 A2, A7, A8). */
@Injectable()
export class SearchService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly availability: AvailabilityService,
    private readonly storage: StorageService,
  ) {}

  async search(q: SearchQuery, locale: Locale) {
    const limit = Math.min(q.limit ?? 20, 30);
    const offset = decodeCursor(q.cursor);
    const conditions = buildConditions(q);
    const rows = await this.cards(conditions, orderBy(q.sort ?? 'relevance', q), limit, offset, q);
    const total = Number(rows[0]?.total ?? 0);

    let data = await this.toCards(rows, locale, q);
    if (q.date && q.available_only) data = data.filter((d) => d.availability?.status === 'AVAILABLE' || d.availability?.status === 'LIMITED');

    // Price facet over the same filters except the price range itself.
    const facetConditions = buildConditions({ ...q, price_min: undefined, price_max: undefined });
    const [facet] = await this.prisma.$queryRaw<Array<{ min: bigint | null; max: bigint | null }>>`
      SELECT min(s.price_from_minor) AS min, max(s.price_from_minor) AS max
        FROM services s JOIN vendors v ON v.id = s.vendor_id JOIN categories c ON c.id = s.category_id
       WHERE ${Prisma.join(facetConditions, ' AND ')}`;

    const next = offset + limit;
    return {
      data,
      page: { next_cursor: next < total ? encodeCursor(next) : null, has_more: next < total, total },
      facets: { price: { min: facet?.min === null ? null : Number(facet?.min), max: facet?.max === null ? null : Number(facet?.max) } },
    };
  }

  /** Type-ahead (docs/14 C8): categories, listings, localities. */
  async suggest(q: string, locale: Locale, cityId?: string) {
    const like = `%${q.replace(/[\\%_]/g, (m) => `\\${m}`)}%`;
    const [categories, services, localities] = await Promise.all([
      this.prisma.$queryRaw<Array<{ id: string; slug: string; name: unknown }>>`
        SELECT id, slug, name FROM categories
         WHERE is_active AND deleted_at IS NULL AND ((name ->> 'en') ILIKE ${like} OR (name ->> 'ml') ILIKE ${like})
         ORDER BY sort LIMIT 5`,
      this.prisma.$queryRaw<Array<{ id: string; slug: string; title: unknown }>>`
        SELECT s.id, s.slug, s.title FROM services s JOIN vendors v ON v.id = s.vendor_id
         WHERE s.status = 'PUBLISHED' AND s.deleted_at IS NULL AND ${LISTABLE_VENDOR_SQL}
           AND ((s.title ->> 'en') ILIKE ${like} OR (s.title ->> 'ml') ILIKE ${like} OR v.business_name % ${q})
           ${cityId ? Prisma.sql`AND s.city_id = ${cityId}::uuid` : Prisma.empty}
         ORDER BY similarity(COALESCE(s.title ->> 'en', ''), ${q}) DESC, s.rating_avg DESC LIMIT 5`,
      this.prisma.$queryRaw<Array<{ id: string; city_id: string; name: unknown }>>`
        SELECT id, city_id, name FROM localities
         WHERE ((name ->> 'en') ILIKE ${like} OR (name ->> 'ml') ILIKE ${like})
           ${cityId ? Prisma.sql`AND city_id = ${cityId}::uuid` : Prisma.empty}
         LIMIT 5`,
    ]);
    return {
      categories: categories.map((c) => ({ id: c.id, slug: c.slug, name: t(c.name, locale) })),
      services: services.map((s) => ({ id: s.id, slug: s.slug, title: t(s.title, locale) })),
      localities: localities.map((l) => ({ id: l.id, city_id: l.city_id, name: t(l.name, locale) })),
    };
  }

  /** Side-by-side comparison of 2–4 listings in one category (docs/03 A8). */
  async compare(ids: string[], locale: Locale, opts: { date?: string; slot?: string; lat?: number; lng?: number }) {
    const unique = [...new Set(ids)];
    if (unique.length < 2 || unique.length > 4) throw AppError.rule('Compare 2 to 4 listings', [{ field: 'ids', issue: 'count' }]);
    const rows = await this.cards(buildConditions({ service_ids: unique }), Prisma.sql`s.id`, 4, 0, opts);
    if (rows.length !== unique.length) throw AppError.notFound('Service');
    const categoryIds = new Set(rows.map((r) => r.category_id));
    const parents = await this.prisma.category.findMany({ where: { id: { in: [...categoryIds] } }, select: { id: true, parentId: true } });
    const roots = new Set(parents.map((p) => p.parentId ?? p.id));
    if (roots.size > 1) throw AppError.rule('Compare listings from the same category', [{ field: 'ids', issue: 'mixed_categories' }]);

    const details = await this.prisma.service.findMany({
      where: { id: { in: unique } },
      include: {
        packages: { where: { deletedAt: null, isActive: true }, orderBy: { priceMinor: 'asc' } },
        cancellationPolicy: true,
        category: { select: { id: true, parentId: true } },
      },
    });
    // Rows of the comparison table: filterable or card attributes of the category family.
    const familyIds = [...new Set(details.flatMap((d) => [d.category.id, d.category.parentId].filter((x): x is string => !!x)))];
    const attrDefs = await this.prisma.categoryAttribute.findMany({
      where: { categoryId: { in: familyIds }, appliesTo: 'SERVICE', isDeprecated: false, OR: [{ isFilterable: true }, { showOnCard: true }] },
      orderBy: { sort: 'asc' },
    });
    const cards = await this.toCards(rows, locale, opts);
    return {
      attributes: attrDefs.map((a) => ({ key: a.key, label: t(a.label, locale), data_type: a.dataType, unit: a.unit })),
      services: unique.map((id) => {
        const card = cards.find((c) => c.id === id)!;
        const d = details.find((x) => x.id === id)!;
        return {
          ...card,
          attributes: Object.fromEntries(attrDefs.map((a) => [a.key, (d.attributes as Record<string, unknown>)[a.key] ?? null])),
          guests: { min: d.minGuests, max: d.maxGuests },
          packages: d.packages.map((p) => ({ id: p.id, name: t(p.name, locale), price_model: p.priceModel, price: money(p.priceMinor, d.currency) })),
          cancellation: d.cancellationPolicy && { name: d.cancellationPolicy.name, tiers: d.cancellationPolicy.tiers },
          advance_pct: d.advancePct,
          instant_book: d.instantBook,
        };
      }),
    };
  }

  /** Home screen (docs/03 A2) — cached 5 min per city/location bucket/language. */
  async home(locale: Locale, cityId?: string, lat?: number, lng?: number) {
    const key = `${locale}:${cityId ?? '-'}:${lat?.toFixed(2) ?? '-'}:${lng?.toFixed(2) ?? '-'}`;
    const hit = homeCache.get(key);
    if (hit && Date.now() - hit.at < HOME_TTL_MS) return hit.value;

    const now = new Date();
    const city = cityId ? { city_id: cityId } : {};
    const point = lat !== undefined && lng !== undefined ? { lat, lng } : {};
    const rail = async (filters: SearchFilters, order: Prisma.Sql, limit = 10) => this.toCards(await this.cards(buildConditions({ ...city, ...filters }), order, limit, 0, point), locale, {});

    const cityFilter = cityId ? Prisma.sql`AND s.city_id = ${cityId}::uuid` : Prisma.empty;
    const [banners, roots, featured, topRated, nearby, counts, vendorCount] = await Promise.all([
      this.prisma.banner.findMany({
        where: { placement: 'HOME', isActive: true, startsAt: { lte: now }, endsAt: { gt: now }, OR: [{ cityId: null }, ...(cityId ? [{ cityId }] : [])] },
        orderBy: { sort: 'asc' },
        take: 8,
      }),
      this.prisma.category.findMany({ where: { parentId: null, isActive: true, deletedAt: null }, orderBy: { sort: 'asc' } }),
      rail({ featured_only: true }, Prisma.sql`${POPULARITY} DESC, s.id`),
      rail({ rating_min: 4 }, Prisma.sql`s.rating_avg DESC, s.rating_count DESC, s.id`),
      lat !== undefined && lng !== undefined ? rail({ radius_km: 15 }, orderBy('distance', { lat, lng })) : Promise.resolve([]),
      // Live listings per main category (subcategories roll up), for the category tiles' badges.
      this.prisma.$queryRaw<Array<{ root: string; n: bigint }>>`
        SELECT COALESCE(c.parent_id, c.id) AS root, COUNT(*)::bigint AS n
          FROM services s JOIN categories c ON c.id = s.category_id JOIN vendors v ON v.id = s.vendor_id
         WHERE s.status = 'PUBLISHED' AND s.deleted_at IS NULL AND ${LISTABLE_VENDOR_SQL} ${cityFilter}
         GROUP BY 1`,
      // Verified, bookable vendors with a live listing in the city ("247 verified vendors nearby").
      this.prisma.vendor.count({
        where: { ...listableVendor(now), verifiedAt: { not: null }, services: { some: { status: 'PUBLISHED', deletedAt: null, ...(cityId && { cityId }) } } },
      }),
    ]);
    // One "popular in <category>" rail per leading main category — driven by admin sort order, not hardcoded.
    const categoryRails = await Promise.all(
      roots.slice(0, 4).map(async (c) => ({ key: `popular:${c.slug}`, title: t(c.name, locale), category_id: c.id, items: await rail({ category_id: c.id }, Prisma.sql`${POPULARITY} DESC, s.id`) })),
    );
    const value = {
      banners: banners.map((b) => ({ id: b.id, image_url: this.storage.currentUrl(t(b.imageUrl, locale)), title: (b.imageUrl as Record<string, string> | null)?.title ?? null, deep_link: b.deepLink })),
      categories: roots.map((c) => ({ id: c.id, slug: c.slug, name: t(c.name, locale), icon_url: c.iconUrl, booking_model: c.bookingModel, listing_count: Number(counts.find((x) => x.root === c.id)?.n ?? 0) })),
      stats: { verified_vendors: vendorCount },
      sections: [
        { key: 'featured', items: featured },
        ...categoryRails,
        { key: 'top_rated', items: topRated },
        ...(nearby.length ? [{ key: 'nearby', items: nearby }] : []),
      ].filter((s) => s.items.length > 0),
    };
    homeCache.set(key, { at: Date.now(), value });
    if (homeCache.size > 500) homeCache.delete(homeCache.keys().next().value!);
    return value;
  }

  // ── Favourites (docs/03 A13) ──
  async favourites(userId: string, locale: Locale) {
    const favs = await this.prisma.favourite.findMany({ where: { userId }, orderBy: { createdAt: 'desc' }, select: { serviceId: true } });
    if (!favs.length) return [];
    const rows = await this.cards(buildConditions({ service_ids: favs.map((f) => f.serviceId) }), Prisma.sql`s.id`, 200, 0, {});
    const cards = await this.toCards(rows, locale, {});
    return favs.map((f) => cards.find((c) => c.id === f.serviceId)).filter((c): c is NonNullable<typeof c> => !!c); // unlisted ones drop out
  }

  async addFavourite(userId: string, serviceId: string) {
    const exists = await this.prisma.service.count({ where: { id: serviceId, status: 'PUBLISHED', deletedAt: null, vendor: listableVendor() } });
    if (!exists) throw AppError.notFound('Service');
    await this.prisma.favourite.upsert({ where: { userId_serviceId: { userId, serviceId } }, create: { userId, serviceId }, update: {} });
  }

  async removeFavourite(userId: string, serviceId: string) {
    await this.prisma.favourite.deleteMany({ where: { userId, serviceId } });
  }

  // ── internals ──
  private cards(conditions: Prisma.Sql[], order: Prisma.Sql, limit: number, offset: number, geo: { lat?: number; lng?: number }) {
    const distance = geo.lat !== undefined && geo.lng !== undefined ? Prisma.sql`ST_Distance(s.location, ${pointSql(geo.lat, geo.lng)})` : Prisma.sql`NULL::float8`;
    return this.prisma.$queryRaw<CardRow[]>`
      SELECT s.id, s.slug, s.title, s.category_id, c.slug AS category_slug, s.attributes, s.price_from_minor, s.currency,
             s.rating_avg, s.rating_count, (s.is_featured AND (s.featured_until IS NULL OR s.featured_until > now())) AS featured,
             v.business_name AS vendor_name, (v.verified_at IS NOT NULL) AS verified, l.name AS locality_name, ci.name AS city_name,
             (SELECT COALESCE(m.thumb_url, m.url) FROM service_media m
               WHERE m.service_id = s.id AND m.kind = 'IMAGE' AND m.status = 'READY' ORDER BY m.sort LIMIT 1) AS cover_url,
             ${distance} AS distance_m,
             count(*) OVER () AS total
        FROM services s
        JOIN vendors v ON v.id = s.vendor_id
        JOIN categories c ON c.id = s.category_id
        JOIN cities ci ON ci.id = s.city_id
        LEFT JOIN localities l ON l.id = s.locality_id
       WHERE ${Prisma.join(conditions, ' AND ')}
       ORDER BY ${order}
       LIMIT ${limit} OFFSET ${offset}`;
  }

  /** Card view (docs/11 §16.3 example) + chips from `show_on_card` attributes + optional availability badge. */
  private async toCards(rows: CardRow[], locale: Locale, opts: { date?: string; slot?: string }) {
    const catIds = [...new Set(rows.map((r) => r.category_id))];
    const cats = catIds.length ? await this.prisma.category.findMany({ where: { id: { in: catIds } }, select: { id: true, parentId: true } }) : [];
    const family = [...new Set(cats.flatMap((c) => [c.id, c.parentId].filter((x): x is string => !!x)))];
    const chipDefs = family.length
      ? await this.prisma.categoryAttribute.findMany({ where: { categoryId: { in: family }, showOnCard: true, isDeprecated: false, appliesTo: 'SERVICE' }, orderBy: { sort: 'asc' } })
      : [];
    const availability = opts.date
      ? await Promise.all(rows.map((r) => this.availability.dayStatus(r.id, opts.date!, opts.slot)))
      : [];

    return rows.map((r, i) => {
      const cat = cats.find((c) => c.id === r.category_id);
      const defs = chipDefs.filter((d) => d.categoryId === r.category_id || d.categoryId === cat?.parentId);
      const chips = defs
        .map((d) => chip(t(d.label, locale) ?? d.key, r.attributes?.[d.key], d.unit, d.options, locale))
        .filter((x): x is string => !!x)
        .slice(0, 4);
      return {
        id: r.id,
        slug: r.slug,
        title: t(r.title, locale),
        category: r.category_slug,
        vendor: { name: r.vendor_name, verified: r.verified },
        cover_url: r.cover_url,
        locality: t(r.locality_name, locale),
        city: t(r.city_name, locale),
        distance_km: r.distance_m === null ? null : Math.round(r.distance_m / 100) / 10,
        rating: { avg: Number(r.rating_avg), count: r.rating_count },
        price_from: money(r.price_from_minor, r.currency),
        chips,
        is_featured: r.featured,
        ...(opts.date && { availability: { date: opts.date, ...(opts.slot && { slot: opts.slot }), status: availability[i] } }),
      };
    });
  }
}

/** "Seats 800", "AC", "Parking 100–150" — compact, localized chip text. */
export function chip(label: string, value: unknown, unit: string | null, options: unknown, locale: Locale): string | null {
  if (value === undefined || value === null || value === false) return null;
  if (value === true) return label;
  const opt = (v: unknown) => (Array.isArray(options) ? t((options as Array<{ value: string; label: unknown }>).find((o) => o.value === v)?.label, locale) ?? String(v) : String(v));
  if (Array.isArray(value)) return value.length ? `${label}: ${value.slice(0, 2).map(opt).join(', ')}${value.length > 2 ? '…' : ''}` : null;
  if (typeof value === 'object') {
    const r = value as { min?: number; max?: number };
    return `${label} ${r.min ?? ''}–${r.max ?? ''}${unit ? ` ${unit}` : ''}`;
  }
  return `${label} ${opt(value)}${unit ? ` ${unit}` : ''}`;
}
