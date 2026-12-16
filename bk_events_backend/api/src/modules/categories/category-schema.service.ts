import { HttpStatus, Injectable } from '@nestjs/common';
import type { ValidateFunction } from 'ajv';
import { AppError } from '../../common/errors/app-error.js';
import { PrismaService } from '../../infra/prisma/prisma.service.js';
import type { AttrTarget, CategoryAttribute } from '../../generated/prisma/client.js';
import { compileAttributeSchema, type JsonSchema } from './attribute-schema.js';
import { compileValidator, toDetails } from './attribute-validator.js';

const TTL_MS = 5 * 60_000;

/**
 * Effective attribute set of a category = parent's attributes + its own (a subcategory inherits).
 * Used by ServicesModule/PackagesModule/ResourcesModule to validate JSONB attribute values on write.
 */
@Injectable()
export class CategorySchemaService {
  private cache = new Map<string, { at: number; schema: JsonSchema; validate: ValidateFunction }>();

  constructor(private readonly prisma: PrismaService) {}

  async effectiveAttributes(categoryId: string): Promise<CategoryAttribute[]> {
    const cat = await this.prisma.category.findFirst({
      where: { id: categoryId, deletedAt: null },
      select: { parentId: true },
    });
    if (!cat) throw AppError.notFound('Category');
    const ids = cat.parentId ? [cat.parentId, categoryId] : [categoryId];
    const attrs = await this.prisma.categoryAttribute.findMany({ where: { categoryId: { in: ids } }, orderBy: [{ sort: 'asc' }] });
    // parent's first, then own (stable for forms)
    return [...attrs.filter((a) => a.categoryId !== categoryId), ...attrs.filter((a) => a.categoryId === categoryId)];
  }

  async jsonSchema(categoryId: string, target: AttrTarget): Promise<JsonSchema> {
    return (await this.entry(categoryId, target)).schema;
  }

  /** Throws 400 VALIDATION_FAILED with per-field details when `values` don't match the category schema. */
  /**
   * `draft: true` skips required-field checks (vendors save work in progress); types, options and
   * unknown keys are still enforced. Submission for review validates in full.
   */
  async validate(categoryId: string, target: AttrTarget, values: unknown, opts: { draft?: boolean; prefix?: string } = {}): Promise<void> {
    const { validate } = await this.entry(categoryId, target, !!opts.draft);
    if (!validate(values ?? {})) {
      throw new AppError('VALIDATION_FAILED', 'Invalid attributes', HttpStatus.BAD_REQUEST, toDetails(validate.errors, opts.prefix));
    }
  }

  /** Attribute changes affect the category and its children; schemas are cheap to rebuild, so clear all. */
  invalidate(): void {
    this.cache.clear();
  }

  private async entry(categoryId: string, target: AttrTarget, draft = false) {
    const key = `${categoryId}:${target}:${draft ? 'draft' : 'full'}`;
    const hit = this.cache.get(key);
    if (hit && Date.now() - hit.at < TTL_MS) return hit;
    const full = compileAttributeSchema(await this.effectiveAttributes(categoryId), target);
    const schema = draft ? { ...full, required: [] } : full;
    const entry = { at: Date.now(), schema, validate: compileValidator(schema) };
    this.cache.set(key, entry);
    return entry;
  }
}
