import { Global, Injectable, Module } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';
import type { AuthUser } from '../../modules/auth/auth.types.js';
import type { ActorType } from '../../generated/prisma/enums.js';

export function actorTypeOf(user: AuthUser): ActorType {
  return user.app === 'ADMIN' ? 'ADMIN' : user.app === 'VENDOR' ? 'VENDOR' : 'CUSTOMER';
}

/**
 * Append-only audit trail (docs/12 §17.3). Call for every admin mutation and money action.
 * Pass the transaction client when the change happens in a transaction so both commit together.
 */
@Injectable()
export class AuditService {
  constructor(private readonly prisma: PrismaService) {}

  async record(
    actor: AuthUser | null,
    action: string,
    entity: string,
    entityId: string | null,
    change: { before?: unknown; after?: unknown } = {},
    db: Pick<PrismaService, 'auditLog'> = this.prisma,
  ): Promise<void> {
    await db.auditLog.create({
      data: {
        actorId: actor?.userId ?? null,
        actorType: actor ? actorTypeOf(actor) : 'SYSTEM',
        action,
        entity,
        entityId,
        before: change.before === undefined ? undefined : (JSON.parse(JSON.stringify(change.before, bigintSafe)) as object),
        after: change.after === undefined ? undefined : (JSON.parse(JSON.stringify(change.after, bigintSafe)) as object),
      },
    });
  }
}

function bigintSafe(_: string, v: unknown) {
  return typeof v === 'bigint' ? v.toString() : v;
}

@Global()
@Module({ providers: [AuditService], exports: [AuditService] })
export class AuditModule {}
