import { Injectable } from '@nestjs/common';
import { money } from '../../common/business-defaults.js';
import { AppError } from '../../common/errors/app-error.js';
import { AuditService } from '../../infra/audit/audit.service.js';
import { PrismaService } from '../../infra/prisma/prisma.service.js';
import { Prisma } from '../../generated/prisma/client.js';
import type { ServiceStatus } from '../../generated/prisma/enums.js';
import type { AuthUser } from '../auth/auth.types.js';
import { AdminVendorsService } from '../vendors/admin-vendors.service.js';
import { nextServiceStatus, type ServiceAction } from './service-rules.js';
import { VendorServicesService } from './vendor-services.service.js';

export interface ServiceListQuery {
  status?: ServiceStatus;
  category_id?: string;
  city_id?: string;
  vendor_id?: string;
  q?: string;
  page: number;
  page_size: number;
}

export type ModerationAction = Extract<ServiceAction, 'APPROVE' | 'REJECT' | 'HIDE' | 'REMOVE'>;

/** Listing moderation (docs/05 C5). */
@Injectable()
export class AdminServicesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly vendors: AdminVendorsService,
    private readonly vendorServices: VendorServicesService,
  ) {}

  async list(q: ServiceListQuery) {
    const where: Prisma.ServiceWhereInput = {
      deletedAt: null,
      ...(q.status && { status: q.status }),
      ...(q.category_id && { OR: [{ categoryId: q.category_id }, { category: { parentId: q.category_id } }] }),
      ...(q.city_id && { cityId: q.city_id }),
      ...(q.vendor_id && { vendorId: q.vendor_id }),
      ...(q.q && { vendor: { businessName: { contains: q.q, mode: 'insensitive' } } }),
    };
    const queue = q.status === 'PENDING_REVIEW';
    const [total, rows] = await Promise.all([
      this.prisma.service.count({ where }),
      this.prisma.service.findMany({
        where,
        orderBy: { updatedAt: queue ? 'asc' : 'desc' },
        skip: (q.page - 1) * q.page_size,
        take: q.page_size,
        include: {
          vendor: { select: { id: true, businessName: true, status: true } },
          category: { select: { slug: true } },
          _count: { select: { bookings: true, media: true, packages: { where: { deletedAt: null } } } },
        },
      }),
    ]);
    return {
      data: rows.map((s) => ({
        id: s.id,
        title: s.title,
        status: s.status,
        category: s.category.slug,
        vendor: { id: s.vendor.id, name: s.vendor.businessName, status: s.vendor.status },
        price_from: money(s.priceFromMinor, s.currency),
        is_featured: s.isFeatured,
        featured_until: s.featuredUntil,
        rating: { avg: Number(s.ratingAvg), count: s.ratingCount },
        counts: s._count,
        waiting_since: s.updatedAt,
      })),
      page: { page: q.page, page_size: q.page_size, total },
    };
  }


  /**
   * Moderator view of any listing (incl. drafts/pending, which the public endpoint hides): full content,
   * vendor, linked resources and the moderation trail from the audit log.
   */
  async detail(id: string) {
    const view = await this.vendorServices.load({ id });
    const [s, resources, trail] = await Promise.all([
      this.prisma.service.findUniqueOrThrow({ where: { id }, select: { isFeatured: true, featuredUntil: true, createdAt: true, updatedAt: true, ratingAvg: true, ratingCount: true, vendor: { select: { id: true, businessName: true, status: true, gstin: true } }, _count: { select: { bookings: true } } } }),
      this.prisma.serviceResource.findMany({ where: { serviceId: id }, include: { resource: { select: { id: true, name: true, resourceType: true, capacityMode: true, seatingCapacity: true } } } }),
      this.prisma.auditLog.findMany({ where: { entity: 'service', entityId: id, action: { startsWith: 'service.' } }, orderBy: { createdAt: 'desc' }, take: 30, select: { action: true, actorType: true, after: true, createdAt: true } }),
    ]);
    return {
      ...view,
      vendor: { id: s.vendor.id, name: s.vendor.businessName, status: s.vendor.status, gst_registered: !!s.vendor.gstin },
      is_featured: s.isFeatured,
      featured_until: s.featuredUntil,
      rating: { avg: Number(s.ratingAvg), count: s.ratingCount },
      bookings: s._count.bookings,
      resources: resources.map((r) => ({ id: r.resource.id, name: r.resource.name, type: r.resource.resourceType, capacity_mode: r.resource.capacityMode, seating: r.resource.seatingCapacity, qty_per_booking: r.qtyPerBooking, is_pool: r.isPool })),
      history: trail.map((a) => ({ action: a.action.slice('service.'.length), actor: a.actorType, reason: (a.after as { reason?: string } | null)?.reason ?? null, at: a.createdAt })),
      created_at: s.createdAt,
      updated_at: s.updatedAt,
    };
  }
  async moderate(actor: AuthUser, id: string, action: ModerationAction, reason?: string) {
    const s = await this.prisma.service.findFirst({ where: { id, deletedAt: null }, select: { status: true, vendorId: true, publishedAt: true } });
    if (!s) throw AppError.notFound('Service');
    const to = nextServiceStatus(s.status, action);
    if ((action === 'REJECT' || action === 'REMOVE' || action === 'HIDE') && !reason?.trim()) {
      throw AppError.rule('A reason is required; the vendor will see it', [{ field: 'reason', issue: 'required' }]);
    }

    await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.service.updateMany({
        where: { id, status: s.status },
        data: {
          status: to,
          ...(action === 'APPROVE' && { publishedAt: s.publishedAt ?? new Date(), rejectionReason: null }),
          ...(action !== 'APPROVE' && { rejectionReason: reason }),
          ...((action === 'HIDE' || action === 'REMOVE') && { isFeatured: false, featuredUntil: null }),
        },
      });
      if (count !== 1) throw AppError.conflict('INVALID_STATE_TRANSITION', 'Listing status changed meanwhile, refresh and retry');
      await tx.outboxEvent.create({ data: { aggregate: 'service', aggregateId: id, eventType: `service.${action.toLowerCase()}`, payload: { from: s.status, to, reason: reason ?? null } } });
      await this.audit.record(actor, `service.${action.toLowerCase()}`, 'service', id, { before: { status: s.status }, after: { status: to, reason } }, tx);
    });

    // First published listing (with a verified bank) turns an APPROVED vendor ACTIVE (docs/04 B1).
    if (to === 'PUBLISHED') await this.vendors.refreshActivation(s.vendorId);
    return { status: to };
  }

  async feature(actor: AuthUser, id: string, until: Date | null) {
    const s = await this.prisma.service.findFirst({ where: { id, deletedAt: null }, select: { status: true, isFeatured: true, featuredUntil: true } });
    if (!s) throw AppError.notFound('Service');
    if (until && s.status !== 'PUBLISHED') throw AppError.rule('Only published listings can be featured');
    if (until && until.getTime() <= Date.now()) throw AppError.rule('featured_until must be in the future', [{ field: 'until', issue: 'past' }]);
    await this.prisma.service.update({ where: { id }, data: { isFeatured: !!until, featuredUntil: until } });
    await this.audit.record(actor, until ? 'service.feature' : 'service.unfeature', 'service', id, {
      before: { is_featured: s.isFeatured, featured_until: s.featuredUntil },
      after: { featured_until: until },
    });
    return { is_featured: !!until, featured_until: until };
  }
}
