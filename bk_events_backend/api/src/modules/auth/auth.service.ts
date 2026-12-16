import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import argon2 from 'argon2';
import { ENV, type Env } from '../../config/env.js';
import { AppError } from '../../common/errors/app-error.js';
import { isUniqueViolation } from '../../common/errors/prisma-errors.js';
import { PrismaService } from '../../infra/prisma/prisma.service.js';
import type { AppKind } from '../../generated/prisma/enums.js';
import { Prisma } from '../../generated/prisma/client.js';
import { GoogleVerifier } from './google-verifier.js';
import { OtpService } from './otp.service.js';
import { TokenService } from './token.service.js';
import type { AuthUser, ClientContext, DeviceInfo, TokenPair } from './auth.types.js';

const DAY_MS = 86_400_000;
const CUSTOMER_ROLE = 'CUSTOMER';
export const ARGON2_OPTS = { type: argon2.argon2id, memoryCost: 65_536, timeCost: 3, parallelism: 1 } as const;

export interface PublicUser {
  id: string;
  full_name: string | null;
  phone: string | null;
  email: string | null;
  locale: string;
  roles: string[];
}

export interface AuthResult extends TokenPair {
  user: PublicUser;
  is_new_user: boolean;
}

/** Fields the vendor app sends at sign-up (address is validated and prefilled into onboarding, not stored here). */
export interface VendorSignupInput {
  full_name: string;
  phone: string;
  email: string;
  address: string;
  password: string;
}

type SignupIdentity = { provider: 'PHONE' | 'EMAIL' | 'GOOGLE'; providerUid: string };

export type UserWithRoles = Prisma.UserGetPayload<{ include: { roles: { include: { role: true } } } }>;
const withRoles = { roles: { include: { role: true } } } as const;

@Injectable()
export class AuthService {
  private dummyHash?: Promise<string>;

  constructor(
    private readonly prisma: PrismaService,
    private readonly tokens: TokenService,
    private readonly otp: OtpService,
    private readonly google: GoogleVerifier,
    @Inject(ENV) private readonly env: Env,
  ) {}

  // ── Phone OTP ──
  async loginWithPhone(phone: string, code: string, app: AppKind, device: DeviceInfo, ctx: ClientContext): Promise<AuthResult> {
    await this.otp.verify(phone, 'LOGIN', code);
    let user = await this.prisma.user.findFirst({ where: { phone, deletedAt: null }, include: withRoles });
    let created = false;
    if (!user) {
      user = await this.createUser({ phone, phoneVerifiedAt: new Date() }, { provider: 'PHONE', providerUid: phone }, () =>
        this.prisma.user.findFirst({ where: { phone, deletedAt: null }, include: withRoles }),
      );
      created = true;
    } else if (!user.phoneVerifiedAt) {
      await this.prisma.user.update({ where: { id: user.id }, data: { phoneVerifiedAt: new Date() } });
    }
    return this.completeLogin(user, app, device, ctx, created || !user.fullName);
  }

  // ── Vendor self sign-up (stateless: the app re-sends the form with the OTP code) ──
  async startVendorSignup(input: VendorSignupInput, ip?: string): Promise<{ expires_in: number; resend_after: number }> {
    await this.assertSignupFree(input.phone, input.email);
    return this.otp.send(input.phone, 'LOGIN', ip);
  }

  async completeVendorSignup(input: VendorSignupInput & { code: string }, device: DeviceInfo, ctx: ClientContext): Promise<AuthResult> {
    await this.otp.verify(input.phone, 'LOGIN', input.code);
    // Re-check after the OTP: a replay or a parallel sign-up must not create a second account.
    await this.assertSignupFree(input.phone, input.email);
    const email = input.email.trim().toLowerCase();
    const passwordHash = await argon2.hash(input.password, ARGON2_OPTS);
    const user = await this.createUser(
      { fullName: input.full_name.trim(), phone: input.phone, phoneVerifiedAt: new Date(), email, passwordHash },
      [
        { provider: 'PHONE', providerUid: input.phone },
        { provider: 'EMAIL', providerUid: email },
      ],
      () => {
        throw AppError.conflict('PHONE_TAKEN', 'An account with this phone or email already exists');
      },
    );
    return this.completeLogin(user, 'VENDOR', device, ctx, true);
  }

  private async assertSignupFree(phone: string, rawEmail: string) {
    const email = rawEmail.trim().toLowerCase();
    const clash = await this.prisma.user.findFirst({ where: { deletedAt: null, OR: [{ phone }, { email }] }, select: { phone: true, email: true } });
    if (!clash) return;
    if (clash.phone === phone) throw AppError.conflict('PHONE_TAKEN', 'This mobile number is already registered. Please log in.');
    throw AppError.conflict('EMAIL_TAKEN', 'This email is already registered. Please log in.');
  }

  // ── Email + password ──
  async registerEmail(email: string, password: string, fullName: string, app: AppKind, device: DeviceInfo, ctx: ClientContext): Promise<AuthResult> {
    const exists = await this.prisma.user.findFirst({ where: { email, deletedAt: null }, select: { id: true } });
    if (exists) throw AppError.conflict('EMAIL_TAKEN', 'An account with this email already exists');
    const passwordHash = await argon2.hash(password, ARGON2_OPTS);
    const user = await this.createUser({ email, passwordHash, fullName }, { provider: 'EMAIL', providerUid: email }, () => {
      throw AppError.conflict('EMAIL_TAKEN', 'An account with this email already exists');
    });
    // TODO(notifications): send email verification link once the mailer exists.
    return this.completeLogin(user, app, device, ctx, true);
  }

  async loginEmail(email: string, password: string, app: AppKind, device: DeviceInfo, ctx: ClientContext): Promise<AuthResult> {
    const user = await this.prisma.user.findFirst({ where: { email, deletedAt: null }, include: withRoles });
    // Verify against a dummy hash when the user is missing so response time doesn't reveal account existence.
    const hash = user?.passwordHash ?? (await (this.dummyHash ??= argon2.hash(randomUUID(), ARGON2_OPTS)));
    const ok = await argon2.verify(hash, password);
    if (!user || !user.passwordHash || !ok) {
      throw AppError.unauthorized('INVALID_CREDENTIALS', 'Incorrect email or password');
    }
    return this.completeLogin(user, app, device, ctx, false);
  }

  // ── Google ──
  async loginGoogle(idToken: string, app: AppKind, device: DeviceInfo, ctx: ClientContext): Promise<AuthResult> {
    const profile = await this.google.verify(idToken);
    const identity = await this.prisma.userIdentity.findUnique({
      where: { provider_providerUid: { provider: 'GOOGLE', providerUid: profile.sub } },
      include: { user: { include: withRoles } },
    });
    if (identity && !identity.user.deletedAt) return this.completeLogin(identity.user, app, device, ctx, false);

    // Google verified the email, so link to an existing account with the same email.
    const byEmail = await this.prisma.user.findFirst({ where: { email: profile.email, deletedAt: null }, include: withRoles });
    if (byEmail) {
      await this.prisma.userIdentity.create({ data: { userId: byEmail.id, provider: 'GOOGLE', providerUid: profile.sub } });
      if (!byEmail.emailVerifiedAt) {
        await this.prisma.user.update({ where: { id: byEmail.id }, data: { emailVerifiedAt: new Date() } });
      }
      return this.completeLogin(byEmail, app, device, ctx, !byEmail.fullName);
    }

    const user = await this.createUser(
      { email: profile.email, emailVerifiedAt: new Date(), fullName: profile.name ?? null, avatarUrl: profile.picture ?? null },
      { provider: 'GOOGLE', providerUid: profile.sub },
      () => this.prisma.user.findFirst({ where: { email: profile.email, deletedAt: null }, include: withRoles }),
    );
    return this.completeLogin(user, app, device, ctx, true);
  }

  // ── Refresh rotation with reuse detection (docs/12 §17.1) ──
  async refresh(refreshToken: string, ctx: ClientContext): Promise<TokenPair> {
    const hash = this.tokens.hashRefreshToken(refreshToken);
    const session = await this.prisma.authSession.findUnique({ where: { refreshTokenHash: hash } });
    if (!session) throw AppError.unauthorized('UNAUTHENTICATED', 'Invalid refresh token');

    if (session.replacedBy || session.revokedAt) {
      if (session.replacedBy) await this.revokeFamily(session.familyId); // stolen token replayed
      throw AppError.unauthorized('REFRESH_REUSED', 'Session is no longer valid. Please sign in again.');
    }
    if (session.expiresAt.getTime() < Date.now()) throw AppError.unauthorized('TOKEN_EXPIRED', 'Session expired');

    const user = await this.prisma.user.findUnique({ where: { id: session.userId }, include: withRoles });
    if (!user || user.deletedAt) throw AppError.unauthorized();
    assertActive(user);

    const newToken = this.tokens.newRefreshToken();
    const newId = randomUUID();
    await this.prisma.$transaction(async (tx) => {
      // Conditional update: only one concurrent refresh with the same token can win.
      const { count } = await tx.authSession.updateMany({
        where: { id: session.id, replacedBy: null, revokedAt: null },
        data: { replacedBy: newId, revokedAt: new Date() },
      });
      if (count !== 1) throw AppError.unauthorized('REFRESH_REUSED', 'Session is no longer valid. Please sign in again.');
      await tx.authSession.create({
        data: {
          id: newId,
          userId: session.userId,
          app: session.app,
          deviceId: session.deviceId,
          deviceName: session.deviceName,
          platform: session.platform,
          ip: ctx.ip,
          userAgent: ctx.userAgent,
          refreshTokenHash: this.tokens.hashRefreshToken(newToken),
          familyId: session.familyId,
          expiresAt: session.expiresAt, // rotation never extends the family's lifetime
        },
      });
    });

    const access = await this.tokens.signAccess({ userId: user.id, app: session.app, roles: roleKeys(user, session.app), sessionId: newId });
    return { access_token: access, expires_in: this.tokens.accessTtlSec, refresh_token: newToken };
  }

  // ── Sessions ──
  async logout(user: AuthUser, allDevices: boolean): Promise<void> {
    const now = new Date();
    if (allDevices) {
      await this.prisma.authSession.updateMany({ where: { userId: user.userId, revokedAt: null }, data: { revokedAt: now } });
      return;
    }
    const current = await this.prisma.authSession.findUnique({ where: { id: user.sessionId }, select: { familyId: true } });
    if (current) await this.revokeFamily(current.familyId);
  }

  async listSessions(user: AuthUser) {
    const rows = await this.prisma.authSession.findMany({
      where: { userId: user.userId, revokedAt: null, expiresAt: { gt: new Date() } },
      orderBy: { createdAt: 'desc' },
      select: { id: true, familyId: true, app: true, deviceName: true, ip: true, createdAt: true },
    });
    return rows.map((r) => ({
      id: r.familyId,
      app: r.app,
      device_name: r.deviceName,
      ip: r.ip,
      last_active_at: r.createdAt,
      current: r.id === user.sessionId,
    }));
  }

  /** `familyId` is the stable session id exposed to clients (individual rows rotate). */
  async revokeSession(user: AuthUser, familyId: string): Promise<void> {
    const { count } = await this.prisma.authSession.updateMany({
      where: { familyId, userId: user.userId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    if (count === 0) throw AppError.notFound('Session');
  }

  /** Used by JwtAuthGuard so logout/revocation takes effect before the access token expires. */
  async isSessionActive(sessionId: string): Promise<boolean> {
    const s = await this.prisma.authSession.findUnique({ where: { id: sessionId }, select: { revokedAt: true, replacedBy: true } });
    // A session rotated moments ago stays valid for its outstanding access token.
    return !!s && (!s.revokedAt || !!s.replacedBy);
  }

  // ── internals ──
  /** Used by AdminAuthService after password + TOTP. */
  async completeLogin(user: UserWithRoles, app: AppKind, device: DeviceInfo, ctx: ClientContext, isNew: boolean): Promise<AuthResult> {
    assertActive(user);
    const refreshToken = this.tokens.newRefreshToken();
    const session = await this.prisma.authSession.create({
      data: {
        userId: user.id,
        app,
        deviceId: device.id,
        deviceName: device.name,
        platform: device.platform ?? null,
        ip: ctx.ip,
        userAgent: ctx.userAgent,
        refreshTokenHash: this.tokens.hashRefreshToken(refreshToken),
        familyId: randomUUID(),
        expiresAt: new Date(Date.now() + this.refreshTtlMs(app)),
      },
    });
    await this.prisma.user.update({ where: { id: user.id }, data: { lastLoginAt: new Date() } });
    const roles = roleKeys(user, app);
    const access = await this.tokens.signAccess({ userId: user.id, app, roles, sessionId: session.id });
    return {
      access_token: access,
      expires_in: this.tokens.accessTtlSec,
      refresh_token: refreshToken,
      is_new_user: isNew,
      user: { id: user.id, full_name: user.fullName, phone: user.phone, email: user.email, locale: user.locale, roles },
    };
  }

  /** Creates user + identity + CUSTOMER role atomically; on a unique-violation race, falls back to `onConflict`. */
  private async createUser(
    data: Prisma.UserCreateInput,
    identity: SignupIdentity | SignupIdentity[],
    onConflict: () => Promise<UserWithRoles | null>,
  ): Promise<UserWithRoles> {
    try {
      return await this.prisma.$transaction(async (tx) => {
        const role = await tx.role.upsert({
          where: { key: CUSTOMER_ROLE },
          create: { key: CUSTOMER_ROLE, name: 'Customer', scope: 'CUSTOMER', isSystem: true },
          update: {},
        });
        return tx.user.create({
          data: { ...data, identities: { create: identity }, roles: { create: { roleId: role.id } } },
          include: withRoles,
        });
      });
    } catch (e) {
      if (!isUniqueViolation(e)) throw e;
      const existing = await onConflict();
      if (!existing) throw e;
      return existing;
    }
  }

  private async revokeFamily(familyId: string): Promise<void> {
    await this.prisma.authSession.updateMany({ where: { familyId, revokedAt: null }, data: { revokedAt: new Date() } });
  }

  private refreshTtlMs(app: AppKind): number {
    return app === 'ADMIN' ? 12 * 3_600_000 : this.env.REFRESH_TOKEN_TTL_DAYS * DAY_MS;
  }
}

/**
 * Admin-scope roles only ever reach tokens issued to the admin web (password + TOTP). An admin who signs in to
 * the customer or vendor app with OTP gets a plain customer token there.
 */
export function roleKeys(user: { roles: Array<{ role: { key: string; scope: string } }> }, app: AppKind): string[] {
  return user.roles.filter((r) => (app === 'ADMIN' ? r.role.scope === 'ADMIN' : r.role.scope !== 'ADMIN')).map((r) => r.role.key);
}

function assertActive(user: { status: string }): void {
  if (user.status !== 'ACTIVE') throw new AppError('ACCOUNT_SUSPENDED', 'This account is not active', HttpStatus.FORBIDDEN);
}

