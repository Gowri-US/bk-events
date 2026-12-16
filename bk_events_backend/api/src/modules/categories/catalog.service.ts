import { Injectable } from '@nestjs/common';
import { AppError } from '../../common/errors/app-error.js';
import { t, type Locale } from '../../common/i18n.js';
import { PrismaService } from '../../infra/prisma/prisma.service.js';
import type { Category } from '../../generated/prisma/client.js';
import { CategorySchemaService } from './category-schema.service.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Public, read-only catalogue: category tree, category schema, event types, cities (docs/11 §16.3). */
@Injectable()
export class CatalogService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly schemas: CategorySchemaService,
  ) {}

  async tree(locale: Locale) {
    const rows = await this.prisma.category.findMany({
      where: { deletedAt: null, isActive: true },
      orderBy: [{ sort: 'asc' }, { slug: 'asc' }],
    });
    const node = (c: Category) => ({
      id: c.id,
      slug: c.slug,
      name: t(c.name, locale),
      description: t(c.description, locale),
      icon_url: c.iconUrl,
      image_url: c.imageUrl,
      booking_model: c.bookingModel,
      instant_book_allowed: c.instantBookAllowed,
      // KYC documents vendors in this category must upload (vendor app sign-up shows e.g. FSSAI only when needed).
      required_doc_types: c.requiredDocTypes,
    });
    // Only active roots are returned, so children of a deactivated parent are hidden with it.
    return rows
      .filter((c) => !c.parentId)
      .map((r) => ({ ...node(r), children: rows.filter((c) => c.parentId === r.id).map(node) }));
  }

  /** Everything a client needs to render forms and filters for a category (vendor DynamicForm, customer FilterSheet). */
  async schema(idOrSlug: string, locale: Locale) {
    const cat = await this.prisma.category.findFirst({
      where: { deletedAt: null, isActive: true, ...(UUID.test(idOrSlug) ? { id: idOrSlug } : { slug: idOrSlug }) },
    });
    if (!cat) throw AppError.notFound('Category');

    const [attrs, ownRanges, parentRanges, service, pkg, resource] = await Promise.all([
      this.schemas.effectiveAttributes(cat.id),
      this.prisma.capacityRange.findMany({ where: { categoryId: cat.id }, orderBy: { sort: 'asc' } }),
      cat.parentId ? this.prisma.capacityRange.findMany({ where: { categoryId: cat.parentId }, orderBy: { sort: 'asc' } }) : [],
      this.schemas.jsonSchema(cat.id, 'SERVICE'),
      this.schemas.jsonSchema(cat.id, 'PACKAGE'),
      this.schemas.jsonSchema(cat.id, 'RESOURCE'),
    ]);
    const ranges = ownRanges.length ? ownRanges : parentRanges; // subcategories inherit ranges unless they define their own
    const live = attrs.filter((a) => !a.isDeprecated);

    return {
      id: cat.id,
      slug: cat.slug,
      name: t(cat.name, locale),
      booking_model: cat.bookingModel,
      allowed_price_models: cat.allowedPriceModels,
      attributes: live.map((a) => ({
        key: a.key,
        label: t(a.label, locale),
        data_type: a.dataType,
        applies_to: a.appliesTo,
        unit: a.unit,
        options: Array.isArray(a.options)
          ? (a.options as Array<{ value: string; label: unknown }>).map((o) => ({ value: o.value, label: t(o.label, locale) }))
          : null,
        is_required: a.isRequired,
        is_filterable: a.isFilterable,
        show_on_card: a.showOnCard,
        validation: a.validation,
        group: a.groupName,
      })),
      filters: live.filter((a) => a.isFilterable && a.appliesTo !== 'PACKAGE').map((a) => a.key),
      capacity_ranges: ranges.map((r) => ({ id: r.id, label: t(r.label, locale), min_guests: r.minGuests, max_guests: r.maxGuests })),
      json_schema: { service, package: pkg, resource },
    };
  }

  async eventTypes(locale: Locale) {
    const rows = await this.prisma.eventType.findMany({ where: { isActive: true }, orderBy: { sort: 'asc' } });
    return rows.map((e) => ({ id: e.id, key: e.key, name: t(e.name, locale), icon_url: e.iconUrl, budget_template: e.budgetTemplate }));
  }

  async cities(locale: Locale) {
    const rows = await this.prisma.city.findMany({ where: { isActive: true }, orderBy: { slug: 'asc' } });
    return rows.map((c) => ({ id: c.id, slug: c.slug, name: t(c.name, locale), state: c.state, country_code: c.countryCode, timezone: c.timezone }));
  }

  async localities(cityId: string, locale: Locale) {
    const rows = await this.prisma.locality.findMany({ where: { cityId } });
    return rows
      .map((l) => ({ id: l.id, name: t(l.name, locale) }))
      .sort((a, b) => (a.name ?? '').localeCompare(b.name ?? ''));
  }
}
