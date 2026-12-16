import { Injectable } from '@nestjs/common';
import { money } from '../../common/business-defaults.js';
import { AppError } from '../../common/errors/app-error.js';
import { t, type Locale } from '../../common/i18n.js';
import { PrismaService } from '../../infra/prisma/prisma.service.js';
import { PlatformSettingsService } from '../settings/settings.module.js';
import { listableVendor } from '../vendors/vendor-visibility.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Customer-facing service detail (docs/11 §16.3, docs/14 C10). Only PUBLISHED listings of vendors customers may see (vendor-visibility.ts). */
@Injectable()
export class PublicServicesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: PlatformSettingsService,
  ) {}

  async detail(idOrSlug: string, locale: Locale) {
    const s = await this.prisma.service.findFirst({
      where: {
        ...(UUID.test(idOrSlug) ? { id: idOrSlug } : { slug: idOrSlug }),
        deletedAt: null,
        status: 'PUBLISHED',
        vendor: listableVendor(),
      },
      include: {
        vendor: { select: { id: true, businessName: true, slug: true, logoUrl: true, verifiedAt: true, ratingAvg: true, ratingCount: true } },
        category: { select: { id: true, slug: true, name: true, bookingModel: true } },
        city: { select: { name: true } },
        locality: { select: { name: true } },
        media: { where: { status: 'READY' }, orderBy: [{ kind: 'asc' }, { sort: 'asc' }] },
        packages: { where: { deletedAt: null, isActive: true }, orderBy: [{ sort: 'asc' }, { priceMinor: 'asc' }], include: { items: { orderBy: { sort: 'asc' } } } },
        addons: { where: { deletedAt: null, isActive: true } },
        cancellationPolicy: true,
      },
    });
    if (!s) throw AppError.notFound('Service');
    const [loc] = await this.prisma.$queryRaw<Array<{ lat: number | null; lng: number | null }>>`
      SELECT ST_Y(location::geometry) AS lat, ST_X(location::geometry) AS lng FROM services WHERE id = ${s.id}::uuid`;

    return {
      id: s.id,
      slug: s.slug,
      title: t(s.title, locale),
      description: t(s.description, locale),
      category: { id: s.category.id, slug: s.category.slug, name: t(s.category.name, locale), booking_model: s.category.bookingModel },
      vendor: {
        id: s.vendor.id,
        name: s.vendor.businessName,
        slug: s.vendor.slug,
        logo_url: s.vendor.logoUrl,
        verified: !!s.vendor.verifiedAt,
        rating: { avg: Number(s.vendor.ratingAvg), count: s.vendor.ratingCount },
        // phone/email intentionally absent until a booking is confirmed (docs/01 R-14)
      },
      attributes: s.attributes, // labels/units via GET /categories/{id}/schema
      location: { city: t(s.city.name, locale), locality: t(s.locality?.name, locale), lat: loc?.lat ?? null, lng: loc?.lng ?? null },
      service_radius_km: s.serviceRadiusKm,
      guests: { min: s.minGuests, max: s.maxGuests },
      rating: { avg: Number(s.ratingAvg), count: s.ratingCount },
      price_from: money(s.priceFromMinor, s.currency),
      media: s.media.map((m) => ({ id: m.id, kind: m.kind, url: m.url, thumb_url: m.thumbUrl ?? m.url, caption: t(m.caption, locale) })),
      packages: s.packages.map((p) => ({
        id: p.id,
        name: t(p.name, locale),
        description: t(p.description, locale),
        price_model: p.priceModel,
        price: money(p.priceMinor, s.currency),
        min_qty: p.minQty,
        max_qty: p.maxQty,
        included_hours: p.includedHours === null ? null : Number(p.includedHours),
        attributes: p.attributes,
        items: p.items.map((i) => ({ name: t(i.name, locale), course: i.course, is_veg: i.isVeg, quantity: i.quantity })),
      })),
      addons: s.addons.map((a) => ({ id: a.id, name: t(a.name, locale), price_model: a.priceModel, price: money(a.priceMinor, s.currency), max_qty: a.maxQty })),
      booking_terms: {
        online_payment: await this.settings.onlinePaymentsEnabled(),
        instant_book: s.instantBook,
        advance_pct: s.advancePct,
        balance_due_days: s.balanceDueDays,
        min_lead_days: s.minLeadDays,
        max_advance_days: s.maxAdvanceDays,
        allow_offline_balance: s.allowOfflineBalance,
      },
      cancellation_policy: s.cancellationPolicy && { name: s.cancellationPolicy.name, tiers: s.cancellationPolicy.tiers, notes: t(s.cancellationPolicy.notes, locale) },
      is_featured: s.isFeatured && (!s.featuredUntil || s.featuredUntil > new Date()),
    };
  }
}
