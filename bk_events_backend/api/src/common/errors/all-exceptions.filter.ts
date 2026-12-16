import { ArgumentsHost, Catch, ExceptionFilter, HttpException, HttpStatus, Logger } from '@nestjs/common';
import type { Request, Response } from 'express';
import { randomUUID } from 'node:crypto';
import { AppError, type ErrorCode, type ErrorDetail } from './app-error.js';

const STATUS_CODES: Partial<Record<number, ErrorCode>> = {
  400: 'VALIDATION_FAILED',
  401: 'UNAUTHENTICATED',
  403: 'FORBIDDEN',
  404: 'NOT_FOUND',
  429: 'RATE_LIMITED',
};

/** PostgreSQL SQLSTATEs that map to business conflicts (docs/07 §11.3). */
const PG_CONFLICTS: Record<string, ErrorCode> = {
  '23P01': 'SLOT_UNAVAILABLE', // exclusion_violation
  '23514': 'CAPACITY_UNAVAILABLE', // check_violation (inventory counters)
};

@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger(AllExceptionsFilter.name);

  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const req = ctx.getRequest<Request>();
    const res = ctx.getResponse<Response>();
    const requestId = (req.headers['x-request-id'] as string | undefined) ?? randomUUID();

    let status = HttpStatus.INTERNAL_SERVER_ERROR;
    let code: ErrorCode = 'INTERNAL';
    let message = 'Something went wrong';
    let details: ErrorDetail[] = [];

    const pgCode = findPgCode(exception);
    if (exception instanceof AppError) {
      ({ status, code, message, details } = exception);
    } else if (pgCode && PG_CONFLICTS[pgCode]) {
      status = HttpStatus.CONFLICT;
      code = PG_CONFLICTS[pgCode];
      message = code === 'SLOT_UNAVAILABLE' ? 'This slot is no longer available.' : 'Not enough capacity left.';
    } else if (exception instanceof HttpException) {
      status = exception.getStatus();
      code = STATUS_CODES[status] ?? 'INTERNAL';
      const body = exception.getResponse();
      const raw = typeof body === 'object' && body !== null ? (body as { message?: unknown }).message : body;
      if (Array.isArray(raw)) {
        message = 'Validation failed';
        details = raw.map((issue: string) => ({ issue }));
      } else if (typeof raw === 'string') {
        message = raw;
      }
    }

    if (status >= 500) this.logger.error({ requestId, err: exception });
    res.setHeader('x-request-id', requestId);
    res.status(status).json({ error: { code, message, details, request_id: requestId } });
  }
}

/** Walks the error cause chain (Prisma driver adapter wraps pg errors) looking for a SQLSTATE. */
function findPgCode(err: unknown, depth = 0): string | undefined {
  if (!err || typeof err !== 'object' || depth > 5) return undefined;
  const e = err as { code?: unknown; cause?: unknown; meta?: { code?: unknown; driverAdapterError?: unknown } };
  if (typeof e.code === 'string' && /^[0-9A-Z]{5}$/.test(e.code)) return e.code;
  if (typeof e.meta?.code === 'string') return e.meta.code;
  return findPgCode(e.cause ?? e.meta?.driverAdapterError, depth + 1);
}
