import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../infra/prisma/prisma.service.js';

const TTL_MS = 60_000;

/**
 * Resolves role keys (from the access token) to permission keys using role_permissions.
 * Cached per process for 60 s; role edits therefore apply within a minute (Redis + perms_ver later, docs/12 §17.1).
 */
@Injectable()
export class RbacService {
  private cache?: { at: number; map: Map<string, Set<string>> };
  private loading?: Promise<Map<string, Set<string>>>;

  constructor(private readonly prisma: PrismaService) {}

  async permissionsFor(roleKeys: string[]): Promise<Set<string>> {
    const map = await this.roleMap();
    const out = new Set<string>();
    for (const key of roleKeys) map.get(key)?.forEach((p) => out.add(p));
    return out;
  }

  async hasAll(roleKeys: string[], required: string[]): Promise<boolean> {
    if (required.length === 0) return true;
    const perms = await this.permissionsFor(roleKeys);
    return required.every((p) => perms.has(p));
  }

  invalidate(): void {
    this.cache = undefined;
  }

  private async roleMap(): Promise<Map<string, Set<string>>> {
    if (this.cache && Date.now() - this.cache.at < TTL_MS) return this.cache.map;
    this.loading ??= this.load().finally(() => (this.loading = undefined));
    return this.loading;
  }

  private async load(): Promise<Map<string, Set<string>>> {
    const rows = await this.prisma.rolePermission.findMany({
      select: { role: { select: { key: true } }, permission: { select: { key: true } } },
    });
    const map = new Map<string, Set<string>>();
    for (const r of rows) {
      if (!map.has(r.role.key)) map.set(r.role.key, new Set());
      map.get(r.role.key)!.add(r.permission.key);
    }
    this.cache = { at: Date.now(), map };
    return map;
  }
}
