import { createParamDecorator, ExecutionContext } from '@nestjs/common';

export const SUPPORTED_LOCALES = ['en', 'ml'] as const;
export type Locale = (typeof SUPPORTED_LOCALES)[number];
export const DEFAULT_LOCALE: Locale = 'en';

/** Translatable DB column (`jsonb {"en": "...", "ml": "..."}`). */
export type I18nText = Partial<Record<Locale, string>> & { en: string };

/** Picks the requested language, falling back to English (docs/02 NFR-11). */
export function t(value: unknown, locale: Locale): string | null {
  if (value == null) return null;
  if (typeof value === 'string') return value;
  const v = value as Record<string, string | undefined>;
  return v[locale] ?? v[DEFAULT_LOCALE] ?? Object.values(v).find(Boolean) ?? null;
}

export function parseLocale(header: string | undefined): Locale {
  const first = header?.split(',')[0]?.trim().slice(0, 2).toLowerCase();
  return (SUPPORTED_LOCALES as readonly string[]).includes(first ?? '') ? (first as Locale) : DEFAULT_LOCALE;
}

/** `@Lang()` → resolved locale from `Accept-Language` (en | ml). */
export const Lang = createParamDecorator((_: unknown, ctx: ExecutionContext): Locale => {
  return parseLocale(ctx.switchToHttp().getRequest<{ headers: Record<string, string | undefined> }>().headers['accept-language']);
});
