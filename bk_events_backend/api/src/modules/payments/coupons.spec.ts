import { applyDiscount, price, type PricingInput } from '../bookings/pricing.js';
import { CouponsService, discountFor, scopeProblem } from './coupons.service.js';

const NOW = new Date('2026-11-12T06:00:00Z');
const coupon = (p: Record<string, unknown> = {}) => ({
  id: 'c1', code: 'WEDDING10', discountType: 'PERCENT', value: 10, maxDiscountMinor: 500_000n, minOrderMinor: 0n,
  isActive: true, deletedAt: null, startsAt: new Date('2026-11-01'), endsAt: new Date('2026-12-31'), scope: {},
  usageLimit: 100, usedCount: 0, perUserLimit: 1, ...p,
}) as any;
const ctx = { serviceId: 's1', categoryId: 'aud', parentCategoryId: 'venues', cityId: 'tvm', serviceTotalMinor: 14_160_000n };

describe('coupon maths', () => {
  it('percent with cap, flat, never above the service total', () => {
    expect(discountFor(coupon(), 14_160_000n)).toBe(500_000n); // 10% = ₹14,160 capped at ₹5,000
    expect(discountFor(coupon({ maxDiscountMinor: null }), 14_160_000n)).toBe(1_416_000n);
    expect(discountFor(coupon({ discountType: 'FLAT', value: 50_000_000, maxDiscountMinor: null }), 14_160_000n)).toBe(14_160_000n);
  });

  it('scope: dates, minimum order, category (incl. parent), city, listing', () => {
    expect(scopeProblem(coupon(), ctx, NOW)).toBeNull();
    expect(scopeProblem(coupon({ endsAt: new Date('2026-11-10') }), ctx, NOW)).toMatch(/expired/);
    expect(scopeProblem(coupon({ minOrderMinor: 20_000_000n }), ctx, NOW)).toMatch(/above ₹2,00,000/);
    expect(scopeProblem(coupon({ scope: { categories: ['venues'] } }), ctx, NOW)).toBeNull();
    expect(scopeProblem(coupon({ scope: { categories: ['catering'] } }), ctx, NOW)).toMatch(/category/);
    expect(scopeProblem(coupon({ scope: { cities: ['kochi'] } }), ctx, NOW)).toMatch(/city/);
    expect(scopeProblem(coupon({ isActive: false }), ctx, NOW)).toMatch(/not active/);
  });
});

describe('applyDiscount (platform-funded)', () => {
  const base: PricingInput = {
    slot: { name: 'Evening', priceMinor: 12_000_000n }, pkg: null, addons: [], gstBps: 1800, sacCode: null, vendorGstRegistered: true,
    feeMinor: 19_900n, feeGstBps: 1800, advancePct: 25, balanceDueDays: 7, eventStart: new Date('2026-12-20T09:30:00Z'), now: NOW,
  };

  it('keeps the vendor price/GST, reduces what the customer pays, advance first', () => {
    const b = applyDiscount(price(base), 500_000n, 'Coupon WEDDING10');
    expect(b.subtotal_minor).toBe(12_000_000n);
    expect(b.tax_minor).toBe(2_160_000n);
    expect(b.discount_minor).toBe(500_000n);
    expect(b.total_minor).toBe(14_183_482n - 500_000n);
    expect(b.schedule).toEqual([
      expect.objectContaining({ kind: 'ADVANCE', amount_minor: 3_563_482n - 500_000n, discount_minor: 500_000n }),
      expect.objectContaining({ kind: 'BALANCE', amount_minor: 10_620_000n, discount_minor: 0n }),
    ]);
    expect(b.lines.at(-1)).toMatchObject({ type: 'DISCOUNT', amount_minor: -500_000n });
  });

  it('a discount larger than the advance spills into the balance; the fee is never discounted', () => {
    const b = applyDiscount(price(base), 5_000_000n, 'Coupon BIG');
    expect(b.schedule[0]).toMatchObject({ amount_minor: 23_482n, discount_minor: 3_540_000n }); // only the fee left to pay now
    expect(b.schedule[1]).toMatchObject({ amount_minor: 10_620_000n - 1_460_000n, discount_minor: 1_460_000n });
  });
});

describe('CouponsService', () => {
  function setup(opts: { mine?: number; prior?: number; c?: Record<string, unknown>; funded?: bigint; claimed?: boolean } = {}) {
    const posted: any[] = [];
    const prisma: any = {
      coupon: { findFirst: vi.fn(async () => coupon(opts.c)), findUniqueOrThrow: vi.fn(async () => ({ perUserLimit: 1 })) },
      couponRedemption: {
        count: vi.fn(async () => opts.mine ?? 0),
        create: vi.fn(),
        findUnique: vi.fn(async () => ({ id: 'r1', couponId: 'c1', status: 'ACTIVE' })),
        update: vi.fn(),
      },
      booking: {
        count: vi.fn(async () => opts.prior ?? 0),
        findUniqueOrThrow: vi.fn(async () => ({ vendorId: 'v1', code: 'BKE-1', discountMinor: 5_000_000n, priceSnapshot: { breakdown: { schedule: [{ kind: 'ADVANCE', discount_minor: 3_540_000 }] } } })),
      },
      $queryRaw: vi.fn(async (strings: TemplateStringsArray) => (strings.join('').includes('UPDATE coupons') ? (opts.claimed === false ? [] : [{ id: 'c1' }]) : [{ funded: opts.funded ?? 0n }])),
      $executeRaw: vi.fn(),
    };
    const ledger: any = { post: vi.fn(async (_tx: unknown, lines: unknown) => void posted.push(lines)) };
    return { svc: new CouponsService(prisma, ledger, { record: vi.fn() } as any), prisma, posted };
  }

  it('evaluates a valid coupon', async () => {
    await expect(setup().svc.evaluate('wedding10', 'cu', ctx)).resolves.toMatchObject({ discountMinor: 500_000n, label: 'Coupon WEDDING10' });
  });

  it('enforces per-user and first-booking limits', async () => {
    await expect(setup({ mine: 1 }).svc.evaluate('WEDDING10', 'cu', ctx)).rejects.toMatchObject({ code: 'COUPON_INVALID', status: 422 });
    await expect(setup({ prior: 1, c: { scope: { first_booking_only: true } } }).svc.evaluate('WEDDING10', 'cu', ctx)).rejects.toMatchObject({ message: expect.stringMatching(/first booking/) });
  });

  it('redemption fails atomically when the global limit is reached', async () => {
    const full = setup({ claimed: false });
    await expect(full.svc.redeemInTx(full.prisma, 'c1', 'cu', 'b1', 500_000n)).rejects.toMatchObject({ code: 'COUPON_INVALID' });
    expect(full.prisma.couponRedemption.create).not.toHaveBeenCalled();
  });

  it('platform funding: advance gets its share, later captures take the rest', async () => {
    const { svc, prisma } = setup();
    await expect(svc.fundingForCapture(prisma, 'b1', 'ADVANCE')).resolves.toBe(3_540_000n);
    const after = setup({ funded: 3_540_000n });
    await expect(after.svc.fundingForCapture(after.prisma, 'b1', 'BALANCE')).resolves.toBe(1_460_000n);
  });

  it('release frees the usage and claws back funding already booked', async () => {
    const { svc, prisma, posted } = setup({ funded: 3_540_000n });
    await svc.releaseInTx(prisma, 'b1');
    expect(prisma.couponRedemption.update).toHaveBeenCalledWith({ where: { id: 'r1' }, data: { status: 'RELEASED' } });
    expect(posted[0].map((l: any) => [l.account.key, l.direction, l.amountMinor])).toEqual([
      ['vendor_payable:v1', 'D', 3_540_000n],
      ['coupon_expense', 'C', 3_540_000n],
    ]);
  });
});
