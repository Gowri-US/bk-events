import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import { AppError } from '../errors/app-error.js';
import { AuthService } from '../../modules/auth/auth.service.js';
import { TokenService } from '../../modules/auth/token.service.js';
import { ADMIN_ACCESS_COOKIE, CSRF_COOKIE, CSRF_HEADER, parseCookies } from './cookies.js';
import { IS_PUBLIC } from './decorators.js';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * Global guard: deny by default, `@Public()` to opt out. Checks signature, expiry and session revocation.
 * Mobile apps send `Authorization: Bearer`; the admin web uses the httpOnly cookie, which is accepted only for
 * ADMIN tokens and, on state-changing requests, only with a matching `X-CSRF-Token` (double-submit).
 */
@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly tokens: TokenService,
    private readonly auth: AuthService,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, [ctx.getHandler(), ctx.getClass()])) return true;

    const req = ctx.switchToHttp().getRequest<Request & { user?: unknown }>();
    const header = req.headers.authorization;
    let token: string | undefined;
    let viaCookie = false;
    if (header?.startsWith('Bearer ')) token = header.slice(7);
    else {
      const cookies = parseCookies(req.headers.cookie);
      token = cookies[ADMIN_ACCESS_COOKIE];
      viaCookie = !!token;
      if (viaCookie && !SAFE_METHODS.has(req.method) && (!cookies[CSRF_COOKIE] || req.headers[CSRF_HEADER] !== cookies[CSRF_COOKIE])) {
        throw AppError.unauthorized('UNAUTHENTICATED', 'CSRF check failed');
      }
    }
    if (!token) throw AppError.unauthorized();

    const user = await this.tokens.verifyAccess(token);
    if (viaCookie && user.app !== 'ADMIN') throw AppError.unauthorized();
    // DB lookup by primary key; move to a Redis denylist when Redis lands (docs/12 §17.2).
    if (!(await this.auth.isSessionActive(user.sessionId))) {
      throw AppError.unauthorized('UNAUTHENTICATED', 'Session has been signed out');
    }
    req.user = user;
    return true;
  }
}
