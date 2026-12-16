import { Reflector } from '@nestjs/core';
import { JwtAuthGuard } from '../../common/auth/jwt-auth.guard.js';
import { EncryptionService } from '../../infra/crypto/encryption.service.js';
import { AdminAuthService } from './admin-auth.service.js';
import { roleKeys } from './auth.service.js';
import { testEnv } from './testing/fakes.js';
import { TokenService } from './token.service.js';
import { base32Decode, base32Encode, hotp, otpauthUrl, verifyTotp } from './totp.js';

const env = testEnv();
const RFC_SECRET = base32Encode(Buffer.from('12345678901234567890'));

describe('TOTP (RFC 4226 / 6238 vectors)', () => {
  it('base32 round-trips', () => {
    expect(RFC_SECRET).toBe('GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ');
    expect(base32Decode(RFC_SECRET).toString()).toBe('12345678901234567890');
  });

  it('matches the RFC HOTP values', () => {
    const key = Buffer.from('12345678901234567890');
    expect([0, 1, 2, 9].map((c) => hotp(key, c))).toEqual(['755224', '287082', '359152', '520489']);
  });

  it('accepts the current step ±1 and returns which step matched', () => {
    const t = 59_000; // step 1 → 287082 (RFC 6238, last 6 digits of 94287082)
    expect(verifyTotp(RFC_SECRET, '287082', t)).toBe(1);
    expect(verifyTotp(RFC_SECRET, '287082', t + 30_000)).toBe(1); // drift tolerance
    expect(verifyTotp(RFC_SECRET, '287082', t + 90_000)).toBeNull();
    expect(verifyTotp(RFC_SECRET, '000000', t)).toBeNull();
    expect(verifyTotp(RFC_SECRET, '28708', t)).toBeNull();
  });

  it('builds an authenticator URL', () => {
    expect(otpauthUrl('ABC', 'ops@bkevents.in')).toBe('otpauth://totp/BK%20Events%20Admin%3Aops%40bkevents.in?secret=ABC&issuer=BK%20Events%20Admin&algorithm=SHA1&digits=6&period=30');
  });
});

describe('admin roles never leak into app tokens', () => {
  const user = { roles: [{ role: { key: 'CUSTOMER', scope: 'CUSTOMER' } }, { role: { key: 'SUPER_ADMIN', scope: 'ADMIN' } }] };
  it('filters by app', () => {
    expect(roleKeys(user, 'CUSTOMER')).toEqual(['CUSTOMER']);
    expect(roleKeys(user, 'VENDOR')).toEqual(['CUSTOMER']);
    expect(roleKeys(user, 'ADMIN')).toEqual(['SUPER_ADMIN']);
  });
});

describe('purpose tokens', () => {
  it('are not access tokens and vice versa', async () => {
    const tokens = new TokenService(env);
    await tokens.onModuleInit();
    const mfa = await tokens.signPurpose('u1', 'admin_mfa', 300);
    await expect(tokens.verifyAccess(mfa)).rejects.toMatchObject({ code: 'UNAUTHENTICATED' });
    const access = await tokens.signAccess({ userId: 'u1', app: 'ADMIN', roles: [], sessionId: 's' });
    await expect(tokens.verifyPurpose(access, 'admin_mfa')).rejects.toMatchObject({ code: 'UNAUTHENTICATED' });
    await expect(tokens.verifyPurpose(mfa, 'other')).rejects.toBeTruthy();
    await expect(tokens.verifyPurpose(mfa, 'admin_mfa')).resolves.toMatchObject({ sub: 'u1' });
  });
});

describe('AdminAuthService', () => {
  async function setup(opts: { failures?: number; enrolled?: string | null; scope?: string; usedStep?: number; mfa?: boolean } = {}) {
    const argon2 = (await import('argon2')).default;
    const hash = await argon2.hash('correct horse battery');
    const crypto = new EncryptionService(env);
    const user = {
      id: 'a1', email: 'ops@bkevents.in', status: 'ACTIVE', passwordHash: hash,
      mfaSecretEnc: opts.enrolled ? crypto.encrypt(opts.enrolled) : null,
      roles: [{ role: { key: opts.scope === 'CUSTOMER' ? 'CUSTOMER' : 'OPERATIONS_ADMIN', scope: opts.scope ?? 'ADMIN' } }],
    };
    const audits: any[] = [];
    const prisma: any = {
      user: { findFirst: vi.fn(async () => user), update: vi.fn(async ({ data }: any) => Object.assign(user, data)) },
      auditLog: {
        findFirst: vi.fn(async () => null),
        count: vi.fn(async () => opts.failures ?? 0),
        findMany: vi.fn(async () => (opts.usedStep === undefined ? [] : [{ after: { step: opts.usedStep } }])),
      },
    };
    const tokens = new TokenService(env);
    await tokens.onModuleInit();
    const auth: any = { completeLogin: vi.fn(async () => ({ access_token: 'at', refresh_token: 'rt', expires_in: 900, user: { roles: ['OPERATIONS_ADMIN'] } })) };
    const audit: any = { record: vi.fn(async (_a: unknown, action: string) => void audits.push(action)) };
    const rbac: any = { permissionsFor: vi.fn(async () => new Set(['booking:read'])) };
    const svcEnv = testEnv({ ADMIN_MFA_REQUIRED: opts.mfa === false ? 'false' : 'true' });
    return { svc: new AdminAuthService(prisma, tokens, auth, crypto, audit, rbac, svcEnv), user, audits, auth, tokens };
  }

  it('rejects wrong passwords and non-admins with the same message, counting failures for admins', async () => {
    const a = await setup();
    await expect(a.svc.login('ops@bkevents.in', 'wrong', {})).rejects.toMatchObject({ code: 'INVALID_CREDENTIALS' });
    expect(a.audits).toEqual(['admin.login_failed']);
    const c = await setup({ scope: 'CUSTOMER' });
    await expect(c.svc.login('ops@bkevents.in', 'correct horse battery', {})).rejects.toMatchObject({ code: 'INVALID_CREDENTIALS' });
  });

  it('locks after 5 failures in 15 minutes', async () => {
    const { svc } = await setup({ failures: 5 });
    await expect(svc.login('ops@bkevents.in', 'correct horse battery', {})).rejects.toMatchObject({ code: 'RATE_LIMITED', status: 429 });
  });

  it('first sign-in enrols an authenticator; the code confirms enrolment and opens an ADMIN session', async () => {
    const { svc, user, auth, audits } = await setup();
    const step1: any = await svc.login('ops@bkevents.in', 'correct horse battery', {});
    expect(step1).toMatchObject({ mfa_enrolled: false, enrolment: { otpauth_url: expect.stringContaining('otpauth://totp/') } });
    const key = base32Decode(step1.enrolment!.secret);
    const code = hotp(key, Math.floor(Date.now() / 30_000));
    const out = await svc.verifyMfa(step1.mfa_token, code, {});
    expect(user.mfaSecretEnc).toBeTruthy();
    expect(auth.completeLogin).toHaveBeenCalledWith(user, 'ADMIN', {}, {}, false);
    expect(out.permissions).toEqual(['booking:read']);
    expect(audits).toContain('admin.mfa_enrolled');
  });

  it('password-only mode (default): a correct password opens the ADMIN session, no authenticator', async () => {
    const { svc, auth, audits } = await setup({ mfa: false });
    const out: any = await svc.login('ops@bkevents.in', 'correct horse battery', {});
    expect(out.session.permissions).toEqual(['booking:read']);
    expect(out.mfa_token).toBeUndefined();
    expect(auth.completeLogin).toHaveBeenCalledWith(expect.objectContaining({ id: 'a1' }), 'ADMIN', {}, {}, false);
    expect(audits).toEqual(['admin.login']);
    // wrong password and lockout still apply
    await expect((await setup({ mfa: false })).svc.login('ops@bkevents.in', 'wrong', {})).rejects.toMatchObject({ code: 'INVALID_CREDENTIALS' });
    await expect((await setup({ mfa: false, failures: 5 })).svc.login('ops@bkevents.in', 'correct horse battery', {})).rejects.toMatchObject({ code: 'RATE_LIMITED' });
  });

  it('enrolled admins need a fresh code; reused codes are refused', async () => {
    const secret = 'JBSWY3DPEHPK3PXP';
    const step = Math.floor(Date.now() / 30_000);
    const code = hotp(base32Decode(secret), step);
    const ok = await setup({ enrolled: secret });
    const { mfa_token } = (await ok.svc.login('ops@bkevents.in', 'correct horse battery', {})) as any;
    await expect(ok.svc.verifyMfa(mfa_token, code, {})).resolves.toBeTruthy();

    const replay = await setup({ enrolled: secret, usedStep: step });
    const t2: any = await replay.svc.login('ops@bkevents.in', 'correct horse battery', {});
    await expect(replay.svc.verifyMfa(t2.mfa_token, code, {})).rejects.toMatchObject({ code: 'INVALID_CREDENTIALS' });
  });
});

describe('JwtAuthGuard cookie auth', () => {
  async function run(opts: { method: string; app: 'ADMIN' | 'CUSTOMER'; csrfHeader?: string }) {
    const tokens = new TokenService(env);
    await tokens.onModuleInit();
    const at = await tokens.signAccess({ userId: 'a1', app: opts.app, roles: [], sessionId: 's' });
    const req: any = { method: opts.method, headers: { cookie: `bk_admin_at=${at}; bk_csrf=abc`, ...(opts.csrfHeader && { 'x-csrf-token': opts.csrfHeader }) } };
    const guard = new JwtAuthGuard(new Reflector(), tokens, { isSessionActive: async () => true } as any);
    const ctx: any = { getHandler: () => () => {}, getClass: () => class {}, switchToHttp: () => ({ getRequest: () => req }) };
    return guard.canActivate(ctx);
  }

  it('allows safe requests with the admin cookie', async () => {
    await expect(run({ method: 'GET', app: 'ADMIN' })).resolves.toBe(true);
  });

  it('requires the CSRF header on state-changing requests', async () => {
    await expect(run({ method: 'POST', app: 'ADMIN' })).rejects.toMatchObject({ message: 'CSRF check failed' });
    await expect(run({ method: 'POST', app: 'ADMIN', csrfHeader: 'wrong' })).rejects.toMatchObject({ status: 401 });
    await expect(run({ method: 'POST', app: 'ADMIN', csrfHeader: 'abc' })).resolves.toBe(true);
  });

  it('never accepts a non-admin token from the cookie', async () => {
    await expect(run({ method: 'GET', app: 'CUSTOMER' })).rejects.toMatchObject({ status: 401 });
  });
});
