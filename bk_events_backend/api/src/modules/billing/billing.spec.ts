import { BillingService, periodEnd, splitGst } from './billing.service.js';

const ADMIN = { userId: 'a1', app: 'ADMIN', roles: [], sessionId: 's' } as any;

function setup(sub: Record<string, unknown>, lastEnd: Date | null = null) {
  const row = { id: 'sub-12345678', vendorId: 'v1', planId: 'p1', status: 'PENDING_PAYMENT', amountMinor: 118_000n, paidAt: null, cancelledAt: null, gatewayPaymentId: null, plan: { interval: 'MONTHLY' }, ...sub };
  const tx: any = {
    $queryRaw: vi.fn(async () => []),
    vendorSubscription: { findUnique: vi.fn(async () => row), findFirst: vi.fn(async () => (lastEnd ? { endsAt: lastEnd } : null)), update: vi.fn(async () => row) },
    vendor: { update: vi.fn() },
    outboxEvent: { create: vi.fn() },
  };
  const view = { ...row, startsAt: new Date(), endsAt: null, createdAt: new Date(), currency: 'INR', paymentMethod: 'CASH', paymentReference: null, plan: { name: { en: 'Growth' }, interval: 'MONTHLY' }, vendor: { id: 'v1', businessName: 'Lotus', status: 'ACTIVE' } };
  const prisma: any = { $transaction: (fn: any) => fn(tx), vendorSubscription: { findUnique: vi.fn(async () => ({ id: row.id })), findUniqueOrThrow: vi.fn(async () => view) } };
  const ledger: any = { post: vi.fn() };
  const audit: any = { record: vi.fn() };
  return { svc: new BillingService(prisma, audit, ledger, {} as any, {} as any, { NODE_ENV: 'test' } as any, {} as any), tx, ledger, audit };
}

describe('subscription dates and tax', () => {
  it('clamps month ends instead of spilling into the next month', () => {
    expect(periodEnd(new Date('2027-01-31T10:00:00Z'), 'MONTHLY').toISOString()).toBe('2027-02-28T10:00:00.000Z');
    expect(periodEnd(new Date('2026-12-15T10:00:00Z'), 'MONTHLY').toISOString()).toBe('2027-01-15T10:00:00.000Z');
    expect(periodEnd(new Date('2028-02-29T10:00:00Z'), 'YEARLY').toISOString()).toBe('2029-02-28T10:00:00.000Z');
  });

  it('splits a GST-inclusive price without losing a paisa', () => {
    expect(splitGst(118_000n)).toEqual({ net: 100_000n, gst: 18_000n });
    const odd = splitGst(99_999n);
    expect(odd.net + odd.gst).toBe(99_999n);
  });
});

describe('set as paid', () => {
  it('starts the plan, switches the vendor to subscription and posts a balanced entry', async () => {
    const { svc, tx, ledger } = setup({});
    await svc.markPaid(ADMIN, 'sub', { method: 'CASH', reference: 'R-1' });
    expect(tx.vendorSubscription.update.mock.calls[0][0].data).toMatchObject({ status: 'ACTIVE', paymentMethod: 'CASH', paymentReference: 'R-1', recordedBy: 'a1' });
    expect(tx.vendor.update.mock.calls[0][0].data).toEqual({ billingMode: 'SUBSCRIPTION', subscriptionPlanId: 'p1' });
    const lines = ledger.post.mock.calls[0][1];
    const sum = (d: string) => lines.filter((l: any) => l.direction === d).reduce((n: bigint, l: any) => n + l.amountMinor, 0n);
    expect(sum('D')).toBe(sum('C'));
  });

  it('an early renewal starts when the paid plan ends', async () => {
    const end = new Date(Date.now() + 10 * 86_400_000);
    const { svc, tx } = setup({}, end);
    await svc.markPaid(ADMIN, 'sub', { method: 'CASH' });
    expect(tx.vendorSubscription.update.mock.calls[0][0].data.startsAt).toEqual(end);
  });

  it('a second click changes nothing; a cancelled one is refused', async () => {
    const paid = setup({ paidAt: new Date() });
    await paid.svc.markPaid(ADMIN, 'sub', { method: 'CASH' });
    expect(paid.tx.vendorSubscription.update).not.toHaveBeenCalled();
    expect(paid.ledger.post).not.toHaveBeenCalled();
    await expect(setup({ cancelledAt: new Date() }).svc.markPaid(ADMIN, 'sub', { method: 'CASH' })).rejects.toMatchObject({ code: 'INVALID_STATE_TRANSITION' });
  });
});

describe('online payment of a subscription', () => {
  it('refuses a wrong amount and ignores a repeated webhook', async () => {
    await expect(setup({}).svc.capturedOnline('order_1', { id: 'pay_1', amount: 1 })).rejects.toMatchObject({ code: 'BUSINESS_RULE' });
    const again = setup({ paidAt: new Date(), gatewayPaymentId: 'pay_1' });
    await expect(again.svc.capturedOnline('order_1', { id: 'pay_1', amount: 118_000 })).resolves.toBe(true);
    expect(again.tx.vendorSubscription.update).not.toHaveBeenCalled();
  });

  it('paid by hand and online: keeps one period and records it for a refund', async () => {
    const { svc, tx, audit } = setup({ paidAt: new Date() });
    await svc.capturedOnline('order_1', { id: 'pay_2', amount: 118_000 });
    expect(tx.vendorSubscription.update).not.toHaveBeenCalled();
    expect(audit.record.mock.calls[0][1]).toBe('subscription.double_payment');
  });
});
