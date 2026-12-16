import { Injectable } from '@nestjs/common';
import { AppError } from '../../common/errors/app-error.js';
import { isUniqueViolation } from '../../common/errors/prisma-errors.js';
import { t, type Locale } from '../../common/i18n.js';
import { AuditService } from '../../infra/audit/audit.service.js';
import { PrismaService } from '../../infra/prisma/prisma.service.js';
import type { Prisma } from '../../generated/prisma/client.js';
import type { ReviewStatus } from '../../generated/prisma/enums.js';
import type { AuthUser } from '../auth/auth.types.js';
import { MediaService } from '../media/media.service.js';
import type { VendorContext } from '../vendors/vendor-access.js';

export const REVIEW_WINDOW_DAYS = 60; // docs/01 R-13
export const EDIT_WINDOW_DAYS = 7;
const DAY = 86_400_000;
export const SUB_RATINGS = ['quality', 'value', 'punctuality', 'communication'] as const;

export interface ReviewInput {
  rating: number;
  sub_ratings?: Partial<Record<(typeof SUB_RATINGS)[number], number>>;
  title?: string;
  body?: string;
  media_ids?: string[];
}

/** Only completed bookings can be reviewed, once, within 60 days (docs/01 R-13). */
export function reviewEligibility(b: { status: string; completedAt: Date | null }, now = new Date()): string | null {
  if (b.status !== 'COMPLETED' || !b.completedAt) return 'Reviews open after the booking is completed';
  if (now.getTime() - b.completedAt.getTime() > REVIEW_WINDOW_DAYS * DAY) return `Reviews close ${REVIEW_WINDOW_DAYS} days after the event`;
  return null;
}

/** Reviews & ratings (docs/03 A13, docs/04 V16, docs/05 C5). Aggregates are recomputed from published reviews. */
@Injectable()
export class ReviewsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly media: MediaService,
    private readonly audit: AuditService,
  ) {}

  async create(user: AuthUser, bookingId: string, input: ReviewInput) {
    const b = await this.prisma.booking.findFirst({ where: { id: bookingId, customerId: user.userId }, select: { id: true, status: true, completedAt: true, serviceId: true, vendorId: true } });
    if (!b) throw AppError.notFound('Booking');
    const why = reviewEligibility(b);
    if (why) throw AppError.rule(why, [{ field: 'booking', issue: b.status === 'COMPLETED' ? 'window_closed' : 'not_completed' }]);
    const media = await Promise.all((input.media_ids ?? []).map((id) => this.media.requireReady(id, user.userId, 'REVIEW_IMAGE')));

    try {
      const review = await this.prisma.$transaction(async (tx) => {
        const r = await tx.review.create({
          data: {
            bookingId: b.id,
            serviceId: b.serviceId,
            vendorId: b.vendorId,
            customerId: user.userId,
            rating: input.rating,
            subRatings: (input.sub_ratings ?? {}) as Prisma.InputJsonValue,
            title: input.title?.trim() || null,
            body: input.body?.trim() || null,
            media: { create: media.map((m) => ({ storageKey: m.storageKey, url: this.media.publicUrl(m.storageKey) })) },
          },
        });
        await this.recompute(tx, b.serviceId, b.vendorId);
        await tx.outboxEvent.create({ data: { aggregate: 'review', aggregateId: r.id, eventType: 'review.created', payload: { rating: input.rating } } });
        return r;
      });
      return { id: review.id, status: review.status };
    } catch (e) {
      if (isUniqueViolation(e)) throw AppError.conflict('IN_USE', 'You have already reviewed this booking');
      throw e;
    }
  }

  async update(user: AuthUser, id: string, input: Partial<Omit<ReviewInput, 'media_ids'>>) {
    const r = await this.prisma.review.findFirst({ where: { id, customerId: user.userId, deletedAt: null } });
    if (!r) throw AppError.notFound('Review');
    if (Date.now() - r.createdAt.getTime() > EDIT_WINDOW_DAYS * DAY) throw AppError.rule(`Reviews can be edited for ${EDIT_WINDOW_DAYS} days`);
    if (r.status === 'REMOVED') throw AppError.rule('This review was removed by moderation');
    await this.prisma.$transaction(async (tx) => {
      await tx.review.update({
        where: { id },
        data: {
          rating: input.rating,
          subRatings: input.sub_ratings as Prisma.InputJsonValue | undefined,
          title: input.title === undefined ? undefined : input.title.trim() || null,
          body: input.body === undefined ? undefined : input.body.trim() || null,
        },
      });
      await this.recompute(tx, r.serviceId, r.vendorId);
    });
    return { id, status: r.status };
  }

  /** Public listing with distribution + averages of sub-ratings. */
  async forService(serviceId: string, q: { sort: 'recent' | 'highest' | 'lowest'; cursor?: string; limit: number }, locale: Locale) {
    const where: Prisma.ReviewWhereInput = { serviceId, status: 'PUBLISHED', deletedAt: null };
    const orderBy: Prisma.ReviewOrderByWithRelationInput[] =
      q.sort === 'highest' ? [{ rating: 'desc' }, { createdAt: 'desc' }] : q.sort === 'lowest' ? [{ rating: 'asc' }, { createdAt: 'desc' }] : [{ createdAt: 'desc' }];
    const [rows, dist, service] = await Promise.all([
      this.prisma.review.findMany({
        where,
        orderBy: [...orderBy, { id: 'asc' }],
        take: q.limit + 1,
        ...(q.cursor && { cursor: { id: q.cursor }, skip: 1 }),
        include: { customer: { select: { fullName: true, avatarUrl: true } }, media: true, booking: { select: { event: { select: { eventType: { select: { name: true } } } } } } },
      }),
      this.prisma.review.groupBy({ by: ['rating'], where, _count: { _all: true } }),
      this.prisma.service.findUnique({ where: { id: serviceId }, select: { ratingAvg: true, ratingCount: true } }),
    ]);
    if (!service) throw AppError.notFound('Service');
    const subs = await this.prisma.$queryRaw<Array<{ key: string; avg: number }>>`
      SELECT k AS key, round(avg((sub_ratings ->> k)::numeric), 1)::float8 AS avg
        FROM reviews, jsonb_object_keys(sub_ratings) AS k
       WHERE service_id = ${serviceId}::uuid AND status = 'PUBLISHED' AND deleted_at IS NULL AND jsonb_typeof(sub_ratings -> k) = 'number'
       GROUP BY k`;
    const more = rows.length > q.limit;
    return {
      summary: {
        avg: Number(service.ratingAvg),
        count: service.ratingCount,
        distribution: Object.fromEntries([5, 4, 3, 2, 1].map((s) => [s, dist.find((d) => d.rating === s)?._count._all ?? 0])),
        sub_ratings: Object.fromEntries(subs.map((s) => [s.key, s.avg])),
      },
      data: rows.slice(0, q.limit).map((r) => ({
        id: r.id,
        rating: r.rating,
        sub_ratings: r.subRatings,
        title: r.title,
        body: r.body,
        author: { name: initialName(r.customer.fullName), avatar_url: r.customer.avatarUrl },
        event_type: t(r.booking.event?.eventType.name, locale),
        media: r.media.map((m) => m.url),
        vendor_reply: r.vendorReply ? { body: r.vendorReply, at: r.repliedAt } : null,
        at: r.createdAt,
      })),
      page: { next_cursor: more ? rows[q.limit - 1].id : null, has_more: more },
    };
  }

  async forVendor(ctx: VendorContext, q: { unreplied?: boolean; cursor?: string; limit: number }) {
    const rows = await this.prisma.review.findMany({
      where: { vendorId: ctx.vendorId, deletedAt: null, status: { not: 'REMOVED' }, ...(q.unreplied && { vendorReply: null }) },
      orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
      take: q.limit + 1,
      ...(q.cursor && { cursor: { id: q.cursor }, skip: 1 }),
      include: { service: { select: { title: true } }, booking: { select: { code: true } }, customer: { select: { fullName: true } } },
    });
    const more = rows.length > q.limit;
    return {
      data: rows.slice(0, q.limit).map((r) => ({
        id: r.id, rating: r.rating, sub_ratings: r.subRatings, title: r.title, body: r.body, status: r.status,
        service: t(r.service.title, 'en'), booking_code: r.booking.code, author: initialName(r.customer.fullName),
        reply: r.vendorReply, replied_at: r.repliedAt, at: r.createdAt,
      })),
      page: { next_cursor: more ? rows[q.limit - 1].id : null, has_more: more },
    };
  }

  /** One public reply per review; editable for 7 days (docs/04 V16). */
  async reply(user: AuthUser, ctx: VendorContext, id: string, body: string) {
    const r = await this.prisma.review.findFirst({ where: { id, vendorId: ctx.vendorId, deletedAt: null } });
    if (!r) throw AppError.notFound('Review');
    if (r.repliedAt && Date.now() - r.repliedAt.getTime() > EDIT_WINDOW_DAYS * DAY) throw AppError.rule(`Replies can be edited for ${EDIT_WINDOW_DAYS} days`);
    await this.prisma.review.update({ where: { id }, data: { vendorReply: body.trim(), repliedAt: r.repliedAt ?? new Date() } });
    await this.audit.record(user, 'review.reply', 'review', id);
    return { id, reply: body.trim() };
  }

  /** Anyone signed in can flag a review; moderators see it in the queue (support ticket integration later). */
  async report(user: AuthUser, id: string, reason: string) {
    const r = await this.prisma.review.findFirst({ where: { id, deletedAt: null }, select: { id: true } });
    if (!r) throw AppError.notFound('Review');
    await this.prisma.outboxEvent.create({ data: { aggregate: 'review', aggregateId: id, eventType: 'review.reported', payload: { reason, by: user.userId } } });
    await this.audit.record(user, 'review.report', 'review', id, { after: { reason } });
  }

  // ── Admin moderation (docs/05 C5) ──
  async listForAdmin(q: { status?: ReviewStatus; max_rating?: number; page: number; page_size: number }) {
    const where: Prisma.ReviewWhereInput = { deletedAt: null, ...(q.status && { status: q.status }), ...(q.max_rating && { rating: { lte: q.max_rating } }) };
    const [total, rows] = await Promise.all([
      this.prisma.review.count({ where }),
      this.prisma.review.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (q.page - 1) * q.page_size,
        take: q.page_size,
        include: { service: { select: { title: true } }, vendor: { select: { businessName: true } }, customer: { select: { fullName: true } } },
      }),
    ]);
    return {
      data: rows.map((r) => ({ id: r.id, rating: r.rating, title: r.title, body: r.body, status: r.status, service: t(r.service.title, 'en'), vendor: r.vendor.businessName, author: r.customer.fullName, reply: r.vendorReply, at: r.createdAt })),
      page: { page: q.page, page_size: q.page_size, total },
    };
  }

  async moderate(actor: AuthUser, id: string, status: ReviewStatus, reason: string) {
    const r = await this.prisma.review.findFirst({ where: { id, deletedAt: null } });
    if (!r) throw AppError.notFound('Review');
    await this.prisma.$transaction(async (tx) => {
      await tx.review.update({ where: { id }, data: { status } });
      await this.recompute(tx, r.serviceId, r.vendorId);
      await this.audit.record(actor, `review.${status.toLowerCase()}`, 'review', id, { before: { status: r.status }, after: { status, reason } }, tx);
    });
    return { id, status };
  }

  /** Ratings shown on cards/search come from PUBLISHED reviews only. */
  private async recompute(tx: Prisma.TransactionClient, serviceId: string, vendorId: string) {
    await tx.$executeRaw`
      UPDATE services SET
        rating_avg = COALESCE((SELECT round(avg(rating)::numeric, 2) FROM reviews WHERE service_id = ${serviceId}::uuid AND status = 'PUBLISHED' AND deleted_at IS NULL), 0),
        rating_count = (SELECT count(*) FROM reviews WHERE service_id = ${serviceId}::uuid AND status = 'PUBLISHED' AND deleted_at IS NULL)
      WHERE id = ${serviceId}::uuid`;
    await tx.$executeRaw`
      UPDATE vendors SET
        rating_avg = COALESCE((SELECT round(avg(rating)::numeric, 2) FROM reviews WHERE vendor_id = ${vendorId}::uuid AND status = 'PUBLISHED' AND deleted_at IS NULL), 0),
        rating_count = (SELECT count(*) FROM reviews WHERE vendor_id = ${vendorId}::uuid AND status = 'PUBLISHED' AND deleted_at IS NULL)
      WHERE id = ${vendorId}::uuid`;
  }
}

/** "Anu Thomas" → "Anu T." (privacy on public pages). */
export function initialName(full: string | null): string {
  if (!full) return 'Customer';
  const [first, ...rest] = full.trim().split(/\s+/);
  return rest.length ? `${first} ${rest.at(-1)![0].toUpperCase()}.` : first;
}
