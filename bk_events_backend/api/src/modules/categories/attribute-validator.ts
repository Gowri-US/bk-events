import { Ajv, type ErrorObject, type ValidateFunction } from 'ajv';
import addFormatsModule from 'ajv-formats';
import type { ErrorDetail } from '../../common/errors/app-error.js';
import type { JsonSchema } from './attribute-schema.js';

// ajv-formats is CJS; under NodeNext its default export lands on `.default`.
const addFormats = ((addFormatsModule as unknown as { default?: typeof addFormatsModule }).default ?? addFormatsModule) as unknown as (
  ajv: Ajv,
) => Ajv;

const ajv = addFormats(new Ajv({ allErrors: true, strict: true }));

export function compileValidator(schema: JsonSchema): ValidateFunction {
  return ajv.compile(schema);
}

/** Converts Ajv errors into API error details: `{ field: "attributes.seating_capacity", issue: "must be <= 20000" }`. */
export function toDetails(errors: ErrorObject[] | null | undefined, prefix = 'attributes'): ErrorDetail[] {
  return (errors ?? []).map((e) => {
    const path = e.instancePath.replace(/^\//, '').replace(/\//g, '.');
    const missing = e.keyword === 'required' ? (e.params as { missingProperty: string }).missingProperty : undefined;
    const extra = e.keyword === 'additionalProperties' ? (e.params as { additionalProperty: string }).additionalProperty : undefined;
    const field = [prefix, path, missing ?? extra].filter(Boolean).join('.');
    return { field, issue: extra ? 'unknown attribute' : (e.message ?? e.keyword) };
  });
}
