import { Body, Controller, Get, HttpCode, Inject, Post, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { IsEmail, IsString, Matches, MaxLength } from 'class-validator';
import { Apps, CurrentUser, Public } from '../../common/auth/decorators.js';
import { ADMIN_REFRESH_COOKIE, CSRF_COOKIE, CSRF_HEADER, clearAdminCookies, parseCookies, setAdminCookies } from '../../common/auth/cookies.js';
import { AppError } from '../../common/errors/app-error.js';
import { ENV, type Env } from '../../config/env.js';
import { AdminAuthService, newCsrfToken } from './admin-auth.service.js';
import { AuthService } from './auth.service.js';
import type { AuthUser, ClientContext } from './auth.types.js';
import { TokenService } from './token.service.js';

export class AdminLoginDto {
  @IsEmail() @MaxLength(254) email!: string;
  @IsString() @MaxLength(128) password!: string;
}

export class AdminMfaDto {
  @IsString() @MaxLength(2048) mfa_token!: string;
  @Matches(/^\d{6}$/, { message: 'code must be 6 digits' }) code!: string;
}

const ADMIN_REFRESH_TTL_SEC = 12 * 3600;

/**
 * Admin web sign-in (docs/11 §16.1). Tokens live in httpOnly SameSite=Strict cookies; state-changing
 * requests must echo the `bk_csrf` cookie in `X-CSRF-Token` (enforced in JwtAuthGuard).
 */
@Controller('auth/admin')
export class AdminAuthController {
  constructor(
    private readonly admin: AdminAuthService,
    private readonly auth: AuthService,
    private readonly tokens: TokenService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  @Public() @Post('login') @HttpCode(200)
  async login(@Body() dto: AdminLoginDto, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const r = await this.admin.login(dto.email.toLowerCase(), dto.password, client(req));
    if (!('session' in r) || !r.session) return r; // authenticator step required
    const { result, permissions } = r.session;
    const csrf = newCsrfToken();
    setAdminCookies(res, this.secure, { access: result.access_token, accessTtlSec: result.expires_in, refresh: result.refresh_token, refreshTtlSec: ADMIN_REFRESH_TTL_SEC, csrf });
    return { signed_in: true, user: result.user, permissions, csrf_token: csrf, expires_in: result.expires_in };
  }

  @Public() @Post('mfa') @HttpCode(200)
  async mfa(@Body() dto: AdminMfaDto, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const { result, permissions } = await this.admin.verifyMfa(dto.mfa_token, dto.code, client(req));
    const csrf = newCsrfToken();
    setAdminCookies(res, this.secure, { access: result.access_token, accessTtlSec: result.expires_in, refresh: result.refresh_token, refreshTtlSec: ADMIN_REFRESH_TTL_SEC, csrf });
    return { user: result.user, permissions, csrf_token: csrf, expires_in: result.expires_in };
  }

  /** Cookie refresh; requires the CSRF header because it is a state-changing cookie-authenticated call. */
  @Public() @Post('refresh') @HttpCode(200)
  async refresh(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const cookies = parseCookies(req.headers.cookie);
    const rt = cookies[ADMIN_REFRESH_COOKIE];
    if (!rt) throw AppError.unauthorized();
    if (!cookies[CSRF_COOKIE] || req.headers[CSRF_HEADER] !== cookies[CSRF_COOKIE]) throw AppError.unauthorized('UNAUTHENTICATED', 'CSRF check failed');
    const pair = await this.auth.refresh(rt, client(req));
    const claims = await this.tokens.verifyAccess(pair.access_token);
    if (claims.app !== 'ADMIN') throw AppError.unauthorized();
    const csrf = newCsrfToken();
    setAdminCookies(res, this.secure, { access: pair.access_token, accessTtlSec: pair.expires_in, refresh: pair.refresh_token, refreshTtlSec: ADMIN_REFRESH_TTL_SEC, csrf });
    return { csrf_token: csrf, expires_in: pair.expires_in };
  }

  @Post('logout') @Apps('ADMIN') @HttpCode(204)
  async logout(@CurrentUser() u: AuthUser, @Res({ passthrough: true }) res: Response) {
    await this.auth.logout(u, false);
    clearAdminCookies(res, this.secure);
  }

  @Get('me') @Apps('ADMIN')
  me(@CurrentUser() u: AuthUser) {
    return this.admin.me(u);
  }

  /** Browsers accept Secure cookies on http://localhost, so this stays on unless COOKIE_SECURE=false. */
  private get secure(): boolean {
    return this.env.COOKIE_SECURE;
  }
}

function client(req: Request): ClientContext {
  return { ip: req.ip, userAgent: req.headers['user-agent']?.slice(0, 500) };
}
