import { randomUUID } from 'node:crypto';
import { loadEnv, type Env } from '../../../config/env.js';

/** Minimal in-memory stand-ins for the Prisma delegates the auth services use (unit tests only). */
export function testEnv(overrides: Record<string, string> = {}): Env {
  return loadEnv({ DATABASE_URL: 'postgresql://t:t@localhost:5432/t', ...overrides } as NodeJS.ProcessEnv);
}

type Row = Record<string, any>;

function matches(row: Row, where: Row): boolean {
  return Object.entries(where).every(([k, v]) => {
    if (v && typeof v === 'object' && !(v instanceof Date)) {
      if ('gte' in v) return row[k] >= v.gte;
      if ('gt' in v) return row[k] > v.gt;
    }
    return (row[k] ?? null) === v;
  });
}

export function table(rows: Row[] = []) {
  return {
    rows,
    async count({ where }: { where: Row }) {
      return rows.filter((r) => matches(r, where)).length;
    },
    async create({ data }: { data: Row }) {
      const row = { id: randomUUID(), createdAt: new Date(), attempts: 0, consumedAt: null, revokedAt: null, replacedBy: null, ...data };
      rows.push(row);
      return row;
    },
    async findFirst({ where }: { where: Row }) {
      return copy([...rows].reverse().find((r) => matches(r, where)));
    },
    async findUnique({ where }: { where: Row }) {
      return copy(rows.find((r) => matches(r, where)));
    },
    async findMany({ where }: { where: Row }) {
      return rows.filter((r) => matches(r, where)).map((r) => copy(r)!);
    },
    async update({ where, data }: { where: Row; data: Row }) {
      const row = rows.find((r) => matches(r, where))!;
      for (const [k, v] of Object.entries(data)) row[k] = v && typeof v === 'object' && 'increment' in v ? row[k] + v.increment : v;
      return row;
    },
    async updateMany({ where, data }: { where: Row; data: Row }) {
      const hit = rows.filter((r) => matches(r, where));
      hit.forEach((r) => Object.assign(r, data));
      return { count: hit.length };
    },
  };
}

/** Prisma returns detached objects; mimic that so tests catch stale-read bugs. */
function copy(row: Row | undefined): Row | null {
  return row ? { ...row } : null;
}
