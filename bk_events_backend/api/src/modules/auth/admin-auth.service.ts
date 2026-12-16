import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { randomBytes, randomUUID } from 'node:crypto';
import argon2 from 'argon2';
import { ENV, type Env } from '../../config/env.js';
import { AppError } from '../../common/errors/app-error.js';
import { RbacService } from '../../common/auth/rbac.service.js';
import { AuditService } from '../../infra/audit/audit.service.js';
import { EncryptionService } from '../../infra/crypto/encryption.service.js';
import { PrismaService } from '../../infra/prisma/prisma.service.js';
import { AuthService, roleKeys } from './auth.service.js';
import type { AuthUser, ClientContext } from './auth.types.js';
import { TokenService } from './token.service.js';
import { currentStep, generateSecret, otpauthUrl, verifyTotp } from './totp.js';

export const LOCKOUT = { maxFailures: 5, windowMin: 15 } as const; // docs/12 §17.3
const MFA_TOKEN_TTL_SEC = 300;
const withRoles = { roles: { include: { role: true } } } as const;

/**
 * Admin web sign-in (docs/12 §17.1, docs/05 C9): email + password, then an authenticator code (TOTP) when
 * ADMIN_MFA_REQUIRED=true. With it off, a correct password opens the session directly.
 * Lockout and TOTP replay protection are kept in the audit log, so they hold across API instances.
 */
@Injectable()
export class AdminAuthService {
  private dummyHash?: Promise<string>;

  constructor(
    private readonly prisma: PrismaService,
    private readonly tokens: TokenService,
    private readonly auth: AuthService,
    private readonly crypto: EncryptionService,
    private readonly audit: AuditService,
    private readonly rbac: RbacService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  /** Step 1. Password-only mode returns the session; otherwise a 5-minute MFA token (+ enrolment URL on first sign-in). */
  async login(email: string, password: string, ctx: ClientContext) {
    const user = await this.prisma.user.findFirst({ where: { email, deletedAt: null }, include: withRoles });
    const hash = user?.passwordHash ?? (await (this.dummyHash ??= argon2.hash(randomUUID())));
    const ok = await argon2.verify(hash, password);
    const isAdmin = !!user && roleKeys(user, 'ADMIN').length > 0;

    if (user && isAdmin && (await this.isLocked(user.id))) {
      throw new AppError('RATE_LIMITED', `Too many failed attempts. Try again in ${LOCKOUT.windowMin} minutes.`, HttpStatus.TOO_MANY_REQUESTS);
    }
    if (!user || !ok || !isAdmin) {
      if (user && isAdmin) await this.fail(user.id, 'password', ctx);
      throw AppError.unauthorized('INVALID_CREDENTIALS', 'Incorrect email or password');
    }
    if (user.status !== 'ACTIVE') throw new AppError('ACCOUNT_SUSPENDED', 'This account is not active', HttpStatus.FORBIDDEN);

    // Password-only mode (ADMIN_MFA_REQUIRED=false): open the session now.
    if (!this.env.ADMIN_MFA_REQUIRED) {
      await this.audit.record({ userId: user.id, app: 'ADMIN', roles: [], sessionId: '' }, 'admin.login', 'user', user.id, { after: { mfa: false, ip: ctx.ip ?? null } });
      const result = await this.auth.completeLogin(user, 'ADMIN', {}, ctx, false);
      return { session: { result, permissions: [...(await this.rbac.permissionsFor(result.user.roles))].sort() } };
    }

    if (user.mfaSecretEnc) {
      return { mfa_token: await this.tokens.signPurpose(user.id, 'admin_mfa', MFA_TOKEN_TTL_SEC), mfa_enrolled: true };
    }
    // First sign-in: enrol an authenticator. The pending secret travels encrypted inside the signed token.
    const secret = generateSecret();
    const sealed = Buffer.from(this.crypto.encrypt(secret)).toString('base64url');
    return {
      mfa_token: await this.tokens.signPurpose(user.id, 'admin_mfa', MFA_TOKEN_TTL_SEC, { enrol: sealed }),
      mfa_enrolled: false,
      enrolment: { secret, otpauth_url: otpauthUrl(secret, email) }, // shown once as a QR code
    };
  }

  /** Step 2. Verifies the code (and completes enrolment), then opens an ADMIN session. */
  async verifyMfa(mfaToken: string, code: string, ctx: ClientContext) {
    const { sub, claims } = await this.tokens.verifyPurpose(mfaToken, 'admin_mfa');
    const user = await this.prisma.user.findFirst({ where: { id: sub, deletedAt: null }, include: withRoles });
    if (!user || user.status !== 'ACTIVE' || roleKeys(user, 'ADMIN').length === 0) throw AppError.unauthorized();
    if (await this.isLocked(user.id)) throw new AppError('RATE_LIMITED', `Too many failed attempts. Try again in ${LOCKOUT.windowMin} minutes.`, HttpStatus.TOO_MANY_REQUESTS);

    const enrolling = typeof claims.enrol === 'string';
    if (enrolling && user.mfaSecretEnc) throw AppError.unauthorized('UNAUTHENTICATED', 'Authenticator already set up. Sign in again.');
    const secret = enrolling ? this.crypto.decrypt(Buffer.from(claims.enrol as string, 'base64url')) : user.mfaSecretEnc ? this.crypto.decrypt(user.mfaSecretEnc) : null;
    if (!secret) throw AppError.unauthorized();

    const step = verifyTotp(secret, code);
    if (step === null || (await this.stepUsed(user.id, step))) {
      await this.fail(user.id, 'totp', ctx);
      throw AppError.unauthorized('INVALID_CREDENTIALS', 'Incorrect or already-used code');
    }
    if (enrolling) await this.prisma.user.update({ where: { id: user.id }, data: { mfaSecretEnc: this.crypto.encrypt(secret) } });
    await this.audit.record({ userId: user.id, app: 'ADMIN', roles: [], sessionId: '' }, enrolling ? 'admin.mfa_enrolled' : 'admin.login', 'user', user.id, { after: { step, ip: ctx.ip ?? null } });

    const result = await this.auth.completeLogin(user, 'ADMIN', {}, ctx, false);
    return { result, permissions: [...(await this.rbac.permissionsFor(result.user.roles))].sort() };
  }

  async me(user: AuthUser) {
    const u = await this.prisma.user.findUniqueOrThrow({ where: { id: user.userId }, select: { id: true, fullName: true, email: true } });
    return { id: u.id, full_name: u.fullName, email: u.email, roles: user.roles, permissions: [...(await this.rbac.permissionsFor(user.roles))].sort() };
  }

  /** Lock after 5 failed password/TOTP attempts within 15 minutes. */
  async isLocked(userId: string): Promise<boolean> {
    const since = new Date(Date.now() - LOCKOUT.windowMin * 60_000);
    const lastOk = await this.prisma.auditLog.findFirst({ where: { entityId: userId, action: 'admin.login', createdAt: { gte: since } }, orderBy: { createdAt: 'desc' }, select: { createdAt: true } });
    const failures = await this.prisma.auditLog.count({ where: { entityId: userId, action: 'admin.login_failed', createdAt: { gte: lastOk?.createdAt ?? since } } });
    return failures >= LOCKOUT.maxFailures;
  }

  /** A TOTP code is valid for ~90 s; each time step may be used once (replay protection). */
  private async stepUsed(userId: string, step: number): Promise<boolean> {
    const recent = await this.prisma.auditLog.findMany({
      where: { entityId: userId, action: { in: ['admin.login', 'admin.mfa_enrolled'] }, createdAt: { gte: new Date(Date.now() - 3 * 60_000) } },
      select: { after: true },
    });
    return recent.some((r) => Number((r.after as { step?: number } | null)?.step ?? -1) >= step) || step < currentStep() - 1;
  }

  private async fail(userId: string, stage: 'password' | 'totp', ctx: ClientContext) {
    await this.audit.record(null, 'admin.login_failed', 'user', userId, { after: { stage, ip: ctx.ip ?? null } });
  }
}

/** Random CSRF token for the double-submit cookie. */
export function newCsrfToken(): string {
  return randomBytes(24).toString('base64url');
}
