import { NotificationPreferencesService } from './notification-preferences.service.js';
import { UsersService } from './users.service.js';

const ME = { userId: 'u1', app: 'CUSTOMER' as const, roles: ['CUSTOMER'], sessionId: 's1' };

function setup(opts: { phone?: string | null; customerActive?: number; vendorActive?: number } = {}) {
  const calls: string[] = [];
  const otp = { verify: vi.fn(async () => {}), send: vi.fn(async () => ({ expires_in: 300, resend_after: 30 })) };
  const prisma: any = {
    user: {
      findFirst: vi.fn(async ({ where }: any) => (where.NOT ? null : { phone: opts.phone === undefined ? '+919800000001' : opts.phone })),
      update: vi.fn(() => (calls.push('user.update'), {})),
    },
    booking: {
      count: vi.fn(async ({ where }: any) => (where.customerId ? opts.customerActive ?? 0 : opts.vendorActive ?? 0)),
    },
    userIdentity: { deleteMany: vi.fn(() => (calls.push('identities.delete'), {})) },
    deviceToken: { deleteMany: vi.fn(() => (calls.push('devices.delete'), {})) },
    authSession: { updateMany: vi.fn(() => (calls.push('sessions.revoke'), {})) },
    auditLog: { create: vi.fn(() => (calls.push('audit'), {})) },
    $transaction: vi.fn(async (ops: unknown[]) => ops),
  };
  return { svc: new UsersService(prisma, otp as any), prisma, otp, calls };
}

describe('UsersService.deleteAccount', () => {
  it('verifies OTP against the current phone and soft-deletes in one transaction', async () => {
    const { svc, otp, prisma, calls } = setup();
    await svc.deleteAccount(ME, { code: '123456', reason: 'done' });
    expect(otp.verify).toHaveBeenCalledWith('+919800000001', 'DELETE_ACCOUNT', '123456');
    expect(prisma.user.update.mock.calls[0][0].data).toMatchObject({ status: 'DELETED' });
    expect(calls).toEqual(['user.update', 'identities.delete', 'devices.delete', 'sessions.revoke', 'audit']);
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
  });

  it('requires a code when the account has a phone', async () => {
    const { svc } = setup();
    await expect(svc.deleteAccount(ME, {})).rejects.toMatchObject({ code: 'BUSINESS_RULE', status: 422 });
  });

  it('accepts typed confirmation for phone-less (Google/email) accounts', async () => {
    const { svc, otp } = setup({ phone: null });
    await expect(svc.deleteAccount(ME, { confirm: 'nope' })).rejects.toMatchObject({ code: 'BUSINESS_RULE' });
    await svc.deleteAccount(ME, { confirm: 'DELETE' });
    expect(otp.verify).not.toHaveBeenCalled();
  });

  it.each([
    [{ customerActive: 1 }],
    [{ vendorActive: 2 }],
  ])('blocks deletion with active bookings %o', async (opts) => {
    const { svc, prisma } = setup(opts);
    await expect(svc.deleteAccount(ME, { code: '123456' })).rejects.toMatchObject({ code: 'HAS_ACTIVE_BOOKINGS', status: 409 });
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });
});

describe('UsersService.requestOtp', () => {
  it('rejects a phone already used by another account', async () => {
    const { svc, prisma } = setup();
    prisma.user.findFirst = vi.fn(async () => ({ id: 'other' }));
    await expect(svc.requestOtp(ME, 'CHANGE_PHONE', '+919811111111')).rejects.toMatchObject({ code: 'PHONE_TAKEN' });
  });
});

describe('NotificationPreferencesService', () => {
  function prefs(saved: any[] = []) {
    const upserts: any[] = [];
    const prisma: any = {
      notificationPreference: { findMany: async () => saved, upsert: (a: any) => (upserts.push(a), a) },
      $transaction: async (ops: unknown[]) => ops,
    };
    return { svc: new NotificationPreferencesService(prisma), upserts };
  }

  it('applies defaults: promotions off on SMS/WhatsApp, transactional push locked on', async () => {
    const list = await prefs().svc.get('u1');
    const find = (c: string, t: string) => list.find((p) => p.channel === c && p.topic === t)!;
    expect(find('SMS', 'PROMOTIONS').enabled).toBe(false);
    expect(find('EMAIL', 'PROMOTIONS').enabled).toBe(true);
    expect(find('PUSH', 'BOOKINGS')).toMatchObject({ enabled: true, locked: true });
  });

  it('ignores attempts to disable locked preferences', async () => {
    const { svc, upserts } = prefs();
    await svc.set('u1', [
      { channel: 'PUSH', topic: 'BOOKINGS', enabled: false },
      { channel: 'EMAIL', topic: 'CHAT', enabled: false },
    ]);
    expect(upserts).toHaveLength(1);
    expect(upserts[0].create).toMatchObject({ channel: 'EMAIL', topic: 'CHAT', enabled: false });
  });
});
