import { Injectable } from '@nestjs/common';
import { BUSINESS_DEFAULTS, money } from '../../common/business-defaults.js';
import { AppError } from '../../common/errors/app-error.js';
import { t } from '../../common/i18n.js';
import { PrismaService } from '../../infra/prisma/prisma.service.js';
import { Prisma } from '../../generated/prisma/client.js';
import type { QuoteStatus, RfqStatus } from '../../generated/prisma/enums.js';
import type { AuthUser } from '../auth/auth.types.js';
import { payVendorDirectly, price, serializeBreakdown } from '../bookings/pricing.js';
import { CommissionsService } from '../payments/commissions.service.js';
import { PlatformSettingsService } from '../settings/settings.module.js';
import type { VendorContext } from '../vendors/vendor-access.js';
import { listableVendor } from '../vendors/vendor-visibility.js';

type Tx = Prisma.TransactionClient;
const DAY = 86_400_000;

/** RFQ rules (docs/06 §10.4, docs/02 FR-BKG-04): quote-only categories, 1–5 vendors, quotes valid ≤ 14 days. */
export const RFQ_RULES = {
  maxVendors: 5,
  rfqLifetimeDays: 14,
  maxQuoteValidityDays: 14,
  /** Accepted quote → booking in AWAITING_PAYMENT with a 24 h payment hold ([D] docs/06 §10.4). */
  acceptHoldHours: 24,
  maxLines: 50,
} as const;

export interface RfqInput {
  category_id: string;
  event_id?: string;
  brief: string;
  budget_minor?: number;
  needed_on: string; // YYYY-MM-DD (IST)
  guests?: number;
  vendor_ids: string[];
}

export interface QuoteLineInput {
  name: string;
  qty: number;
  unit_price_minor: number;
}

export interface QuoteInput {
  service_id: string;
  lines: QuoteLineInput[];
  starts_at: string;
  ends_at: string;
  valid_until: string;
  terms?: string;
}

/** Quote total as the customer will pay it is computed at acceptance with the same price engine as normal bookings. */
export function quoteSubtotal(lines: QuoteLineInput[]): bigint {
  return lines.reduce((n, l) => n + BigInt(l.unit_price_minor) * BigInt(l.qty), 0n);
}

@Injectable()
export class RfqsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly commissions: CommissionsService,
    private readonly settings: PlatformSettingsService,
  ) {}

  // ── Customer ──
  async create(user: AuthUser, input: RfqInput) {
    const vendorIds = [...new Set(input.vendor_ids)];
    if (vendorIds.length < 1 || vendorIds.length > RFQ_RULES.maxVendors) throw AppError.rule(`Choose 1–${RFQ_RULES.maxVendors} vendors`, [{ field: 'vendor_ids', issue: 'count' }]);
    const neededOn = new Date(`${input.needed_on}T00:00:00+05:30`);
    if (Number.isNaN(neededOn.getTime()) || neededOn.getTime() < Date.now()) throw AppError.rule('Pick a future date', [{ field: 'needed_on', issue: 'past' }]);

    const category = await this.prisma.category.findFirst({ where: { id: input.category_id, isActive: true, deletedAt: null }, select: { id: true, parentId: true, bookingModel: true } });
    if (!category) throw AppError.rule('Unknown category', [{ field: 'category_id', issue: 'not_found' }]);
    if (category.bookingModel !== 'QUOTE_ONLY') throw AppError.rule('This category is booked directly; request a quote only for custom services', [{ field: 'category_id', issue: 'not_quote_only' }]);

    // Vendors must be live and approved for this category (or its parent).
    const catIds = [category.id, ...(category.parentId ? [category.parentId] : [])];
    const ok = await this.prisma.vendor.findMany({
      where: { id: { in: vendorIds }, ...listableVendor(), categories: { some: { categoryId: { in: catIds }, status: 'APPROVED' } } },
      select: { id: true },
    });
    const bad = vendorIds.filter((v) => !ok.some((o) => o.id === v));
    if (bad.length) throw AppError.rule('Some vendors cannot take this request', bad.map((v) => ({ field: `vendor_ids.${v}`, issue: 'not_available' })));

    if (input.event_id) {
      const ev = await this.prisma.event.findFirst({ where: { id: input.event_id, customerId: user.userId, deletedAt: null }, select: { id: true } });
      if (!ev) throw AppError.rule('Unknown event', [{ field: 'event_id', issue: 'not_found' }]);
    }
    const open = await this.prisma.rfq.count({ where: { customerId: user.userId, status: 'OPEN' } });
    if (open >= 10) throw AppError.tooMany('You have 10 open quote requests. Close some first.');

    const expiresAt = new Date(Math.min(Date.now() + RFQ_RULES.rfqLifetimeDays * DAY, neededOn.getTime()));
    const brief = input.guests ? `${input.brief.trim()}\n\nGuests: ${input.guests}` : input.brief.trim();
    const rfq = await this.prisma.$transaction(async (tx) => {
      const r = await tx.rfq.create({
        data: {
          customerId: user.userId,
          eventId: input.event_id ?? null,
          categoryId: category.id,
          brief,
          budgetMinor: input.budget_minor == null ? null : BigInt(input.budget_minor),
          neededOn,
          expiresAt,
          vendors: { create: vendorIds.map((vendorId) => ({ vendorId, status: 'SENT' })) },
        },
      });
      await tx.outboxEvent.createMany({ data: vendorIds.map((vendorId) => ({ aggregate: 'rfq', aggregateId: r.id, eventType: 'rfq.sent', payload: { vendor_id: vendorId } })) });
      return r;
    });
    return { id: rfq.id, status: rfq.status, expires_at: rfq.expiresAt };
  }

  async listForCustomer(user: AuthUser) {
    await this.expireStale();
    const rows = await this.prisma.rfq.findMany({
      where: { customerId: user.userId },
      orderBy: { createdAt: 'desc' },
      take: 100,
      include: { category: { select: { name: true } }, vendors: true, quotes: { where: { status: 'SENT' }, select: { id: true } } },
    });
    return rows.map((r) => ({
      id: r.id, status: r.status, category: t(r.category.name, 'en'), needed_on: ymd(r.neededOn), expires_at: r.expiresAt,
      vendors: r.vendors.length, quotes: r.quotes.length, created_at: r.createdAt,
    }));
  }

  async detailForCustomer(user: AuthUser, id: string) {
    await this.expireStale();
    const r = await this.prisma.rfq.findFirst({
      where: { id, customerId: user.userId },
      include: {
        category: { select: { name: true } },
        vendors: { include: { vendor: { select: { id: true, businessName: true, logoUrl: true, ratingAvg: true, ratingCount: true } } } },
        quotes: { where: { status: { in: ['SENT', 'ACCEPTED', 'DECLINED_BY_CUSTOMER', 'EXPIRED', 'WITHDRAWN'] } }, orderBy: { createdAt: 'desc' } },
      },
    });
    if (!r) throw AppError.notFound('Quote request');
    // What the customer would actually pay for each open quote (GST, fee, first payment).
    const serviceIds = [...new Set(r.quotes.filter((q) => q.status === 'SENT' && q.serviceId).map((q) => q.serviceId!))];
    const services = await this.prisma.service.findMany({
      where: { id: { in: serviceIds } },
      select: { id: true, advancePct: true, balanceDueDays: true, category: { select: { gstRateBps: true, sacCode: true } }, vendor: { select: { gstin: true } } },
    });
    const now = new Date();
    const online = await this.settings.onlinePaymentsEnabled();
    const preview = (q: (typeof r.quotes)[number]) => {
      const s = services.find((x) => x.id === q.serviceId);
      if (q.status !== 'SENT' || !s) return null;
      const priced = priceQuote(q.id, q.lineItems as unknown as { lines: QuoteLineInput[]; starts_at: string }, s, now);
      const b = online ? priced : payVendorDirectly(priced);
      const first = b.schedule[0];
      return { tax: money(b.tax_minor), fee: money(b.fee_minor), total: money(b.total_minor), pay_now: online ? money(first.amount_minor) : null, pay_now_kind: first.kind };
    };
    return {
      ...rfqView(r),
      vendors: r.vendors.map((v) => {
        const q = r.quotes.find((x) => x.vendorId === v.vendorId);
        return {
          id: v.vendor.id, name: v.vendor.businessName, logo_url: v.vendor.logoUrl, rating: { avg: Number(v.vendor.ratingAvg), count: v.vendor.ratingCount }, status: v.status,
          quote: q ? { ...quoteView(q), price: preview(q) } : null,
        };
      }),
    };
  }

  async cancel(user: AuthUser, id: string) {
    const { count } = await this.prisma.rfq.updateMany({ where: { id, customerId: user.userId, status: 'OPEN' }, data: { status: 'CANCELLED' } });
    if (!count) throw AppError.conflict('INVALID_STATE_TRANSITION', 'This request is no longer open');
    await this.prisma.rfqQuote.updateMany({ where: { rfqId: id, status: 'SENT' }, data: { status: 'DECLINED_BY_CUSTOMER' } });
    return { id, status: 'CANCELLED' as RfqStatus };
  }

  async declineQuote(user: AuthUser, rfqId: string, quoteId: string) {
    const q = await this.prisma.rfqQuote.findFirst({ where: { id: quoteId, rfqId, status: 'SENT', rfq: { customerId: user.userId } } });
    if (!q) throw AppError.notFound('Quote');
    await this.prisma.rfqQuote.update({ where: { id: quoteId }, data: { status: 'DECLINED_BY_CUSTOMER' } });
    return { id: quoteId, status: 'DECLINED_BY_CUSTOMER' as QuoteStatus };
  }

  /**
   * Accept → booking in AWAITING_PAYMENT (vendor already agreed) with a HARD payment hold; other quotes close.
   * Price, GST and fee use the same engine as normal bookings; commission is frozen now.
   */
  async accept(user: AuthUser, rfqId: string, quoteId: string, input: { customer_notes?: string; service_address?: Record<string, unknown> }) {
    const online = await this.settings.onlinePaymentsEnabled();
    const status = online ? ('AWAITING_PAYMENT' as const) : ('CONFIRMED' as const);
    const commissionFor = async (serviceId: string) => this.commissions.snapshotFor(serviceId);
    const result = await this.prisma.$transaction(async (tx) => {
      const [rfq] = await tx.$queryRaw<Array<{ id: string; status: RfqStatus; customer_id: string; event_id: string | null }>>`
        SELECT id, status, customer_id, event_id FROM rfqs WHERE id = ${rfqId}::uuid FOR UPDATE`;
      if (!rfq || rfq.customer_id !== user.userId) throw AppError.notFound('Quote request');
      if (rfq.status !== 'OPEN') throw AppError.conflict('INVALID_STATE_TRANSITION', 'This request is no longer open');
      const q = await tx.rfqQuote.findFirst({ where: { id: quoteId, rfqId, status: 'SENT' } });
      if (!q) throw AppError.conflict('QUOTE_EXPIRED', 'This quote was revised or withdrawn. Please review the latest one.');
      if (q.validUntil < new Date()) throw AppError.conflict('QUOTE_EXPIRED', 'This quote has expired. Ask the vendor for a new one.');
      const items = q.lineItems as unknown as { lines: QuoteLineInput[]; starts_at: string; ends_at: string };
      const service = await tx.service.findFirst({
        where: { id: q.serviceId ?? '', vendorId: q.vendorId, deletedAt: null, status: 'PUBLISHED', vendor: listableVendor() },
        include: { category: { select: { gstRateBps: true, sacCode: true } }, vendor: { select: { gstin: true, status: true } }, cancellationPolicy: true },
      });
      if (!service || service.vendor.status !== 'ACTIVE') throw AppError.conflict('SLOT_UNAVAILABLE', 'This vendor is not taking bookings right now');

      const now = new Date();
      const start = new Date(items.starts_at);
      const priced = priceQuote(q.id, items, service, now);
      const b = online ? priced : payVendorDirectly(priced);
      const commission = await commissionFor(service.id);
      const [{ n }] = await tx.$queryRaw<Array<{ n: bigint }>>`SELECT nextval('booking_code_seq') AS n`;
      const booking = await tx.booking.create({
        data: {
          code: `BKE-${now.getUTCFullYear()}-${String(n).padStart(6, '0')}`,
          customerId: user.userId,
          vendorId: q.vendorId,
          serviceId: service.id,
          eventId: rfq.event_id,
          rfqQuoteId: q.id,
          source: 'QUOTE',
          status,
          confirmedAt: online ? null : now,
          startsAt: start,
          endsAt: new Date(items.ends_at),
          customerNotes: input.customer_notes,
          serviceAddress: input.service_address as Prisma.InputJsonValue | undefined,
          subtotalMinor: b.subtotal_minor,
          taxMinor: b.tax_minor,
          feeMinor: b.fee_minor,
          discountMinor: 0n,
          totalMinor: b.total_minor,
          // `request.source` lets the engine skip slot re-planning (quote-only bookings hold no resources).
          priceSnapshot: { request: { source: 'RFQ', rfq_id: rfqId, quote_id: q.id, service_id: service.id }, breakdown: serializeBreakdown(b) } as unknown as Prisma.InputJsonValue,
          commissionSnapshot: commission as unknown as Prisma.InputJsonValue,
          policySnapshot: {
            name: service.cancellationPolicy?.name ?? null,
            tiers: service.cancellationPolicy?.tiers ?? [{ min_days: 0, refund_pct: 0 }],
            vendor_cancel_penalty_pct: service.cancellationPolicy?.vendorCancelPenaltyPct ?? 10,
            advance_pct: service.advancePct,
            balance_due_days: service.balanceDueDays,
            allow_offline_balance: !online || service.allowOfflineBalance,
            fee_refundable: false,
            quote_terms: q.terms ?? null,
          } as Prisma.InputJsonValue,
          acceptedAt: now,
          items: {
            create: b.lines.map((l) => ({
              itemType: l.type,
              refId: null,
              name: l.name,
              qty: l.qty,
              unitPriceMinor: l.unit_price_minor,
              amountMinor: l.amount_minor,
              taxRateBps: l.tax_rate_bps,
              taxMinor: l.tax_minor,
              sacCode: l.sac_code,
            })),
          },
        },
      });
      if (online) await tx.bookingHold.create({ data: { bookingId: booking.id, kind: 'HARD', expiresAt: new Date(now.getTime() + RFQ_RULES.acceptHoldHours * 3_600_000) } });
      await tx.bookingStatusHistory.create({ data: { bookingId: booking.id, fromStatus: 'DRAFT', toStatus: status, event: 'QUOTE_ACCEPTED', actorType: 'CUSTOMER', actorId: user.userId } });
      // Same customer message as a vendor acceptance: "accepted, pay by …", or "confirmed" when nothing is paid online.
      await tx.outboxEvent.create({ data: { aggregate: 'booking', aggregateId: booking.id, eventType: online ? 'booking.vendor_accept' : 'booking.vendor_accept_direct', payload: { from: 'DRAFT', to: status, actor: 'CUSTOMER', reason: null } } });
      await this.closeOthers(tx, rfqId, q.id, q.vendorId);
      await tx.outboxEvent.create({ data: { aggregate: 'rfq', aggregateId: rfqId, eventType: 'rfq.quote_accepted', payload: { vendor_id: q.vendorId, booking_id: booking.id } } });
      return booking;
    });
    return { booking_id: result.id, code: result.code, status: result.status, total: money(result.totalMinor) };
  }

  private async closeOthers(tx: Tx, rfqId: string, acceptedId: string, vendorId: string) {
    await tx.rfqQuote.update({ where: { id: acceptedId }, data: { status: 'ACCEPTED' } });
    await tx.rfqQuote.updateMany({ where: { rfqId, id: { not: acceptedId }, status: 'SENT' }, data: { status: 'DECLINED_BY_CUSTOMER' } });
    await tx.rfqVendor.updateMany({ where: { rfqId, vendorId: { not: vendorId } }, data: { status: 'CLOSED' } });
    await tx.rfqVendor.update({ where: { rfqId_vendorId: { rfqId, vendorId } }, data: { status: 'ACCEPTED' } });
    await tx.rfq.update({ where: { id: rfqId }, data: { status: 'CLOSED' } });
  }

  // ── Vendor ──
  async listForVendor(ctx: VendorContext, q: { status?: 'NEW' | 'QUOTED' | 'CLOSED' }) {
    await this.expireStale();
    const statusFilter =
      q.status === 'NEW' ? { status: 'SENT', rfq: { status: 'OPEN' as RfqStatus } } : q.status === 'QUOTED' ? { status: 'QUOTED', rfq: { status: 'OPEN' as RfqStatus } } : q.status === 'CLOSED' ? { OR: [{ rfq: { status: { not: 'OPEN' as RfqStatus } } }, { status: { in: ['DECLINED', 'CLOSED', 'ACCEPTED'] } }] } : {};
    const rows = await this.prisma.rfqVendor.findMany({
      where: { vendorId: ctx.vendorId, ...statusFilter },
      orderBy: { rfq: { createdAt: 'desc' } },
      take: 100,
      include: { rfq: { include: { category: { select: { name: true } }, customer: { select: { fullName: true } } } } },
    });
    return rows.map((v) => ({
      id: v.rfqId, my_status: v.status, status: v.rfq.status, category: t(v.rfq.category.name, 'en'), needed_on: ymd(v.rfq.neededOn),
      budget: money(v.rfq.budgetMinor), customer: firstName(v.rfq.customer.fullName), brief_preview: v.rfq.brief.slice(0, 140), expires_at: v.rfq.expiresAt, created_at: v.rfq.createdAt,
    }));
  }

  async detailForVendor(ctx: VendorContext, id: string) {
    await this.expireStale();
    const v = await this.prisma.rfqVendor.findUnique({
      where: { rfqId_vendorId: { rfqId: id, vendorId: ctx.vendorId } },
      include: { rfq: { include: { category: { select: { id: true, name: true } }, customer: { select: { fullName: true } } } } },
    });
    if (!v) throw AppError.notFound('Quote request');
    const quotes = await this.prisma.rfqQuote.findMany({ where: { rfqId: id, vendorId: ctx.vendorId }, orderBy: { version: 'desc' } });
    const booking = quotes.length ? await this.prisma.booking.findFirst({ where: { rfqQuoteId: { in: quotes.map((x) => x.id) } }, select: { id: true, code: true, status: true } }) : null;
    return {
      ...rfqView(v.rfq),
      customer: firstName(v.rfq.customer.fullName),
      category_id: v.rfq.category.id,
      my_status: v.status,
      quotes: quotes.map(quoteView),
      booking,
    };
  }

  /** New quote or a revision (new version; the previous SENT one becomes REVISED). */
  async sendQuote(user: AuthUser, ctx: VendorContext, rfqId: string, input: QuoteInput) {
    if (!input.lines.length || input.lines.length > RFQ_RULES.maxLines) throw AppError.rule(`Add 1–${RFQ_RULES.maxLines} line items`, [{ field: 'lines', issue: 'count' }]);
    const subtotal = quoteSubtotal(input.lines);
    if (subtotal <= 0n) throw AppError.rule('Quote total must be more than ₹0', [{ field: 'lines', issue: 'zero' }]);
    const start = new Date(input.starts_at);
    const end = new Date(input.ends_at);
    const validUntil = new Date(input.valid_until);
    const now = Date.now();
    if (!(end > start)) throw AppError.rule('End must be after start', [{ field: 'ends_at', issue: 'lte_start' }]);
    if (start.getTime() < now) throw AppError.rule('Event time is in the past', [{ field: 'starts_at', issue: 'past' }]);
    if (validUntil.getTime() <= now || validUntil.getTime() > now + RFQ_RULES.maxQuoteValidityDays * DAY) {
      throw AppError.rule(`Quote validity must be within ${RFQ_RULES.maxQuoteValidityDays} days`, [{ field: 'valid_until', issue: 'range' }]);
    }
    if (validUntil > start) throw AppError.rule('Quote must expire before the event starts', [{ field: 'valid_until', issue: 'after_event' }]);

    return this.prisma.$transaction(async (tx) => {
      const [rv] = await tx.$queryRaw<Array<{ status: string; rfq_status: RfqStatus; category_id: string }>>`
        SELECT v.status, r.status AS rfq_status, r.category_id FROM rfq_vendors v JOIN rfqs r ON r.id = v.rfq_id
         WHERE v.rfq_id = ${rfqId}::uuid AND v.vendor_id = ${ctx.vendorId}::uuid FOR UPDATE OF v`;
      if (!rv) throw AppError.notFound('Quote request');
      if (rv.rfq_status !== 'OPEN' || rv.status === 'DECLINED' || rv.status === 'CLOSED') throw AppError.conflict('INVALID_STATE_TRANSITION', 'This request is closed');
      const service = await tx.service.findFirst({
        where: { id: input.service_id, vendorId: ctx.vendorId, deletedAt: null, status: 'PUBLISHED', OR: [{ categoryId: rv.category_id }, { category: { parentId: rv.category_id } }] },
        select: { id: true },
      });
      if (!service) throw AppError.rule('Quote against one of your published listings in this category', [{ field: 'service_id', issue: 'not_eligible' }]);

      const last = await tx.rfqQuote.findFirst({ where: { rfqId, vendorId: ctx.vendorId }, orderBy: { version: 'desc' } });
      if (last?.status === 'SENT') await tx.rfqQuote.update({ where: { id: last.id }, data: { status: 'REVISED' } });
      const q = await tx.rfqQuote.create({
        data: {
          rfqId,
          vendorId: ctx.vendorId,
          version: (last?.version ?? 0) + 1,
          serviceId: service.id,
          lineItems: { lines: input.lines.map((l) => ({ name: l.name.trim(), qty: l.qty, unit_price_minor: l.unit_price_minor })), starts_at: start.toISOString(), ends_at: end.toISOString() },
          totalMinor: subtotal,
          validUntil,
          terms: input.terms?.trim() || null,
        },
      });
      await tx.rfqVendor.update({ where: { rfqId_vendorId: { rfqId, vendorId: ctx.vendorId } }, data: { status: 'QUOTED' } });
      await tx.outboxEvent.create({ data: { aggregate: 'rfq', aggregateId: rfqId, eventType: 'rfq.quoted', payload: { vendor_id: ctx.vendorId, amount_minor: Number(subtotal), revised: !!last } } });
      void user;
      return quoteView(q);
    });
  }

  async withdrawQuote(ctx: VendorContext, rfqId: string, quoteId: string) {
    const { count } = await this.prisma.rfqQuote.updateMany({ where: { id: quoteId, rfqId, vendorId: ctx.vendorId, status: 'SENT' }, data: { status: 'WITHDRAWN' } });
    if (!count) throw AppError.conflict('INVALID_STATE_TRANSITION', 'Only an open quote can be withdrawn');
    await this.prisma.rfqVendor.update({ where: { rfqId_vendorId: { rfqId, vendorId: ctx.vendorId } }, data: { status: 'SENT' } });
    return { id: quoteId, status: 'WITHDRAWN' as QuoteStatus };
  }

  async decline(ctx: VendorContext, rfqId: string, reason?: string) {
    const v = await this.prisma.rfqVendor.findUnique({ where: { rfqId_vendorId: { rfqId, vendorId: ctx.vendorId } }, include: { rfq: { select: { status: true } } } });
    if (!v) throw AppError.notFound('Quote request');
    if (v.rfq.status !== 'OPEN' || v.status === 'ACCEPTED') throw AppError.conflict('INVALID_STATE_TRANSITION', 'This request is closed');
    await this.prisma.$transaction([
      this.prisma.rfqVendor.update({ where: { rfqId_vendorId: { rfqId, vendorId: ctx.vendorId } }, data: { status: 'DECLINED' } }),
      this.prisma.rfqQuote.updateMany({ where: { rfqId, vendorId: ctx.vendorId, status: 'SENT' }, data: { status: 'WITHDRAWN' } }),
      this.prisma.outboxEvent.create({ data: { aggregate: 'rfq', aggregateId: rfqId, eventType: 'rfq.vendor_declined', payload: { vendor_id: ctx.vendorId, reason: reason ?? null } } }),
    ]);
    return { id: rfqId, my_status: 'DECLINED' };
  }

  /** Lazy expiry: RFQs past their window and quotes past validity (no scheduler needed for correctness). */
  async expireStale(now = new Date()) {
    await this.prisma.rfq.updateMany({ where: { status: 'OPEN', expiresAt: { lt: now } }, data: { status: 'EXPIRED' } });
    await this.prisma.rfqQuote.updateMany({ where: { status: 'SENT', validUntil: { lt: now } }, data: { status: 'EXPIRED' } });
  }
}

type PricedService = { advancePct: number; balanceDueDays: number; category: { gstRateBps: number; sacCode: string | null }; vendor: { gstin: string | null } };

/** Quote lines priced exactly like a normal booking: GST if the vendor is registered, platform fee + GST, advance/balance schedule. */
export function priceQuote(quoteId: string, items: { lines: QuoteLineInput[]; starts_at: string }, service: PricedService, now: Date) {
  return price({
    pkg: null,
    addons: items.lines.map((l, i) => ({ id: `${quoteId}:${i}`, name: l.name, priceModel: 'FLAT' as const, priceMinor: BigInt(l.unit_price_minor), maxQty: null, qty: l.qty })),
    gstBps: service.category.gstRateBps,
    sacCode: service.category.sacCode,
    vendorGstRegistered: !!service.vendor.gstin,
    feeMinor: BigInt(BUSINESS_DEFAULTS.convenienceFeeMinor),
    feeGstBps: BUSINESS_DEFAULTS.platformGstBps,
    advancePct: service.advancePct,
    balanceDueDays: service.balanceDueDays,
    eventStart: new Date(items.starts_at),
    now,
  });
}

function ymd(d: Date): string {
  return new Date(d.getTime() + 5.5 * 3_600_000).toISOString().slice(0, 10);
}

function firstName(name: string | null): string {
  return name?.split(/\s+/)[0] ?? 'Customer';
}

function rfqView(r: { id: string; status: RfqStatus; brief: string; budgetMinor: bigint | null; neededOn: Date; expiresAt: Date; createdAt: Date; eventId: string | null; category: { name: unknown } }) {
  return {
    id: r.id, status: r.status, category: t(r.category.name, 'en'), brief: r.brief, budget: money(r.budgetMinor), needed_on: ymd(r.neededOn),
    event_id: r.eventId, expires_at: r.expiresAt, created_at: r.createdAt,
  };
}

export function quoteView(q: { id: string; version: number; serviceId: string | null; lineItems: unknown; totalMinor: bigint; validUntil: Date; terms: string | null; status: QuoteStatus; createdAt: Date }) {
  const li = q.lineItems as { lines?: QuoteLineInput[]; starts_at?: string; ends_at?: string };
  return {
    id: q.id,
    version: q.version,
    service_id: q.serviceId,
    lines: (li.lines ?? []).map((l) => ({ name: l.name, qty: l.qty, unit_price: money(l.unit_price_minor), amount: money(BigInt(l.unit_price_minor) * BigInt(l.qty)) })),
    starts_at: li.starts_at ?? null,
    ends_at: li.ends_at ?? null,
    subtotal: money(q.totalMinor), // before GST and platform fee; the customer sees the full price when accepting
    valid_until: q.validUntil,
    terms: q.terms,
    status: q.status,
    created_at: q.createdAt,
  };
}
