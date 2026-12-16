import { AuthService } from './auth.service.js';
import { TokenService } from './token.service.js';
import { testEnv } from './testing/fakes.js';

const FORM = { full_name: 'Anu Vendor', phone: '+919000000301', email: 'anu@example.com', address: '12 MG Road, Kochi', password: 'SuperSecret#1' };

async function setup(existing: { phone?: string; email?: string } = {}) {
  const env = testEnv();
  const tokens = new TokenService(env);
  await tokens.onModuleInit();
  const created: any[] = [];
  const prisma: any = {
    user: {
      findFirst: async ({ where }: any) => {
        const or: any[] = where.OR ?? [where];
        const hit = or.some((c) => (c.phone && c.phone === existing.phone) || (c.email && c.email === existing.email));
        return hit ? { id: 'other', phone: existing.phone ?? null, email: existing.email ?? null } : null;
      },
      create: async ({ data }: any) => {
        const u = { ...data, id: 'u-new', status: 'ACTIVE', deletedAt: null, locale: 'en', roles: [{ role: { key: 'CUSTOMER', scope: 'CUSTOMER' } }] };
        created.push(data);
        return u;
      },
      update: async () => ({}),
    },
    role: { upsert: async () => ({ id: 'role-customer' }) },
    authSession: { create: async ({ data }: any) => ({ id: 'sess-new', ...data }) },
    $transaction: (fn: (tx: unknown) => Promise<unknown>) => fn(prisma),
  };
  const otp = { sent: [] as any[], verified: [] as any[], fail: false };
  const otpSvc: any = {
    send: async (phone: string, purpose: string, ip?: string) => (otp.sent.push({ phone, purpose, ip }), { expires_in: 300, resend_after: 30 }),
    verify: async (phone: string, purpose: string, code: string) => {
      if (otp.fail) throw Object.assign(new Error('bad code'), { code: 'OTP_INVALID' });
      otp.verified.push({ phone, purpose, code });
    },
  };
  const svc = new AuthService(prisma, tokens, otpSvc, {} as any, env);
  return { svc, otp, created };
}

describe('vendor sign-up: start', () => {
  it('rejects when the phone is already registered, without sending an OTP', async () => {
    const { svc, otp } = await setup({ phone: FORM.phone });
    await expect(svc.startVendorSignup(FORM, '1.2.3.4')).rejects.toMatchObject({ code: 'PHONE_TAKEN' });
    expect(otp.sent).toHaveLength(0);
  });

  it('rejects when the email is already registered', async () => {
    const { svc, otp } = await setup({ email: FORM.email });
    await expect(svc.startVendorSignup(FORM)).rejects.toMatchObject({ code: 'EMAIL_TAKEN' });
    expect(otp.sent).toHaveLength(0);
  });

  it('sends a LOGIN OTP to the phone', async () => {
    const { svc, otp } = await setup();
    await expect(svc.startVendorSignup(FORM, '1.2.3.4')).resolves.toEqual({ expires_in: 300, resend_after: 30 });
    expect(otp.sent).toEqual([{ phone: FORM.phone, purpose: 'LOGIN', ip: '1.2.3.4' }]);
  });
});

describe('vendor sign-up: verify', () => {
  it('creates the user with phone + email identities, hashed password and verified phone', async () => {
    const { svc, created } = await setup();
    await svc.completeVendorSignup({ ...FORM, code: '123456' }, {}, {});
    expect(created).toHaveLength(1);
    const data = created[0];
    expect(data).toMatchObject({ fullName: 'Anu Vendor', phone: FORM.phone, email: FORM.email });
    expect(data.phoneVerifiedAt).toBeInstanceOf(Date);
    expect(data.passwordHash).toBeTruthy();
    expect(data.passwordHash).not.toBe(FORM.password);
    expect(data.identities.create).toEqual(
      expect.arrayContaining([
        { provider: 'PHONE', providerUid: FORM.phone },
        { provider: 'EMAIL', providerUid: FORM.email },
      ]),
    );
  });

  it('returns tokens for the VENDOR app and marks the user new', async () => {
    const { svc } = await setup();
    const res = await svc.completeVendorSignup({ ...FORM, code: '123456' }, {}, {});
    expect(res.access_token).toBeTruthy();
    expect(res.refresh_token).toBeTruthy();
    expect(res.is_new_user).toBe(true);
    expect(res.user).toMatchObject({ phone: FORM.phone, email: FORM.email, full_name: 'Anu Vendor' });
  });

  it('creates nothing when the OTP is wrong', async () => {
    const { svc, otp, created } = await setup();
    otp.fail = true;
    await expect(svc.completeVendorSignup({ ...FORM, code: '000000' }, {}, {})).rejects.toMatchObject({ code: 'OTP_INVALID' });
    expect(created).toHaveLength(0);
  });

  it('refuses a replay after the phone got registered (double tap)', async () => {
    const { svc, created } = await setup({ phone: FORM.phone });
    await expect(svc.completeVendorSignup({ ...FORM, code: '123456' }, {}, {})).rejects.toMatchObject({ code: 'PHONE_TAKEN' });
    expect(created).toHaveLength(0);
  });
});
