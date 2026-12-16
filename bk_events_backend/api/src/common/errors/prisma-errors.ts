import { Prisma } from '../../generated/prisma/client.js';

/** True for unique-constraint violations from Prisma (P2002) or the pg driver adapter (23505). */
export function isUniqueViolation(e: unknown): boolean {
  if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') return true;
  return (e as { cause?: { code?: string } })?.cause?.code === '23505';
}

/** True for foreign-key violations (P2003 / 23503), e.g. an unknown city_id. */
export function isForeignKeyViolation(e: unknown): boolean {
  if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2003') return true;
  return (e as { cause?: { code?: string } })?.cause?.code === '23503';
}
