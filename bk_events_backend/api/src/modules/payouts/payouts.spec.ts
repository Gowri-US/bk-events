import { CommissionsService, computeDeductions } from '../payments/commissions.service.js';
import { allocatePayout, availableForPayout, PayoutsService } from './payouts.service.js';

const SNAP = { rate_bps: 600, min_minor: null, max_minor: null, vendor_gst_registered: true };
const ADMIN_A = { userId: 'admA', app: 'ADMIN' as const, roles: ['FINANCE_ADMIN'], sessionId: 's' };
const ADMIN_B = { userId: 'admB', app: 'ADMIN' as const, roles: ['FINANCE_ADMIN'], sessionId: 's' };

describe('commission deductions (docs/01 §4.3)', () => {
  it('auditorium: 6 % on ₹1,20,000 taxable, ₹1,41,600 gross', () => {
    const d = computeDeductions(12_000_000n, 14_160_000n, SNAP);
    expect(d).toEqual({ commission: 720_000n, commissionGst: 129_600n, tcs: 120_000n, tds: 14_160n, total: 983_760n });
    // Vendor net = ₹1,41,600 − ₹9,837.60 = ₹1,31,762.40 (doc rounds TDS to ₹142 → ₹1,31,762)
    expect(14_160_000n - d.total).toBe(13_176_240n);
  });

  it('no TCS for vendors without GST registration (docs/13 example B)', () => {
    const d = computeDeductions(8_500_000n, 8_500_000n, { ...SNAP, rate_bps: 1000, vendor_gst_registered: false });
    expect(d).toEqual({ commission: 850_000n, commissionGst: 153_000n, tcs: 0n, tds: 8_500n, total: 1_011_500n });
  });

  it('applies rule min/max caps', () => {
    expect(computeDeductions(100_000n, 100_000n, { ...SNAP, min_minor: 50_000 }).commission).toBe(50_000n);
    expect(computeDeductions(100_000_000n, 100_000_000n, { ...SNAP, max_minor: 1_000_000 }).commission).toBe(1_000_000n);
  });
});

describe('CommissionsService.snapshotFor resolution order', () => {
  function svc(opts: { override?: number | null; rules?: Record<string, number>; categoryDefault?: number | null; plan?: string | null }) {
    const prisma: any = {
      service: {
        findUniqueOrThrow: async () => ({
          vendor: { id: 'v1', gstin: '27AAPFU0939F1ZV', commissionOverrideBps: opts.override ?? null, subscriptionPlanId: opts.plan ?? null },
          category: { id: 'sub', parentId: 'main', defaultCommissionBps: opts.categoryDefault ?? null },
        }),
      },
      commissionRule: {
        findFirst: async ({ where }: any) => {
          const rate = opts.rules?.[`${where.scope}:${where.scopeId}`];
          return rate === undefined ? null : { id: `r-${where.scope}`, rateBps: rate, minMinor: null, maxMinor: null };
        },
      },
    };
    return new CommissionsService(prisma, {} as any);
  }

  it('vendor override beats everything', async () => {
    await expect(svc({ override: 400, rules: { 'VENDOR:v1': 500 } }).snapshotFor('s')).resolves.toMatchObject({ rate_bps: 400, source: 'VENDOR_OVERRIDE' });
  });

  it('then vendor rule, plan rule, subcategory rule, main category rule', async () => {
    await expect(svc({ rules: { 'VENDOR:v1': 500, 'CATEGORY:sub': 700 } }).snapshotFor('s')).resolves.toMatchObject({ rate_bps: 500, source: 'VENDOR_RULE' });
    await expect(svc({ plan: 'gold', rules: { 'PLAN:gold': 450, 'CATEGORY:sub': 700 } }).snapshotFor('s')).resolves.toMatchObject({ rate_bps: 450, source: 'PLAN_RULE' });
    await expect(svc({ rules: { 'CATEGORY:main': 800 } }).snapshotFor('s')).resolves.toMatchObject({ rate_bps: 800, source: 'CATEGORY_RULE' });
  });

  it('falls back to category default, platform rule, then 10 %', async () => {
    await expect(svc({ categoryDefault: 600 }).snapshotFor('s')).resolves.toMatchObject({ rate_bps: 600, source: 'CATEGORY_DEFAULT', vendor_gst_registered: true });
    await expect(svc({ rules: { 'PLATFORM:null': 900 } }).snapshotFor('s')).resolves.toMatchObject({ rate_bps: 900, source: 'PLATFORM_RULE' });
    await expect(svc({}).snapshotFor('s')).resolves.toMatchObject({ rate_bps: 1000, source: 'PLATFORM_DEFAULT' });
  });
});

describe('payout eligibility', () => {
  const row = (bookingId: string, status: string, eligible: bigint, pending: bigint, debits: bigint) => ({ bookingId, status, eligibleCredits: eligible, pendingCredits: pending, debits });

  it('pays settled bookings past the dispute window, nets debts, skips pending/disputed', () => {
    const { items, availableMinor } = availableForPayout(
      [
        row('done', 'COMPLETED', 14_160_000n, 0n, 983_760n), // ₹1,31,762.40 ready
        row('soon', 'COMPLETED', 0n, 5_000_000n, 0n), // dispute window still open
        row('disputed', 'DISPUTED', 3_000_000n, 0n, 0n),
        row('upcoming', 'CONFIRMED', 3_540_000n, 0n, 0n), // event not delivered yet
        row('offline', 'COMPLETED', 0n, 0n, 200_000n), // commission on offline balance → owes ₹2,000
      ],
      0n,
    );
    expect(items).toEqual([{ bookingId: 'done', amountMinor: 13_176_240n }, { bookingId: 'offline', amountMinor: -200_000n }]);
    expect(availableMinor).toBe(12_976_240n);
  });

  it('allocates debts first, then credits; last credit may be partial', () => {
    const items = [{ bookingId: 'a', amountMinor: 1_000_000n }, { bookingId: 'b', amountMinor: 500_000n }, { bookingId: 'debt', amountMinor: -200_000n }];
    const out = allocatePayout(items, 900_000n);
    expect(out).toEqual([{ bookingId: 'debt', amountMinor: -200_000n }, { bookingId: 'a', amountMinor: 1_000_000n }, { bookingId: 'b', amountMinor: 100_000n }]);
    expect(out.reduce((n, i) => n + i.amountMinor, 0n)).toBe(900_000n);
  });
});

describe('PayoutsService', () => {
  function setup(p: Record<string, unknown>, items: Array<{ bookingId: string; amountMinor: bigint }> = [{ bookingId: 'b1', amountMinor: 60_000_000n }]) {
    const posted: any[] = [];
    const tx: any = {
      $queryRaw: vi.fn(async () => [{ id: 'p1', status: 'APPROVED', vendor_id: 'v1', amount_minor: 60_000_000n, approved_by: 'admA', ...p }]),
      payoutItem: { findMany: vi.fn(async () => items) },
      payout: { update: vi.fn() },
      outboxEvent: { create: vi.fn() },
    };
    const prisma: any = { $transaction: (fn: any) => fn(tx) };
    const ledger: any = { post: vi.fn(async (_tx: unknown, lines: unknown, refs: unknown) => void posted.push({ lines, refs })) };
    const audit: any = { record: vi.fn() };
    return { svc: new PayoutsService(prisma, ledger, audit), posted, tx };
  }

  it('four-eyes: the approver cannot also execute a payout above ₹5 lakh', async () => {
    await expect(setup({}).svc.markPaid(ADMIN_A, 'p1', 'UTR123456')).rejects.toMatchObject({ status: 403 });
    await expect(setup({}).svc.markPaid(ADMIN_B, 'p1', 'UTR123456')).resolves.toMatchObject({ status: 'PAID' });
  });

  it('marking paid debits the vendor payable per booking (debts are credited back)', async () => {
    const { svc, posted } = setup({ amount_minor: 800_000n }, [{ bookingId: 'a', amountMinor: 1_000_000n }, { bookingId: 'debt', amountMinor: -200_000n }]);
    await svc.markPaid(ADMIN_A, 'p1', 'UTR123456');
    expect(posted.map((x) => x.lines.map((l: any) => [l.account.key, l.direction, l.amountMinor]))).toEqual([
      [['vendor_payable:v1', 'D', 1_000_000n], ['gateway_clearing', 'C', 1_000_000n]],
      [['vendor_payable:v1', 'C', 200_000n], ['gateway_clearing', 'D', 200_000n]],
    ]);
    expect(posted[0].refs).toEqual({ bookingId: 'a', payoutId: 'p1' });
  });

  it('only approved payouts can be marked paid', async () => {
    await expect(setup({ status: 'REQUESTED' }).svc.markPaid(ADMIN_B, 'p1', 'UTR123456')).rejects.toMatchObject({ code: 'INVALID_STATE_TRANSITION' });
  });
});
