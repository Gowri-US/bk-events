import { Injectable } from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import { BUSINESS_DEFAULTS, money } from '../../common/business-defaults.js';
import { AppError, type ErrorDetail } from '../../common/errors/app-error.js';
import { isForeignKeyViolation } from '../../common/errors/prisma-errors.js';
import { AuditService } from '../../infra/audit/audit.service.js';
import { PrismaService } from '../../infra/prisma/prisma.service.js';
import { Prisma } from '../../generated/prisma/client.js';
import type { MediaKind } from '../../generated/prisma/enums.js';
import type { AuthUser } from '../auth/auth.types.js';
import { CategorySchemaService } from '../categories/category-schema.service.js';
import { MediaService } from '../media/media.service.js';
import type { VendorContext } from '../vendors/vendor-access.js';
import { slugify } from '../vendors/kyc.js';
import { LOCKED_FOR_VENDOR, nextServiceStatus } from './service-rules.js';

export interface ServiceInput {
  category_id: string;
  title: Record<string, string>;
  description?: Record<string, string> | null;
  attributes?: Record<string, unknown>;
  city_id: string;
  locality_id?: string | null;
  address?: Record<string, unknown> | null;
  lat?: number;
  lng?: number;
  service_radius_km?: number | null;
  min_guests?: number | null;
  max_guests?: number | null;
  advance_pct?: number;
  balance_due_days?: number;
  min_lead_days?: number;
  max_advance_days?: number;
  instant_book?: boolean;
  allow_offline_balance?: boolean;
  cancellation_policy_id?: string | null;
}

/** Fields whose change on a live listing goes to post-moderation (docs/05 C5: price edits don't). */
const CONTENT_FIELDS = ['title', 'description', 'attributes'] as const;

type ServiceFields = Omit<Prisma.ServiceUncheckedCreateInput, 'vendorId' | 'categoryId' | 'slug'>;

/** Vendor-side listing management (docs/04 B3). Every query is scoped by ctx.vendorId. */
@Injectable()
export class VendorServicesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly schemas: CategorySchemaService,
    private readonly media: MediaService,
    private readonly audit: AuditService,
  ) {}

  async list(ctx: VendorContext) {
    const rows = await this.prisma.service.findMany({
      where: { vendorId: ctx.vendorId, deletedAt: null },
      orderBy: { updatedAt: 'desc' },
      include: {
        category: { select: { slug: true, bookingModel: true } },
        media: { where: { kind: 'IMAGE', status: 'READY' }, orderBy: { sort: 'asc' }, take: 1 },
        _count: { select: { packages: { where: { deletedAt: null, isActive: true } }, bookings: true } },
      },
    });
    return rows.map((s) => ({
      id: s.id,
      title: s.title,
      status: s.status,
      category: s.category.slug,
      booking_model: s.category.bookingModel,
      cover_url: s.media[0]?.thumbUrl ?? s.media[0]?.url ?? null,
      price_from: money(s.priceFromMinor, s.currency),
      packages: s._count.packages,
      bookings: s._count.bookings,
      rejection_reason: s.rejectionReason,
      updated_at: s.updatedAt,
    }));
  }

  async get(ctx: VendorContext, id: string) {
    return this.load({ id, vendorId: ctx.vendorId });
  }

  /** Full editable view of a listing. Callers scope `where` (vendor: own listings; admin: any). */
  async load(where: { id: string; vendorId?: string }) {
    const id = where.id;
    const s = await this.prisma.service.findFirst({
      where: { ...where, deletedAt: null },
      include: {
        category: { select: { id: true, slug: true, bookingModel: true, allowedPriceModels: true } },
        media: { orderBy: { sort: 'asc' } },
        packages: { where: { deletedAt: null }, orderBy: { sort: 'asc' }, include: { items: { orderBy: { sort: 'asc' } } } },
        addons: { where: { deletedAt: null } },
        cancellationPolicy: true,
      },
    });
    if (!s) throw AppError.notFound('Service');
    const [loc] = await this.prisma.$queryRaw<Array<{ lat: number | null; lng: number | null }>>`
      SELECT ST_Y(location::geometry) AS lat, ST_X(location::geometry) AS lng FROM services WHERE id = ${id}::uuid`;
    return {
      id: s.id,
      slug: s.slug,
      status: s.status,
      rejection_reason: s.rejectionReason,
      category: { id: s.category.id, slug: s.category.slug, booking_model: s.category.bookingModel, allowed_price_models: s.category.allowedPriceModels },
      title: s.title,
      description: s.description,
      attributes: s.attributes,
      city_id: s.cityId,
      locality_id: s.localityId,
      address: s.address,
      lat: loc?.lat ?? null,
      lng: loc?.lng ?? null,
      service_radius_km: s.serviceRadiusKm,
      min_guests: s.minGuests,
      max_guests: s.maxGuests,
      advance_pct: s.advancePct,
      balance_due_days: s.balanceDueDays,
      min_lead_days: s.minLeadDays,
      max_advance_days: s.maxAdvanceDays,
      instant_book: s.instantBook,
      allow_offline_balance: s.allowOfflineBalance,
      price_from: money(s.priceFromMinor, s.currency),
      cancellation_policy: s.cancellationPolicy && { id: s.cancellationPolicy.id, name: s.cancellationPolicy.name, tiers: s.cancellationPolicy.tiers },
      media: s.media.map((m) => ({ id: m.id, kind: m.kind, url: m.url, thumb_url: m.thumbUrl, caption: m.caption, sort: m.sort, status: m.status })),
      packages: s.packages.map(packageView),
      addons: s.addons.map((a) => ({ id: a.id, name: a.name, price_model: a.priceModel, price: money(a.priceMinor, s.currency), max_qty: a.maxQty, is_active: a.isActive })),
      published_at: s.publishedAt,
    };
  }

  async create(user: AuthUser, ctx: VendorContext, input: ServiceInput) {
    const category = await this.prisma.vendorCategory.findFirst({
      where: { vendorId: ctx.vendorId, categoryId: input.category_id, status: { not: 'REJECTED' }, category: { isActive: true, deletedAt: null } },
      include: { category: { select: { instantBookAllowed: true } } },
    });
    if (!category) throw AppError.rule('Your business is not registered for this category', [{ field: 'category_id', issue: 'not_registered' }]);
    if (input.instant_book && !category.category.instantBookAllowed) {
      throw AppError.rule('Instant booking is not available in this category', [{ field: 'instant_book', issue: 'not_allowed' }]);
    }
    await this.schemas.validate(input.category_id, 'SERVICE', input.attributes ?? {}, { draft: true });
    await this.assertPolicy(ctx, input.cancellation_policy_id);
    this.assertGuests(input.min_guests, input.max_guests);

    const id = await this.write(async (tx) => {
      const s = await tx.service.create({
        data: {
          vendorId: ctx.vendorId,
          categoryId: input.category_id,
          slug: `${slugify(input.title.en)}-${randomBytes(3).toString('hex')}`,
          ...this.data(input),
        },
      });
      await this.setLocation(tx, s.id, input);
      await this.audit.record(user, 'service.create', 'service', s.id, { after: input }, tx);
      return s.id;
    });
    await this.refreshSearch(id);
    return this.get(ctx, id);
  }

  async update(user: AuthUser, ctx: VendorContext, id: string, input: Partial<Omit<ServiceInput, 'category_id'>>) {
    const s = await this.editable(ctx, id);
    if (input.attributes !== undefined) await this.schemas.validate(s.categoryId, 'SERVICE', input.attributes, { draft: s.status === 'DRAFT' || s.status === 'REJECTED' });
    if (input.instant_book) {
      const cat = await this.prisma.category.findUniqueOrThrow({ where: { id: s.categoryId }, select: { instantBookAllowed: true } });
      if (!cat.instantBookAllowed) throw AppError.rule('Instant booking is not available in this category', [{ field: 'instant_book', issue: 'not_allowed' }]);
    }
    await this.assertPolicy(ctx, input.cancellation_policy_id);
    this.assertGuests(input.min_guests === undefined ? s.minGuests : input.min_guests, input.max_guests === undefined ? s.maxGuests : input.max_guests);

    const contentChanged = s.status === 'PUBLISHED' && CONTENT_FIELDS.some((f) => input[f] !== undefined);
    await this.write(async (tx) => {
      await tx.service.update({ where: { id }, data: this.data(input) });
      await this.setLocation(tx, id, input);
      if (contentChanged) {
        // Live listings stay visible; moderators review the change after the fact (docs/05 C5).
        await tx.outboxEvent.create({ data: { aggregate: 'service', aggregateId: id, eventType: 'service.content_changed', payload: { fields: CONTENT_FIELDS.filter((f) => input[f] !== undefined) } } });
      }
      await this.audit.record(user, 'service.update', 'service', id, { after: input }, tx);
    });
    await this.refreshSearch(id);
    return this.get(ctx, id);
  }

  /** Soft delete; listings with bookings can only be deactivated (history must stay intact). */
  async remove(user: AuthUser, ctx: VendorContext, id: string) {
    const s = await this.owned(ctx, id);
    const bookings = await this.prisma.booking.count({ where: { serviceId: id } });
    if (bookings > 0) throw AppError.conflict('IN_USE', 'This listing has bookings. Deactivate it instead.');
    await this.prisma.service.update({ where: { id }, data: { deletedAt: new Date(), status: 'INACTIVE' } });
    await this.audit.record(user, 'service.delete', 'service', id, { before: { status: s.status } });
  }

  // ── Lifecycle ──
  async submit(user: AuthUser, ctx: VendorContext, id: string) {
    const s = await this.owned(ctx, id);
    const to = nextServiceStatus(s.status, 'SUBMIT');
    const issues = await this.submitIssues(ctx, id);
    if (issues.length) throw AppError.rule('Complete the listing before submitting', issues);
    await this.transition(user, id, s.status, to, 'service.submit', { rejectionReason: null });
    return { status: to };
  }

  async withdraw(user: AuthUser, ctx: VendorContext, id: string) {
    const s = await this.owned(ctx, id);
    const to = nextServiceStatus(s.status, 'WITHDRAW');
    await this.transition(user, id, s.status, to, 'service.withdraw');
    return { status: to };
  }

  async setActive(user: AuthUser, ctx: VendorContext, id: string, active: boolean) {
    const s = await this.owned(ctx, id);
    const to = nextServiceStatus(s.status, active ? 'ACTIVATE' : 'DEACTIVATE');
    if (active && !s.publishedAt) throw AppError.rule('This listing has not been approved yet. Submit it for review.');
    await this.transition(user, id, s.status, to, active ? 'service.activate' : 'service.deactivate');
    return { status: to };
  }

  // ── Media ──
  async addMedia(user: AuthUser, ctx: VendorContext, id: string, input: { kind: MediaKind; media_id?: string; url?: string; caption?: Record<string, string>; sort?: number }) {
    await this.editable(ctx, id);
    const counts = await this.prisma.serviceMedia.groupBy({ by: ['kind'], where: { serviceId: id }, _count: true });
    const count = (k: MediaKind) => counts.find((c) => c.kind === k)?._count ?? 0;
    if (input.kind === 'IMAGE' && count('IMAGE') >= BUSINESS_DEFAULTS.maxServiceImages) throw AppError.rule(`At most ${BUSINESS_DEFAULTS.maxServiceImages} images`);
    if (input.kind === 'VIDEO' && count('VIDEO') >= BUSINESS_DEFAULTS.maxServiceVideos) throw AppError.rule(`At most ${BUSINESS_DEFAULTS.maxServiceVideos} videos`);

    let data: Prisma.ServiceMediaUncheckedCreateInput;
    if (input.kind === 'TOUR_360') {
      if (!input.url) throw AppError.rule('url is required for 360° tours', [{ field: 'url', issue: 'required' }]);
      data = { serviceId: id, kind: 'TOUR_360', url: input.url, status: 'READY' };
    } else {
      if (!input.media_id) throw AppError.rule('media_id is required', [{ field: 'media_id', issue: 'required' }]);
      const m = await this.media.requireReady(input.media_id, user.userId, input.kind === 'IMAGE' ? 'SERVICE_IMAGE' : 'SERVICE_VIDEO');
      // Variants/thumbnails come from the media worker (TODO); until then the original serves as thumb.
      data = { serviceId: id, kind: input.kind, storageKey: m.storageKey, url: this.media.publicUrl(m.storageKey), status: 'READY' };
    }
    const row = await this.prisma.serviceMedia.create({
      data: { ...data, caption: input.caption, sort: input.sort ?? count(input.kind) },
    });
    await this.audit.record(user, 'service_media.add', 'service', id, { after: { media: row.id, kind: row.kind } });
    return { id: row.id, kind: row.kind, url: row.url, sort: row.sort };
  }

  async reorderMedia(ctx: VendorContext, id: string, orderedIds: string[]) {
    await this.editable(ctx, id);
    const existing = await this.prisma.serviceMedia.findMany({ where: { serviceId: id }, select: { id: true } });
    if (existing.length !== orderedIds.length || !existing.every((m) => orderedIds.includes(m.id))) {
      throw AppError.rule('Send every media id of this listing exactly once', [{ field: 'media_ids', issue: 'mismatch' }]);
    }
    await this.prisma.$transaction(orderedIds.map((mid, sort) => this.prisma.serviceMedia.update({ where: { id: mid }, data: { sort } })));
  }

  async removeMedia(user: AuthUser, ctx: VendorContext, id: string, mediaId: string) {
    await this.editable(ctx, id);
    const { count } = await this.prisma.serviceMedia.deleteMany({ where: { id: mediaId, serviceId: id } });
    if (!count) throw AppError.notFound('Media');
    await this.audit.record(user, 'service_media.remove', 'service', id, { before: { media: mediaId } });
  }

  // ── shared helpers (also used by packages service) ──
  async owned(ctx: VendorContext, id: string) {
    const s = await this.prisma.service.findFirst({ where: { id, vendorId: ctx.vendorId, deletedAt: null } });
    if (!s) throw AppError.notFound('Service'); // other vendors' listings look non-existent
    return s;
  }

  async editable(ctx: VendorContext, id: string) {
    const s = await this.owned(ctx, id);
    if (LOCKED_FOR_VENDOR.includes(s.status)) {
      throw AppError.rule(s.status === 'REMOVED' ? 'This listing was removed by BK Events' : 'Withdraw the listing from review to edit it');
    }
    return s;
  }

  /** price_from = cheapest active package (shown on cards and used by price filters). */
  async refreshPriceFrom(serviceId: string) {
    const cheapest = await this.prisma.servicePackage.findFirst({
      where: { serviceId, deletedAt: null, isActive: true },
      orderBy: { priceMinor: 'asc' },
      select: { priceMinor: true },
    });
    await this.prisma.service.update({ where: { id: serviceId }, data: { priceFromMinor: cheapest?.priceMinor ?? null } });
  }

  /** What blocks submission for review. Empty = ready. */
  async submitIssues(ctx: VendorContext, id: string): Promise<ErrorDetail[]> {
    const issues: ErrorDetail[] = [];
    if (ctx.status !== 'APPROVED' && ctx.status !== 'ACTIVE') issues.push({ field: 'vendor', issue: 'business_not_verified' });

    const s = await this.prisma.service.findUniqueOrThrow({
      where: { id },
      include: {
        media: { where: { kind: 'IMAGE', status: 'READY' }, select: { id: true } },
        packages: { where: { deletedAt: null, isActive: true }, select: { id: true, attributes: true } },
        category: { select: { bookingModel: true } },
        _count: { select: { resources: true } },
      },
    });
    // Bookable listings need the halls/teams/vehicles/kitchens they consume (docs/07 §11.2).
    if (s.category?.bookingModel !== 'QUOTE_ONLY' && (s._count?.resources ?? 0) === 0) issues.push({ field: 'resources', issue: 'link_at_least_one_resource' });
    const vc = await this.prisma.vendorCategory.findUnique({ where: { vendorId_categoryId: { vendorId: ctx.vendorId, categoryId: s.categoryId } } });
    if (vc?.status !== 'APPROVED') issues.push({ field: 'category_id', issue: 'category_not_approved_for_vendor' });
    if (!(s.description as Record<string, string> | null)?.en) issues.push({ field: 'description', issue: 'required' });
    const [loc] = await this.prisma.$queryRaw<Array<{ has: boolean }>>`SELECT location IS NOT NULL AS has FROM services WHERE id = ${id}::uuid`;
    if (!loc?.has) issues.push({ field: 'location', issue: 'pin_on_map_required' });
    if (!s.cancellationPolicyId) issues.push({ field: 'cancellation_policy_id', issue: 'required' });
    if (s.media.length < 3) issues.push({ field: 'media', issue: 'at_least_3_images' });
    if (s.packages.length === 0) issues.push({ field: 'packages', issue: 'at_least_one_active_package' });

    for (const [target, values, prefix] of [
      ['SERVICE', s.attributes, 'attributes'] as const,
      ...s.packages.map((p, i) => ['PACKAGE', p.attributes, `packages[${i}].attributes`] as const),
    ]) {
      try {
        await this.schemas.validate(s.categoryId, target, values, { prefix });
      } catch (e) {
        if (e instanceof AppError) issues.push(...e.details);
        else throw e;
      }
    }
    return issues;
  }

  // ── internals ──
  private data(input: Partial<ServiceInput>): ServiceFields {
    const nullableJson = (v: unknown) => (v === null ? Prisma.DbNull : (v as Prisma.InputJsonValue | undefined));
    return {
      title: input.title as Prisma.InputJsonValue,
      description: nullableJson(input.description),
      attributes: input.attributes as Prisma.InputJsonValue | undefined,
      cityId: input.city_id as string,
      localityId: input.locality_id,
      address: nullableJson(input.address),
      serviceRadiusKm: input.service_radius_km,
      minGuests: input.min_guests,
      maxGuests: input.max_guests,
      advancePct: input.advance_pct,
      balanceDueDays: input.balance_due_days,
      minLeadDays: input.min_lead_days,
      maxAdvanceDays: input.max_advance_days,
      instantBook: input.instant_book,
      allowOfflineBalance: input.allow_offline_balance,
      cancellationPolicyId: input.cancellation_policy_id,
    } as ServiceFields;
  }

  private async transition(user: AuthUser, id: string, from: string, to: string, action: string, extra: Prisma.ServiceUpdateManyMutationInput = {}) {
    await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.service.updateMany({ where: { id, status: from as never }, data: { status: to as never, ...extra } });
      if (count !== 1) throw AppError.conflict('INVALID_STATE_TRANSITION', 'Listing status changed, please refresh');
      await tx.outboxEvent.create({ data: { aggregate: 'service', aggregateId: id, eventType: action, payload: { from, to } } });
      await this.audit.record(user, action, 'service', id, { before: { status: from }, after: { status: to } }, tx);
    });
  }

  private async setLocation(tx: Prisma.TransactionClient, id: string, input: { lat?: number; lng?: number }) {
    if (input.lat === undefined || input.lng === undefined) return;
    await tx.$executeRaw`UPDATE services SET location = ST_SetSRID(ST_MakePoint(${input.lng}, ${input.lat}), 4326)::geography WHERE id = ${id}::uuid`;
  }

  /** English + Malayalam title/description + category name feed full-text search (docs/08 §12). */
  private async refreshSearch(id: string) {
    await this.prisma.$executeRaw`
      UPDATE services s SET search_vector =
          setweight(to_tsvector('simple', coalesce(s.title->>'en', '') || ' ' || coalesce(s.title->>'ml', '')), 'A')
       || setweight(to_tsvector('simple', coalesce(c.name->>'en', '') || ' ' || coalesce(c.name->>'ml', '')), 'B')
       || setweight(to_tsvector('simple', coalesce(s.description->>'en', '')), 'C')
        FROM categories c WHERE c.id = s.category_id AND s.id = ${id}::uuid`;
  }

  private async assertPolicy(ctx: VendorContext, policyId: string | null | undefined) {
    if (!policyId) return;
    const p = await this.prisma.cancellationPolicy.findFirst({ where: { id: policyId, OR: [{ vendorId: ctx.vendorId }, { vendorId: null }] } });
    if (!p) throw AppError.rule('Unknown cancellation policy', [{ field: 'cancellation_policy_id', issue: 'not_found' }]);
  }

  private assertGuests(min?: number | null, max?: number | null) {
    if (min != null && max != null && max < min) throw AppError.rule('max_guests must be ≥ min_guests', [{ field: 'max_guests', issue: 'lt_min' }]);
  }

  private async write<T>(fn: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
    try {
      return await this.prisma.$transaction(fn);
    } catch (e) {
      if (isForeignKeyViolation(e)) throw AppError.rule('Unknown city or locality', [{ field: 'city_id', issue: 'not_found' }]);
      throw e;
    }
  }
}

export function packageView(p: {
  id: string; name: unknown; description: unknown; priceModel: string; priceMinor: bigint; minQty: number; maxQty: number | null;
  includedHours: Prisma.Decimal | null; attributes: unknown; isActive: boolean; sort: number;
  items?: Array<{ id: string; name: unknown; course: string | null; isVeg: boolean | null; quantity: string | null; menuItemId: string | null }>;
}) {
  return {
    id: p.id,
    name: p.name,
    description: p.description,
    price_model: p.priceModel,
    price: money(p.priceMinor),
    min_qty: p.minQty,
    max_qty: p.maxQty,
    included_hours: p.includedHours === null ? null : Number(p.includedHours),
    attributes: p.attributes,
    is_active: p.isActive,
    sort: p.sort,
    items: (p.items ?? []).map((i) => ({ id: i.id, name: i.name, course: i.course, is_veg: i.isVeg, quantity: i.quantity, menu_item_id: i.menuItemId })),
  };
}
