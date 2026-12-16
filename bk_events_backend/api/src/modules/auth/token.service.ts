import { Inject, Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { createHash, randomBytes } from 'node:crypto';
import { SignJWT, exportSPKI, generateKeyPair, importPKCS8, importSPKI, jwtVerify, errors, type CryptoKey } from 'jose';
import { ENV, type Env } from '../../config/env.js';
import { AppError } from '../../common/errors/app-error.js';
import type { AuthUser } from './auth.types.js';

const ALG = 'ES256';

/** Access JWT (ES256, short-lived) + opaque refresh tokens stored only as SHA-256 hashes. */
@Injectable()
export class TokenService implements OnModuleInit {
  private readonly logger = new Logger(TokenService.name);
  private privateKey!: CryptoKey;
  private publicKey!: CryptoKey;

  constructor(@Inject(ENV) private readonly env: Env) {}

  async onModuleInit(): Promise<void> {
    if (this.env.JWT_PRIVATE_KEY && this.env.JWT_PUBLIC_KEY) {
      this.privateKey = await importPKCS8(pem(this.env.JWT_PRIVATE_KEY), ALG);
      this.publicKey = await importSPKI(pem(this.env.JWT_PUBLIC_KEY), ALG);
      return;
    }
    // env.ts forbids this branch in staging/production.
    const pair = await generateKeyPair(ALG, { extractable: true });
    this.privateKey = pair.privateKey;
    this.publicKey = pair.publicKey;
    this.logger.warn(`Using ephemeral JWT keys (tokens die on restart). Public key:\n${await exportSPKI(pair.publicKey)}`);
  }

  get accessTtlSec(): number {
    return this.env.ACCESS_TOKEN_TTL_SEC;
  }

  signAccess(user: AuthUser): Promise<string> {
    return new SignJWT({ app: user.app, roles: user.roles, sid: user.sessionId })
      .setProtectedHeader({ alg: ALG, kid: this.env.JWT_KID })
      .setSubject(user.userId)
      .setIssuer(this.env.JWT_ISSUER)
      .setIssuedAt()
      .setExpirationTime(`${this.env.ACCESS_TOKEN_TTL_SEC}s`)
      .sign(this.privateKey);
  }

  async verifyAccess(token: string): Promise<AuthUser> {
    try {
      const { payload } = await jwtVerify(token, this.publicKey, { issuer: this.env.JWT_ISSUER, algorithms: [ALG] });
      if (typeof payload.sub !== 'string' || typeof payload.sid !== 'string' || payload.pur !== undefined) throw new Error('bad claims');
      return {
        userId: payload.sub,
        sessionId: payload.sid,
        app: payload.app as AuthUser['app'],
        roles: Array.isArray(payload.roles) ? (payload.roles as string[]) : [],
      };
    } catch (e) {
      if (e instanceof errors.JWTExpired) throw AppError.unauthorized('TOKEN_EXPIRED', 'Access token expired');
      throw AppError.unauthorized('UNAUTHENTICATED', 'Invalid access token');
    }
  }

  /**
   * Short-lived single-purpose token (e.g. "password ok, now enter your authenticator code").
   * Carries `pur` and no session id, so it can never be used as an access token.
   */
  signPurpose(sub: string, purpose: string, ttlSec: number, claims: Record<string, string> = {}): Promise<string> {
    return new SignJWT({ ...claims, pur: purpose })
      .setProtectedHeader({ alg: ALG, kid: this.env.JWT_KID })
      .setSubject(sub)
      .setIssuer(this.env.JWT_ISSUER)
      .setIssuedAt()
      .setExpirationTime(`${ttlSec}s`)
      .sign(this.privateKey);
  }

  async verifyPurpose(token: string, purpose: string): Promise<{ sub: string; claims: Record<string, unknown> }> {
    try {
      const { payload } = await jwtVerify(token, this.publicKey, { issuer: this.env.JWT_ISSUER, algorithms: [ALG] });
      if (payload.pur !== purpose || typeof payload.sub !== 'string') throw new Error('wrong purpose');
      return { sub: payload.sub, claims: payload as Record<string, unknown> };
    } catch {
      throw AppError.unauthorized('UNAUTHENTICATED', 'Sign-in step expired. Start again.');
    }
  }

  newRefreshToken(): string {
    return `rt_${randomBytes(32).toString('base64url')}`;
  }

  hashRefreshToken(token: string): string {
    return createHash('sha256').update(token).digest('hex');
  }
}

function pem(value: string): string {
  return value.replace(/\\n/g, '\n');
}
