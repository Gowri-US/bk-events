import { HttpStatus } from '@nestjs/common';

/** Canonical error codes (docs/11-api.md §16.0). Extend as modules are added. */
export type ErrorCode =
  | 'VALIDATION_FAILED'
  | 'UNAUTHENTICATED'
  | 'TOKEN_EXPIRED'
  | 'REFRESH_REUSED'
  | 'INVALID_CREDENTIALS'
  | 'OTP_INVALID'
  | 'OTP_EXPIRED'
  | 'EMAIL_TAKEN'
  | 'ACCOUNT_SUSPENDED'
  | 'PHONE_TAKEN'
  | 'HAS_ACTIVE_BOOKINGS'
  | 'ALREADY_ONBOARDED'
  | 'SLUG_TAKEN'
  | 'IN_USE'
  | 'FORBIDDEN'
  | 'NOT_FOUND'
  | 'SLOT_UNAVAILABLE'
  | 'CAPACITY_UNAVAILABLE'
  | 'INVALID_STATE_TRANSITION'
  | 'QUOTE_EXPIRED'
  | 'HOLD_EXPIRED'
  | 'BUSINESS_RULE'
  | 'IDEMPOTENCY_MISMATCH'
  | 'RATE_LIMITED'
  | 'GATEWAY_ERROR'
  | 'COUPON_INVALID'
  | 'INTERNAL';

export interface ErrorDetail {
  field?: string;
  issue: string;
}

/** Throw from services; the global filter renders `{ error: { code, message, details, request_id } }`. */
export class AppError extends Error {
  constructor(
    readonly code: ErrorCode,
    message: string,
    readonly status: HttpStatus,
    readonly details: ErrorDetail[] = [],
  ) {
    super(message);
  }

  static notFound(what = 'Resource') {
    return new AppError('NOT_FOUND', `${what} not found`, HttpStatus.NOT_FOUND);
  }

  static conflict(code: ErrorCode, message: string) {
    return new AppError(code, message, HttpStatus.CONFLICT);
  }

  static unauthorized(code: ErrorCode = 'UNAUTHENTICATED', message = 'Authentication required') {
    return new AppError(code, message, HttpStatus.UNAUTHORIZED);
  }

  static rule(message: string, details: ErrorDetail[] = []) {
    return new AppError('BUSINESS_RULE', message, HttpStatus.UNPROCESSABLE_ENTITY, details);
  }

  static tooMany(message: string) {
    return new AppError('RATE_LIMITED', message, HttpStatus.TOO_MANY_REQUESTS);
  }
}
