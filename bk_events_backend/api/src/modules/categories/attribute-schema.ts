import type { AttrTarget, AttrType } from '../../generated/prisma/enums.js';

/**
 * Compiles admin-defined category attributes into a JSON Schema used to validate
 * `services.attributes` / `service_packages.attributes` / `resources.attributes` (docs/09 §14.0).
 */
export interface AttributeDef {
  key: string;
  dataType: AttrType;
  appliesTo: AttrTarget;
  isRequired: boolean;
  isDeprecated: boolean;
  options: unknown;
  validation: unknown;
}

/** Shape of `category_attributes.options` for SELECT/MULTISELECT. */
export interface AttrOption {
  value: string;
  label: Record<string, string>;
}

/** Shape of `category_attributes.validation` (all optional, snake_case like every API field). */
export interface AttrValidation {
  min?: number;
  max?: number;
  integer?: boolean;
  min_length?: number;
  max_length?: number;
  pattern?: string;
  max_items?: number;
}

export type JsonSchema = Record<string, unknown>;

export function optionValues(options: unknown): string[] {
  return Array.isArray(options) ? (options as AttrOption[]).map((o) => o.value) : [];
}

function propertySchema(a: AttributeDef): JsonSchema {
  const v = (a.validation ?? {}) as AttrValidation;
  const num = (): JsonSchema => ({
    type: v.integer ? 'integer' : 'number',
    ...(v.min !== undefined && { minimum: v.min }),
    ...(v.max !== undefined && { maximum: v.max }),
  });
  switch (a.dataType) {
    case 'TEXT':
      return {
        type: 'string',
        maxLength: v.max_length ?? 2000,
        ...(v.min_length !== undefined && { minLength: v.min_length }),
        ...(v.pattern && { pattern: v.pattern }),
      };
    case 'NUMBER':
      return num();
    case 'BOOLEAN':
      return { type: 'boolean' };
    case 'SELECT':
      return { type: 'string', enum: optionValues(a.options) };
    case 'MULTISELECT':
      return {
        type: 'array',
        uniqueItems: true,
        items: { type: 'string', enum: optionValues(a.options) },
        ...(v.max_items !== undefined && { maxItems: v.max_items }),
      };
    case 'RANGE':
      return {
        type: 'object',
        additionalProperties: false,
        required: ['min', 'max'],
        properties: { min: num(), max: num() },
      };
    case 'TIME':
      return { type: 'string', pattern: '^([01]\\d|2[0-3]):[0-5]\\d$' };
    case 'DATE':
      return { type: 'string', format: 'date' };
    case 'URL':
      return { type: 'string', format: 'uri', pattern: '^https://', maxLength: 2048 };
  }
}

/**
 * Deprecated attributes stay accepted (old values remain valid) but are never required.
 * Unknown keys are rejected so typos don't silently create unfilterable data.
 */
export function compileAttributeSchema(attrs: AttributeDef[], target: AttrTarget): JsonSchema {
  const relevant = attrs.filter((a) => a.appliesTo === target);
  return {
    type: 'object',
    additionalProperties: false,
    properties: Object.fromEntries(relevant.map((a) => [a.key, propertySchema(a)])),
    required: relevant.filter((a) => a.isRequired && !a.isDeprecated).map((a) => a.key),
  };
}
