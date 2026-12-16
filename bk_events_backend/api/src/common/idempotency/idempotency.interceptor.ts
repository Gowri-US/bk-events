import { CallHandler, ExecutionContext, HttpStatus, Injectable, NestInterceptor, SetMetadata, UseInterceptors, applyDecorators } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { createHash } from 'node:crypto';
import type { Request, Response } from 'express';
import { Observable, from, of, switchMap, tap, catchError, throwError } from 'rxjs';
import { AppError } from '../errors/app-error.js';
import { PrismaService } from '../../infra/prisma/prisma.service.js';
import type { AuthUser } from '../../modules/auth/auth.types.js';

const IDEMPOTENT = 'idempotent';
const KEY_RE = /^[A-Za-z0-9_-]{8,80}$/;
const LOCK_MS = 60_000;

/**
 * `@Idempotent()` on money/booking POSTs (docs/02 NFR-17, docs/11 §16.0):
 * same `Idempotency-Key` + same body → the stored response is replayed; different body → 422; still running → 409.
 * Keys are per user and kept 24 h (purge job). Failed requests release the key so the client can retry.
 */
export const Idempotent = () => applyDecorators(SetMetadata(IDEMPOTENT, true), UseInterceptors(IdempotencyInterceptor));

@Injectable()
export class IdempotencyInterceptor implements NestInterceptor {
  constructor(
    private readonly reflector: Reflector,
    private readonly prisma: PrismaService,
  ) {}

  intercept(ctx: ExecutionContext, next: CallHandler): Observable<unknown> {
    if (!this.reflector.get<boolean>(IDEMPOTENT, ctx.getHandler())) return next.handle();
    const req = ctx.switchToHttp().getRequest<Request & { user?: AuthUser }>();
    const res = ctx.switchToHttp().getResponse<Response>();
    const key = req.headers['idempotency-key'];
    if (typeof key !== 'string' || !KEY_RE.test(key)) {
      throw AppError.rule('Idempotency-Key header is required (8–80 chars)', [{ field: 'Idempotency-Key', issue: 'required' }]);
    }
    const userId = req.user?.userId;
    if (!userId) throw AppError.unauthorized();
    const endpoint = `${req.method} ${req.route?.path ?? req.path}`.slice(0, 120);
    const requestHash = createHash('sha256').update(`${req.method}|${req.originalUrl}|${JSON.stringify(req.body ?? {})}`).digest('hex');

    return from(this.claim(userId, key, endpoint, requestHash)).pipe(
      switchMap((existing) => {
        if (existing) {
          res.status(existing.status);
          res.setHeader('Idempotent-Replay', 'true');
          return of(existing.body);
        }
        return next.handle().pipe(
          tap((body) => {
            void this.prisma.idempotencyKey.update({
              where: { userId_key: { userId, key } },
              data: { responseStatus: res.statusCode, responseBody: (body ?? null) as never, lockedUntil: null },
            });
          }),
          catchError((err: unknown) =>
            from(this.prisma.idempotencyKey.deleteMany({ where: { userId, key, responseStatus: null } })).pipe(switchMap(() => throwError(() => err))),
          ),
        );
      }),
    );
  }

  /** Returns a stored response to replay, null if this request now owns the key; throws on mismatch/in-flight. */
  private async claim(userId: string, key: string, endpoint: string, requestHash: string): Promise<{ status: number; body: unknown } | null> {
    const inserted = await this.prisma.$queryRaw<Array<{ key: string }>>`
      INSERT INTO idempotency_keys (key, user_id, endpoint, request_hash, locked_until, created_at)
      VALUES (${key}, ${userId}::uuid, ${endpoint}, ${requestHash}, now() + ${`${LOCK_MS} milliseconds`}::interval, now())
      ON CONFLICT (user_id, key) DO NOTHING
      RETURNING key`;
    if (inserted.length) return null;

    const row = await this.prisma.idempotencyKey.findUniqueOrThrow({ where: { userId_key: { userId, key } } });
    if (row.requestHash !== requestHash || row.endpoint !== endpoint) {
      throw new AppError('IDEMPOTENCY_MISMATCH', 'This Idempotency-Key was used for a different request', HttpStatus.UNPROCESSABLE_ENTITY);
    }
    if (row.responseStatus !== null) return { status: row.responseStatus, body: row.responseBody };
    if (row.lockedUntil && row.lockedUntil > new Date()) throw AppError.conflict('IDEMPOTENCY_MISMATCH', 'The same request is still being processed');
    // Stale lock from a crashed request: take it over.
    await this.prisma.idempotencyKey.update({ where: { userId_key: { userId, key } }, data: { lockedUntil: new Date(Date.now() + LOCK_MS) } });
    return null;
  }
}
