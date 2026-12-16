import { registerDecorator, type ValidationOptions } from 'class-validator';
import { SUPPORTED_LOCALES } from '../i18n.js';

/** `{ en: string, ml?: string }`: English required, only supported locales, each ≤ maxLength. */
export function IsI18n(maxLength = 200, options?: ValidationOptions) {
  return (target: object, propertyName: string) =>
    registerDecorator({
      name: 'isI18n',
      target: target.constructor,
      propertyName,
      options: { message: `${propertyName} must be {"en": "...", "ml"?: "..."} (≤ ${maxLength} chars)`, ...options },
      validator: {
        validate(value: unknown) {
          if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
          const entries = Object.entries(value as Record<string, unknown>);
          return (
            typeof (value as Record<string, unknown>).en === 'string' &&
            ((value as Record<string, string>).en.trim().length > 0) &&
            entries.every(
              ([k, v]) => (SUPPORTED_LOCALES as readonly string[]).includes(k) && typeof v === 'string' && v.length <= maxLength,
            )
          );
        },
      },
    });
}
