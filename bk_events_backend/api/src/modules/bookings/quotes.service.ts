import { Injectable } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { BUSINESS_DEFAULTS, money } from '../../common/business-defaults.js';
import { AppError } from '../../common/errors/app-error.js';
import { t } from '../../common/i18n.js';
import { PrismaService } from '../../infra/prisma/prisma.service.js';
import type { Prisma } from '../../generated/prisma/client.js';
import { AvailabilityService, type AvailabilityRequest, type Plan } from '../availability/availability.service.js';
import { applyDiscount, payVendorDirectly, price, serializeBreakdown, type PriceBreakdown } from './pricing.js';
import { CouponsService } from '../payments/coupons.service.js';
import { PlatformSettingsService } from '../settings/settings.module.js';

export interface QuoteRequest extends AvailabilityRequest {
  package_id?: string;
  addons?: Array<{ id: string; qty: number }>;
  est_km?: number;
  coupon_code?: string;
}

/**
 * Server-side quote = availability + price snapshot, valid 10 minutes (docs/07 §11.7).
 * A booking must reference a live quote, so the price the customer saw is the price charged.
 */
@Injectable()
export class QuotesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly availability: AvailabilityService,
    private readonly coupons: CouponsService,
    private readonly settings: PlatformSettingsService,
  ) {}

  /** `opts.offline`: vendor's own walk-in booking — service must belong to `opts.vendorId`; shown without the platform fee. */
  async create(customerId: string, req: QuoteRequest, opts: { vendorId?: string; offline?: boolean } = {}) {
    const plan = await this.availability.plan(req);
    if (opts.vendorId && plan.vendorId !== opts.vendorId) throw AppError.notFound('Service');
    const conflicts = await this.availability.conflictsFor(plan);
    if (conflicts.length) throw AppError.conflict('SLOT_UNAVAILABLE', 'Not available for the selected date/time');
    const direct = opts.offline || !(await this.settings.onlinePaymentsEnabled());
    // Coupons are funded by the platform out of the online payment, so they need one.
    if (direct && !opts.offline && req.coupon_code) throw AppError.rule('Coupons are not available right now', [{ field: 'coupon_code', issue: 'online_payment_off' }]);
    const priced = await this.priceFor(plan, req, new Date(), opts.offline ? undefined : customerId);
    const breakdown = direct ? payVendorDirectly(priced) : priced;

    const request = { ...req } as Record<string, unknown>;
    const snapshot = serializeBreakdown(breakdown);
    const q = await this.prisma.priceQuote.create({
      data: {
        customerId,
        serviceId: req.service_id,
        packageId: req.package_id ?? null,
        request: request as Prisma.InputJsonValue,
        breakdown: snapshot as Prisma.InputJsonValue,
        totalMinor: breakdown.total_minor,
        hash: createHash('sha256').update(JSON.stringify({ request, snapshot })).digest('hex'),
        expiresAt: new Date(Date.now() + BUSINESS_DEFAULTS.quoteTtlMin * 60_000),
      },
    });
    return quoteView(q.id, q.expiresAt, plan, breakdown);
  }

  /** Prices a plan using the service's current packages, add-ons, tax and booking terms. */
  async priceFor(plan: Plan, req: QuoteRequest, now: Date, customerId?: string): Promise<PriceBreakdown> {
    const s = await this.prisma.service.findUniqueOrThrow({
      where: { id: plan.serviceId },
      include: {
        category: { select: { gstRateBps: true, sacCode: true, parentId: true } },
        vendor: { select: { gstin: true } },
        packages: { where: { deletedAt: null, isActive: true } },
        addons: { where: { deletedAt: null, isActive: true } },
      },
    });
    const pkg = req.package_id ? s.packages.find((p) => p.id === req.package_id) : undefined;
    if (req.package_id && !pkg) throw AppError.rule('Unknown package', [{ field: 'package_id', issue: 'not_found' }]);
    if (!req.package_id && !plan.slot?.priceMinor && s.packages.length) throw AppError.rule('Choose a package', [{ field: 'package_id', issue: 'required' }]);
    const addons = (req.addons ?? []).map((a) => {
      const row = s.addons.find((x) => x.id === a.id);
      if (!row) throw AppError.rule('Unknown add-on', [{ field: `addons.${a.id}`, issue: 'not_found' }]);
      return { id: row.id, name: t(row.name, 'en') ?? 'Add-on', priceModel: row.priceModel, priceMinor: row.priceMinor, maxQty: row.maxQty, qty: a.qty };
    });
    const hours = (plan.end.getTime() - plan.start.getTime()) / 3_600_000;
    const nights = plan.model === 'ROOM_INVENTORY' ? (plan.quantity[0]?.dates.length ?? 0) : undefined;

    const base = price({
      slot: plan.slot ? { name: (t(plan.slot.name, 'en') ?? 'Slot') + ` (${plan.slot.key})`, priceMinor: plan.slot.priceMinor } : null,
      pkg: pkg
        ? { id: pkg.id, name: t(pkg.name, 'en') ?? 'Package', priceModel: pkg.priceModel, priceMinor: pkg.priceMinor, minQty: pkg.minQty, maxQty: pkg.maxQty, includedHours: pkg.includedHours === null ? null : Number(pkg.includedHours) }
        : null,
      addons,
      guests: req.guests,
      hours: plan.model === 'TEAM' || plan.model === 'VEHICLE' ? hours : undefined,
      days: plan.model === 'CAPACITY' || plan.model === 'SLOT' ? 1 : undefined,
      nights,
      units: req.qty,
      estKm: req.est_km,
      gstBps: s.category.gstRateBps,
      sacCode: s.category.sacCode,
      vendorGstRegistered: !!s.vendor.gstin,
      feeMinor: BigInt(BUSINESS_DEFAULTS.convenienceFeeMinor),
      feeGstBps: BUSINESS_DEFAULTS.platformGstBps,
      advancePct: s.advancePct,
      balanceDueDays: s.balanceDueDays,
      eventStart: plan.start,
      now,
    });
    if (!req.coupon_code || !customerId) return base;
    // Platform-funded coupon: vendor's price and commission base unchanged (docs/13 §18.4).
    const c = await this.coupons.evaluate(req.coupon_code, customerId, {
      serviceId: s.id,
      categoryId: s.categoryId,
      parentCategoryId: s.category.parentId,
      cityId: s.cityId,
      serviceTotalMinor: base.subtotal_minor + base.tax_minor,
    });
    return applyDiscount(base, c.discountMinor, c.label);
  }
}

export function quoteView(id: string, expiresAt: Date, plan: Plan, b: PriceBreakdown) {
  return {
    quote_id: id,
    expires_at: expiresAt,
    available: true,
    starts_at: plan.start,
    ends_at: plan.end,
    slot: plan.slot ? { key: plan.slot.key, name: plan.slot.name } : null,
    lines: b.lines.map((l) => ({ type: l.type, name: l.name, qty: l.qty, unit_price: money(l.unit_price_minor), amount: money(l.amount_minor), tax_rate_bps: l.tax_rate_bps, tax: money(l.tax_minor) })),
    subtotal: money(b.subtotal_minor),
    tax: money(b.tax_minor),
    fee: money(b.fee_minor),
    discount: money(b.discount_minor),
    total: money(b.total_minor),
    /** false = the customer pays the vendor directly and the vendor's acceptance confirms the booking. */
    online_payment: !b.payment_offline,
    schedule: b.schedule.map((s) => ({ kind: s.kind, amount: money(s.amount_minor), due_at: s.due_at ?? 'on_acceptance' })),
  };
}
