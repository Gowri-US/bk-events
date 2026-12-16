import { Injectable } from '@nestjs/common';
import { AppError } from '../../common/errors/app-error.js';
import { isUniqueViolation } from '../../common/errors/prisma-errors.js';
import { AuditService } from '../../infra/audit/audit.service.js';
import { PrismaService } from '../../infra/prisma/prisma.service.js';
import { Prisma } from '../../generated/prisma/client.js';
import type { AttrTarget, AttrType, BookingModel, DocType, PriceModel } from '../../generated/prisma/enums.js';
import type { AuthUser } from '../auth/auth.types.js';
import { optionValues, type AttrOption } from './attribute-schema.js';
import { CategorySchemaService } from './category-schema.service.js';

export interface CategoryInput {
  parent_id?: string | null;
  slug: string;
  name: Record<string, string>;
  description?: Record<string, string> | null;
  icon_url?: string | null;
  image_url?: string | null;
  booking_model: BookingModel;
  allowed_price_models: PriceModel[];
  default_commission_bps?: number;
  sac_code?: string | null;
  gst_rate_bps?: number;
  instant_book_allowed?: boolean;
  required_doc_types?: DocType[];
  sort?: number;
  is_active?: boolean;
}

export interface AttributeInput {
  key: string;
  label: Record<string, string>;
  data_type: AttrType;
  applies_to: AttrTarget;
  unit?: string | null;
  options?: AttrOption[] | null;
  is_required?: boolean;
  is_filterable?: boolean;
  show_on_card?: boolean;
  validation?: Record<string, unknown> | null;
  group_name?: string | null;
  sort?: number;
}

export interface RangeInput {
  label: Record<string, string>;
  min_guests: number;
  max_guests?: number | null;
  sort?: number;
}

export interface EventTypeInput {
  key: string;
  name: Record<string, string>;
  icon_url?: string | null;
  budget_template?: Record<string, number> | null;
  checklist_template?: unknown[] | null;
  sort?: number;
  is_active?: boolean;
}

const LIVE_SERVICE = { deletedAt: null, status: { notIn: ['REMOVED' as const] } };
const json = (v: unknown) => (v === null ? Prisma.DbNull : (v as Prisma.InputJsonValue | undefined));

/**
 * Admin catalogue management (docs/05 C4). Rules that protect existing data:
 * - two levels only (main → sub); booking model locked once services exist;
 * - no deactivation/deletion while services depend on the category;
 * - attribute key/type/target immutable; attributes are deprecated, never deleted; SELECT options only grow.
 */
@Injectable()
export class AdminCategoriesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly schemas: CategorySchemaService,
    private readonly audit: AuditService,
  ) {}

  // ── Categories ──
  list() {
    return this.prisma.category.findMany({
      where: { deletedAt: null },
      orderBy: [{ sort: 'asc' }, { slug: 'asc' }],
      include: { capacityRanges: { orderBy: [{ sort: 'asc' }, { minGuests: 'asc' }] }, _count: { select: { services: { where: LIVE_SERVICE }, attributes: true, children: true } } },
    });
  }

  async create(actor: AuthUser, input: CategoryInput) {
    if (input.parent_id) await this.assertRoot(input.parent_id);
    const row = await this.uniqueSlug(() =>
      this.prisma.category.create({
        data: {
          parentId: input.parent_id ?? null,
          slug: input.slug,
          name: input.name,
          description: json(input.description),
          iconUrl: input.icon_url,
          imageUrl: input.image_url,
          bookingModel: input.booking_model,
          allowedPriceModels: input.allowed_price_models,
          defaultCommissionBps: input.default_commission_bps,
          sacCode: input.sac_code,
          gstRateBps: input.gst_rate_bps,
          instantBookAllowed: input.instant_book_allowed,
          requiredDocTypes: input.required_doc_types,
          sort: input.sort,
          isActive: input.is_active,
        },
      }),
    );
    await this.audit.record(actor, 'category.create', 'category', row.id, { after: row });
    return row;
  }

  async update(actor: AuthUser, id: string, input: Partial<CategoryInput>, canChangeBookingModel: boolean) {
    const before = await this.get(id);

    if (input.booking_model && input.booking_model !== before.bookingModel) {
      if (!canChangeBookingModel) throw AppError.rule('Changing the booking model needs the category:booking_model permission');
      const services = await this.prisma.service.count({ where: { categoryId: id, deletedAt: null } });
      if (services > 0) throw AppError.conflict('IN_USE', `Booking model is locked: ${services} service(s) use this category`);
    }
    if (input.parent_id !== undefined && input.parent_id !== before.parentId) {
      if (input.parent_id === id) throw AppError.rule('A category cannot be its own parent');
      if (input.parent_id) {
        await this.assertRoot(input.parent_id);
        const children = await this.prisma.category.count({ where: { parentId: id, deletedAt: null } });
        if (children > 0) throw AppError.rule('A category with subcategories cannot become a subcategory');
      }
    }
    if (input.is_active === false && before.isActive) await this.assertNoPublishedServices(id, 'deactivate');

    const after = await this.uniqueSlug(() =>
      this.prisma.category.update({
        where: { id },
        data: {
          parentId: input.parent_id,
          slug: input.slug,
          name: input.name,
          description: json(input.description),
          iconUrl: input.icon_url,
          imageUrl: input.image_url,
          bookingModel: input.booking_model,
          allowedPriceModels: input.allowed_price_models,
          defaultCommissionBps: input.default_commission_bps,
          sacCode: input.sac_code,
          gstRateBps: input.gst_rate_bps,
          instantBookAllowed: input.instant_book_allowed,
          requiredDocTypes: input.required_doc_types,
          sort: input.sort,
          isActive: input.is_active,
        },
      }),
    );
    if (input.parent_id !== undefined) this.schemas.invalidate(); // inherited attributes changed
    await this.audit.record(actor, 'category.update', 'category', id, { before, after });
    return after;
  }

  async remove(actor: AuthUser, id: string) {
    const before = await this.get(id);
    const [services, children] = await Promise.all([
      this.prisma.service.count({ where: { categoryId: id, deletedAt: null } }),
      this.prisma.category.count({ where: { parentId: id, deletedAt: null } }),
    ]);
    if (services || children) {
      throw AppError.conflict('IN_USE', `Category has ${services} service(s) and ${children} subcategor(ies); deactivate or move them first`);
    }
    // Free the slug for reuse while keeping the row for history.
    await this.prisma.category.update({
      where: { id },
      data: { deletedAt: new Date(), isActive: false, slug: `${before.slug}--deleted-${Date.now()}`.slice(0, 80) },
    });
    this.schemas.invalidate();
    await this.audit.record(actor, 'category.delete', 'category', id, { before });
  }

  // ── Attributes ──
  async createAttribute(actor: AuthUser, categoryId: string, input: AttributeInput) {
    const cat = await this.get(categoryId);
    validateAttributeShape(input.data_type, input.options);
    // A key must be unique across the inherited set (parent + all its subcategories) for the same target.
    const familyIds = cat.parentId
      ? [cat.parentId, categoryId]
      : [categoryId, ...(await this.prisma.category.findMany({ where: { parentId: categoryId }, select: { id: true } })).map((c) => c.id)];
    const clash = await this.prisma.categoryAttribute.findFirst({
      where: { categoryId: { in: familyIds }, appliesTo: input.applies_to, key: input.key },
    });
    if (clash) throw AppError.conflict('IN_USE', `Attribute "${input.key}" already exists in this category family`);

    const row = await this.prisma.categoryAttribute.create({
      data: {
        categoryId,
        key: input.key,
        label: input.label,
        dataType: input.data_type,
        appliesTo: input.applies_to,
        unit: input.unit,
        options: json(input.options),
        isRequired: input.is_required,
        isFilterable: input.is_filterable,
        showOnCard: input.show_on_card,
        validation: json(input.validation),
        groupName: input.group_name,
        sort: input.sort,
      },
    });
    this.schemas.invalidate();
    await this.audit.record(actor, 'category_attribute.create', 'category_attribute', row.id, { after: row });
    return row;
  }

  /** key, data_type and applies_to can't change: stored values depend on them. */
  async updateAttribute(actor: AuthUser, categoryId: string, attrId: string, input: Partial<Omit<AttributeInput, 'key' | 'data_type' | 'applies_to'>>) {
    const before = await this.getAttribute(categoryId, attrId);
    if (input.options !== undefined) {
      validateAttributeShape(before.dataType, input.options);
      const removed = optionValues(before.options).filter((v) => !optionValues(input.options).includes(v));
      if (removed.length) {
        throw AppError.conflict('IN_USE', `Options can only be added or relabelled; removing ${removed.join(', ')} would invalidate saved listings`);
      }
    }
    const after = await this.prisma.categoryAttribute.update({
      where: { id: attrId },
      data: {
        label: input.label,
        unit: input.unit,
        options: json(input.options),
        isRequired: input.is_required,
        isFilterable: input.is_filterable,
        showOnCard: input.show_on_card,
        validation: json(input.validation),
        groupName: input.group_name,
        sort: input.sort,
      },
    });
    this.schemas.invalidate();
    await this.audit.record(actor, 'category_attribute.update', 'category_attribute', attrId, { before, after });
    return after;
  }

  /** Deprecate instead of delete: hidden from forms/filters, existing values stay valid. */
  async deprecateAttribute(actor: AuthUser, categoryId: string, attrId: string, deprecated = true) {
    const before = await this.getAttribute(categoryId, attrId);
    const after = await this.prisma.categoryAttribute.update({ where: { id: attrId }, data: { isDeprecated: deprecated } });
    this.schemas.invalidate();
    await this.audit.record(actor, deprecated ? 'category_attribute.deprecate' : 'category_attribute.restore', 'category_attribute', attrId, { before, after });
    return after;
  }

  // ── Capacity ranges ──
  async createRange(actor: AuthUser, categoryId: string, input: RangeInput) {
    await this.get(categoryId);
    assertRange(input.min_guests, input.max_guests);
    const row = await this.prisma.capacityRange.create({
      data: { categoryId, label: input.label, minGuests: input.min_guests, maxGuests: input.max_guests ?? null, sort: input.sort },
    });
    await this.audit.record(actor, 'capacity_range.create', 'capacity_range', row.id, { after: row });
    return row;
  }

  async updateRange(actor: AuthUser, categoryId: string, id: string, input: Partial<RangeInput>) {
    const before = await this.prisma.capacityRange.findFirst({ where: { id, categoryId } });
    if (!before) throw AppError.notFound('Capacity range');
    assertRange(input.min_guests ?? before.minGuests, input.max_guests === undefined ? before.maxGuests : input.max_guests);
    const after = await this.prisma.capacityRange.update({
      where: { id },
      data: { label: input.label, minGuests: input.min_guests, maxGuests: input.max_guests, sort: input.sort },
    });
    await this.audit.record(actor, 'capacity_range.update', 'capacity_range', id, { before, after });
    return after;
  }

  async removeRange(actor: AuthUser, categoryId: string, id: string) {
    const { count } = await this.prisma.capacityRange.deleteMany({ where: { id, categoryId } });
    if (!count) throw AppError.notFound('Capacity range');
    await this.audit.record(actor, 'capacity_range.delete', 'capacity_range', id);
  }

  // ── Event types ──
  listEventTypes() {
    return this.prisma.eventType.findMany({ orderBy: { sort: 'asc' } });
  }

  async createEventType(actor: AuthUser, input: EventTypeInput) {
    const row = await this.uniqueSlug(() =>
      this.prisma.eventType.create({
        data: {
          key: input.key,
          name: input.name,
          iconUrl: input.icon_url,
          budgetTemplate: json(input.budget_template),
          checklistTemplate: json(input.checklist_template),
          sort: input.sort,
          isActive: input.is_active,
        },
      }),
    );
    await this.audit.record(actor, 'event_type.create', 'event_type', row.id, { after: row });
    return row;
  }

  async updateEventType(actor: AuthUser, id: string, input: Partial<Omit<EventTypeInput, 'key'>>) {
    const before = await this.prisma.eventType.findUnique({ where: { id } });
    if (!before) throw AppError.notFound('Event type');
    const after = await this.prisma.eventType.update({
      where: { id },
      data: {
        name: input.name,
        iconUrl: input.icon_url,
        budgetTemplate: json(input.budget_template),
        checklistTemplate: json(input.checklist_template),
        sort: input.sort,
        isActive: input.is_active,
      },
    });
    await this.audit.record(actor, 'event_type.update', 'event_type', id, { before, after });
    return after;
  }

  // ── internals ──
  private async get(id: string) {
    const c = await this.prisma.category.findFirst({ where: { id, deletedAt: null } });
    if (!c) throw AppError.notFound('Category');
    return c;
  }

  private async getAttribute(categoryId: string, attrId: string) {
    const a = await this.prisma.categoryAttribute.findFirst({ where: { id: attrId, categoryId } });
    if (!a) throw AppError.notFound('Attribute');
    return a;
  }

  private async assertRoot(parentId: string) {
    const parent = await this.prisma.category.findFirst({ where: { id: parentId, deletedAt: null }, select: { parentId: true } });
    if (!parent) throw AppError.rule('Parent category not found', [{ field: 'parent_id', issue: 'not_found' }]);
    if (parent.parentId) throw AppError.rule('Only two levels are supported (main → sub)', [{ field: 'parent_id', issue: 'not_a_main_category' }]);
  }

  private async assertNoPublishedServices(id: string, what: string) {
    const published = await this.prisma.service.count({
      where: { deletedAt: null, status: 'PUBLISHED', OR: [{ categoryId: id }, { category: { parentId: id } }] },
    });
    if (published > 0) {
      throw AppError.conflict('IN_USE', `Cannot ${what}: ${published} published service(s) are listed here. Hide or move them first.`);
    }
  }

  private async uniqueSlug<T>(fn: () => Promise<T>): Promise<T> {
    try {
      return await fn();
    } catch (e) {
      if (isUniqueViolation(e)) throw AppError.conflict('SLUG_TAKEN', 'This slug/key is already used');
      throw e;
    }
  }
}

function validateAttributeShape(type: AttrType, options: AttrOption[] | null | undefined) {
  const needsOptions = type === 'SELECT' || type === 'MULTISELECT';
  if (needsOptions && !options?.length) throw AppError.rule('SELECT/MULTISELECT attributes need at least one option', [{ field: 'options', issue: 'required' }]);
  if (!needsOptions && options?.length) throw AppError.rule('Only SELECT/MULTISELECT attributes take options', [{ field: 'options', issue: 'not_allowed' }]);
  const values = optionValues(options);
  if (new Set(values).size !== values.length) throw AppError.rule('Option values must be unique', [{ field: 'options', issue: 'duplicate' }]);
}

function assertRange(min: number, max: number | null | undefined) {
  if (max != null && max <= min) throw AppError.rule('max_guests must be greater than min_guests', [{ field: 'max_guests', issue: 'lte_min' }]);
}
