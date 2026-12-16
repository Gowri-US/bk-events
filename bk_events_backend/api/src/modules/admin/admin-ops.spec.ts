import { AdminCustomersService } from './admin-customers.service.js';
import { delta, parsePeriod, previousPeriod } from './dashboard.service.js';
import { toCsv } from './reports.service.js';

const ADMIN = { userId: 'adm', app: 'ADMIN' as const, roles: ['OPERATIONS_ADMIN'], sessionId: 's' };

describe('dashboard periods', () => {
  it('defaults to the last 30 IST days and compares with the 30 before', () => {
    const p = parsePeriod(undefined, '2026-11-30', new Date('2026-12-01T00:00:00Z'));
    expect(p.to.toISOString()).toBe('2026-11-30T18:30:00.000Z'); // end of 30 Nov IST
    expect((p.to.getTime() - p.from.getTime()) / 86_400_000).toBe(30);
    const prev = previousPeriod(p);
    expect(prev.to).toEqual(p.from);
    expect(prev.to.getTime() - prev.from.getTime()).toBe(p.to.getTime() - p.from.getTime());
  });

  it('validates ranges', () => {
    expect(() => parsePeriod('2026-12-10', '2026-12-01')).toThrow(expect.objectContaining({ code: 'BUSINESS_RULE' }));
    expect(() => parsePeriod('2024-01-01', '2026-01-01')).toThrow();
  });

  it('computes Δ%', () => {
    expect(delta(150, 100)).toBe(50);
    expect(delta(75, 100)).toBe(-25);
    expect(delta(0, 0)).toBe(0);
    expect(delta(5, 0)).toBeNull();
  });
});

describe('CSV export', () => {
  it('quotes and neutralises spreadsheet formulas', () => {
    const csv = toCsv(['name', 'note', 'amount'], [['=HYPERLINK("http://evil")', 'line1\nline2', 1200.5], ['Lotus, Events', '+91 98470', null]]);
    expect(csv).toBe(
      'name,note,amount\r\n' +
        '"\'=HYPERLINK(""http://evil"")","line1\nline2",1200.5\r\n' +
        '"Lotus, Events",\'+91 98470,\r\n',
    );
  });
});

describe('AdminCustomersService', () => {
  function setup(opts: { active?: number; owned?: number; admin?: boolean } = {}) {
    const ops: string[] = [];
    const record = (name: string) => vi.fn(() => (ops.push(name), {}));
    const prisma: any = {
      user: {
        findFirst: vi.fn(async () => ({ id: 'cu', status: 'ACTIVE', roles: [{ role: { scope: opts.admin ? 'ADMIN' : 'CUSTOMER' } }] })),
        update: vi.fn(({ data }: any) => (ops.push(`user:${data.status}`), {})),
      },
      booking: { count: vi.fn(async () => opts.active ?? 0) },
      vendor: { count: vi.fn(async () => opts.owned ?? 0) },
      userIdentity: { deleteMany: record('identities') },
      deviceToken: { deleteMany: record('devices') },
      address: { updateMany: record('addresses') },
      authSession: { updateMany: record('sessions') },
      notificationPreference: { deleteMany: record('prefs') },
      favourite: { deleteMany: record('favourites') },
      $executeRaw: vi.fn(() => (ops.push('address-pins'), 1)),
      $transaction: vi.fn(async (list: unknown[]) => list),
    };
    const audit: any = { record: vi.fn() };
    return { svc: new AdminCustomersService(prisma, audit), ops, prisma, audit };
  }

  it('suspension ends every session', async () => {
    const { svc, ops } = setup();
    await svc.setStatus(ADMIN, 'cu', 'SUSPENDED', 'fraud check');
    expect(ops).toEqual(['user:SUSPENDED', 'sessions']);
  });

  it('anonymises personal data in one transaction, keeping bookings and money records', async () => {
    const { svc, ops, prisma } = setup();
    await svc.anonymize(ADMIN, 'cu', 'DPDP erasure request #42');
    expect(prisma.user.update.mock.calls[0][0].data).toMatchObject({ fullName: 'Deleted user', phone: null, email: null, status: 'DELETED' });
    expect(ops).toEqual(['user:DELETED', 'identities', 'devices', 'addresses', 'address-pins', 'sessions', 'prefs', 'favourites']);
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
  });

  it('refuses while bookings are active, for vendor owners, and for admin accounts', async () => {
    await expect(setup({ active: 1 }).svc.anonymize(ADMIN, 'cu', 'request')).rejects.toMatchObject({ code: 'HAS_ACTIVE_BOOKINGS' });
    await expect(setup({ owned: 1 }).svc.anonymize(ADMIN, 'cu', 'request')).rejects.toMatchObject({ code: 'BUSINESS_RULE' });
    await expect(setup({ admin: true }).svc.setStatus(ADMIN, 'cu', 'SUSPENDED', 'x')).rejects.toMatchObject({ code: 'BUSINESS_RULE' });
  });
});
