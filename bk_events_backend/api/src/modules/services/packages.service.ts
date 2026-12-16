import { Injectable } from '@nestjs/common';
import { BUSINESS_DEFAULTS, money } from '../../common/business-defaults.js';
import { AppError } from '../../common/errors/app-error.js';
import { AuditService } from '../../infra/audit/audit.service.js';
import { PrismaService } from '../../infra/prisma/prisma.service.js';
import { Prisma } from '../../generated/prisma/client.js';
import type { PriceModel } from '../../generated/prisma/enums.js';
import type { AuthUser } from '../auth/auth.types.js';
import { CategorySchemaService } from '../categories/category-schema.service.js';
import type { VendorContext } from '../vendors/vendor-access.js';
import { validateTiers, type PolicyTier } from './service-rules.js';
import { VendorServicesService, packageView } from './vendor-services.service.js';

export interface PackageItemInput {
  name: Record<string, string>;
  course?: string | null;
  is_veg?: boolean | null;
  quantity?: string | null;
  menu_item_id?: string | null;
}

export interface PackageInput {
  name: Record<string, string>;
  description?: Record<string, string> | null;
  price_model: PriceModel;
  price_minor: number;
  min_qty?: number;
  max_qty?: number | null;
  included_hours?: number | null;
  attributes?: Record<string, unknown>;
  is_active?: boolean;
  sort?: number;
  items?: PackageItemInput[];
}

export interface AddonInput {
  name: Record<string, string>;
  price_model: PriceModel;
  price_minor: number;
  max_qty?: number | null;
  is_active?: boolean;
}

export interface MenuItemInput {
  name: Record<string, string>;
  course: string;
  cuisine?: string | null;
  is_veg: boolean;
  image_url?: string | null;
  extra_price_minor?: number | null;
}

export interface PolicyInput {
  name: string;
  tiers: PolicyTier[];
  vendor_cancel_penalty_pct?: number;
  notes?: Record<string, string> | null;
}

const nullableJson = (v: unknown) => (v === null ? Prisma.DbNull : (v as Prisma.InputJsonValue | undefined));

/** Packages, add-ons, menu catalogue and cancellation policies (docs/04 B3–B4). */
@Injectable()
export class PackagesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly services: VendorServicesService,
    private readonly schemas: CategorySchemaService,
    private readonly audit: AuditService,
  ) {}

  // ── Packages ──
  async createPackage(user: AuthUser, ctx: VendorContext, serviceId: string, input: PackageInput) {
    const s = await this.services.editable(ctx, serviceId);
    await this.checkPackage(ctx, s.categoryId, input, s.status === 'DRAFT' || s.status === 'REJECTED');
    const count = await this.prisma.servicePackage.count({ where: { serviceId, deletedAt: null } });
    if (count >= BUSINESS_DEFAULTS.maxPackagesPerService) throw AppError.rule(`At most ${BUSINESS_DEFAULTS.maxPackagesPerService} packages`);

    const pkg = await this.prisma.servicePackage.create({
      data: {
        serviceId,
        ...this.packageData(input),
        items: input.items ? { create: input.items.map((it, sort) => itemData(it, sort)) } : undefined,
      },
      include: { items: true },
    });
    await this.services.refreshPriceFrom(serviceId);
    await this.audit.record(user, 'package.create', 'service', serviceId, { after: { package: pkg.id, price_minor: input.price_minor } });
    return packageView(pkg);
  }

  /** Price edits apply to new bookings only: bookings keep a price snapshot (docs/07 §11.7). */
  async updatePackage(user: AuthUser, ctx: VendorContext, serviceId: string, packageId: string, input: Partial<PackageInput>) {
    const s = await this.services.editable(ctx, serviceId);
    const before = await this.prisma.servicePackage.findFirst({ where: { id: packageId, serviceId, deletedAt: null } });
    if (!before) throw AppError.notFound('Package');
    await this.checkPackage(ctx, s.categoryId, { ...input, price_model: input.price_model ?? before.priceModel }, s.status === 'DRAFT' || s.status === 'REJECTED');
    const minQty = input.min_qty ?? before.minQty;
    const maxQty = input.max_qty === undefined ? before.maxQty : input.max_qty;
    if (maxQty != null && maxQty < minQty) throw AppError.rule('max_qty must be ≥ min_qty', [{ field: 'max_qty', issue: 'lt_min' }]);

    const pkg = await this.prisma.$transaction(async (tx) => {
      if (input.items) {
        await tx.packageItem.deleteMany({ where: { packageId } });
        await tx.packageItem.createMany({ data: input.items.map((it, sort) => ({ packageId, ...itemData(it, sort) })) });
      }
      return tx.servicePackage.update({ where: { id: packageId }, data: this.packageData(input), include: { items: { orderBy: { sort: 'asc' } } } });
    });
    await this.services.refreshPriceFrom(serviceId);
    await this.audit.record(user, 'package.update', 'service', serviceId, {
      before: { package: packageId, price_minor: before.priceMinor },
      after: { package: packageId, ...input },
    });
    return packageView(pkg);
  }

  async removePackage(user: AuthUser, ctx: VendorContext, serviceId: string, packageId: string) {
    await this.services.editable(ctx, serviceId);
    const { count } = await this.prisma.servicePackage.updateMany({
      where: { id: packageId, serviceId, deletedAt: null },
      data: { deletedAt: new Date(), isActive: false },
    });
    if (!count) throw AppError.notFound('Package');
    await this.services.refreshPriceFrom(serviceId);
    await this.audit.record(user, 'package.delete', 'service', serviceId, { before: { package: packageId } });
  }

  // ── Add-ons ──
  async createAddon(user: AuthUser, ctx: VendorContext, serviceId: string, input: AddonInput) {
    const s = await this.services.editable(ctx, serviceId);
    await this.assertPriceModel(s.categoryId, input.price_model);
    const count = await this.prisma.serviceAddon.count({ where: { serviceId, deletedAt: null } });
    if (count >= BUSINESS_DEFAULTS.maxAddonsPerService) throw AppError.rule(`At most ${BUSINESS_DEFAULTS.maxAddonsPerService} add-ons`);
    const a = await this.prisma.serviceAddon.create({
      data: { serviceId, name: input.name, priceModel: input.price_model, priceMinor: BigInt(input.price_minor), maxQty: input.max_qty, isActive: input.is_active },
    });
    await this.audit.record(user, 'addon.create', 'service', serviceId, { after: { addon: a.id } });
    return addonView(a);
  }

  async updateAddon(user: AuthUser, ctx: VendorContext, serviceId: string, addonId: string, input: Partial<AddonInput>) {
    const s = await this.services.editable(ctx, serviceId);
    if (input.price_model) await this.assertPriceModel(s.categoryId, input.price_model);
    const exists = await this.prisma.serviceAddon.findFirst({ where: { id: addonId, serviceId, deletedAt: null } });
    if (!exists) throw AppError.notFound('Add-on');
    const a = await this.prisma.serviceAddon.update({
      where: { id: addonId },
      data: {
        name: input.name,
        priceModel: input.price_model,
        priceMinor: input.price_minor === undefined ? undefined : BigInt(input.price_minor),
        maxQty: input.max_qty,
        isActive: input.is_active,
      },
    });
    await this.audit.record(user, 'addon.update', 'service', serviceId, { after: { addon: addonId, ...input } });
    return addonView(a);
  }

  async removeAddon(user: AuthUser, ctx: VendorContext, serviceId: string, addonId: string) {
    await this.services.editable(ctx, serviceId);
    const { count } = await this.prisma.serviceAddon.updateMany({ where: { id: addonId, serviceId, deletedAt: null }, data: { deletedAt: new Date(), isActive: false } });
    if (!count) throw AppError.notFound('Add-on');
    await this.audit.record(user, 'addon.delete', 'service', serviceId, { before: { addon: addonId } });
  }

  // ── Menu catalogue (catering) ──
  async listMenu(ctx: VendorContext) {
    const rows = await this.prisma.menuItem.findMany({ where: { vendorId: ctx.vendorId, deletedAt: null }, orderBy: [{ course: 'asc' }, { createdAt: 'asc' }] });
    return rows.map(menuView);
  }

  async createMenuItem(ctx: VendorContext, input: MenuItemInput) {
    const m = await this.prisma.menuItem.create({ data: { vendorId: ctx.vendorId, ...menuData(input) } });
    return menuView(m);
  }

  async updateMenuItem(ctx: VendorContext, id: string, input: Partial<MenuItemInput>) {
    const { count } = await this.prisma.menuItem.updateMany({ where: { id, vendorId: ctx.vendorId, deletedAt: null }, data: menuData(input) });
    if (!count) throw AppError.notFound('Menu item');
    return menuView(await this.prisma.menuItem.findUniqueOrThrow({ where: { id } }));
  }

  async removeMenuItem(ctx: VendorContext, id: string) {
    const { count } = await this.prisma.menuItem.updateMany({ where: { id, vendorId: ctx.vendorId, deletedAt: null }, data: { deletedAt: new Date() } });
    if (!count) throw AppError.notFound('Menu item');
  }

  // ── Cancellation policies ──
  /** Vendor's own policies plus platform templates (vendor_id NULL). */
  async listPolicies(ctx: VendorContext) {
    const rows = await this.prisma.cancellationPolicy.findMany({
      where: { OR: [{ vendorId: ctx.vendorId }, { vendorId: null }] },
      orderBy: [{ vendorId: 'asc' }, { name: 'asc' }],
    });
    return rows.map((p) => ({ id: p.id, name: p.name, tiers: p.tiers, vendor_cancel_penalty_pct: p.vendorCancelPenaltyPct, notes: p.notes, is_template: p.vendorId === null }));
  }

  async createPolicy(user: AuthUser, ctx: VendorContext, input: PolicyInput) {
    const tiers = validateTiers(input.tiers);
    const p = await this.prisma.cancellationPolicy.create({
      data: {
        vendorId: ctx.vendorId,
        name: input.name,
        tiers: tiers as unknown as Prisma.InputJsonValue,
        vendorCancelPenaltyPct: input.vendor_cancel_penalty_pct,
        notes: nullableJson(input.notes),
      },
    });
    await this.audit.record(user, 'cancellation_policy.create', 'cancellation_policy', p.id, { after: input });
    return { id: p.id, name: p.name, tiers };
  }

  /**
   * Existing bookings keep their policy snapshot, so edits are safe; still, the change is audited
   * because customers compare policies before booking.
   */
  async updatePolicy(user: AuthUser, ctx: VendorContext, id: string, input: Partial<PolicyInput>) {
    const before = await this.prisma.cancellationPolicy.findFirst({ where: { id, vendorId: ctx.vendorId } });
    if (!before) throw AppError.notFound('Cancellation policy'); // templates are read-only for vendors
    const tiers = input.tiers ? validateTiers(input.tiers) : undefined;
    const p = await this.prisma.cancellationPolicy.update({
      where: { id },
      data: {
        name: input.name,
        tiers: tiers as unknown as Prisma.InputJsonValue | undefined,
        vendorCancelPenaltyPct: input.vendor_cancel_penalty_pct,
        notes: nullableJson(input.notes),
      },
    });
    await this.audit.record(user, 'cancellation_policy.update', 'cancellation_policy', id, { before: { tiers: before.tiers }, after: input });
    return { id: p.id, name: p.name, tiers: p.tiers };
  }

  // ── internals ──
  private async checkPackage(ctx: VendorContext, categoryId: string, input: Partial<PackageInput>, draft: boolean) {
    if (input.price_model) await this.assertPriceModel(categoryId, input.price_model);
    if (input.attributes !== undefined) await this.schemas.validate(categoryId, 'PACKAGE', input.attributes, { draft });
    if (input.min_qty != null && input.max_qty != null && input.max_qty < input.min_qty) {
      throw AppError.rule('max_qty must be ≥ min_qty', [{ field: 'max_qty', issue: 'lt_min' }]);
    }
    const menuIds = (input.items ?? []).map((i) => i.menu_item_id).filter((x): x is string => !!x);
    if (menuIds.length) {
      const own = await this.prisma.menuItem.count({ where: { id: { in: menuIds }, vendorId: ctx.vendorId, deletedAt: null } });
      if (own !== new Set(menuIds).size) throw AppError.rule('Unknown menu item', [{ field: 'items', issue: 'menu_item_not_found' }]);
    }
  }

  private async assertPriceModel(categoryId: string, model: PriceModel) {
    const cat = await this.prisma.category.findUniqueOrThrow({ where: { id: categoryId }, select: { allowedPriceModels: true } });
    if (!cat.allowedPriceModels.includes(model)) {
      throw AppError.rule(`Price model ${model} is not allowed in this category`, [{ field: 'price_model', issue: `allowed: ${cat.allowedPriceModels.join(', ')}` }]);
    }
  }

  private packageData(input: Partial<PackageInput>) {
    return {
      name: input.name as Prisma.InputJsonValue,
      description: nullableJson(input.description),
      priceModel: input.price_model as PriceModel,
      priceMinor: input.price_minor === undefined ? (undefined as unknown as bigint) : BigInt(input.price_minor),
      minQty: input.min_qty,
      maxQty: input.max_qty,
      includedHours: input.included_hours,
      attributes: input.attributes as Prisma.InputJsonValue | undefined,
      isActive: input.is_active,
      sort: input.sort,
    };
  }
}

function itemData(it: PackageItemInput, sort: number) {
  return { name: it.name, course: it.course ?? null, isVeg: it.is_veg ?? null, quantity: it.quantity ?? null, menuItemId: it.menu_item_id ?? null, sort };
}

function menuData(input: Partial<MenuItemInput>) {
  return {
    name: input.name,
    course: input.course,
    cuisine: input.cuisine,
    isVeg: input.is_veg,
    imageUrl: input.image_url,
    extraPriceMinor: input.extra_price_minor === undefined || input.extra_price_minor === null ? input.extra_price_minor : BigInt(input.extra_price_minor),
  } as Omit<Prisma.MenuItemUncheckedCreateInput, 'vendorId'>;
}

function menuView(m: { id: string; name: unknown; course: string; cuisine: string | null; isVeg: boolean; imageUrl: string | null; extraPriceMinor: bigint | null }) {
  return { id: m.id, name: m.name, course: m.course, cuisine: m.cuisine, is_veg: m.isVeg, image_url: m.imageUrl, extra_price: money(m.extraPriceMinor) };
}

function addonView(a: { id: string; name: unknown; priceModel: string; priceMinor: bigint; maxQty: number | null; isActive: boolean }) {
  return { id: a.id, name: a.name, price_model: a.priceModel, price: money(a.priceMinor), max_qty: a.maxQty, is_active: a.isActive };
}
