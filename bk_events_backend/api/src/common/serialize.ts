/**
 * Converts Prisma rows (camelCase) into API shape (snake_case) recursively.
 * JSON column contents (i18n objects, attribute values) keep their own keys because they're already snake/locale keys.
 * BigInt → string (money is always sent as `amount_minor` strings or numbers by dedicated mappers; this is a safety net).
 */
export function toSnake<T>(value: T): unknown {
  if (value === null || value === undefined) return value;
  if (typeof value === 'bigint') return value.toString();
  if (value instanceof Date) return value.toISOString();
  if (Array.isArray(value)) return value.map((v) => toSnake(v));
  if (typeof value === 'object') {
    if ((value as { constructor?: { name?: string } }).constructor?.name === 'Decimal') return Number(value);
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>).map(([k, v]) => [
        k === '_count' ? 'counts' : k.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`),
        toSnake(v),
      ]),
    );
  }
  return value;
}
