import { testEnv } from '../auth/testing/fakes.js';
import { comparePayment, istDay, istYesterday, ReconciliationService } from './reconciliation.service.js';

describe('comparePayment', () => {
  const gw = (p: Record<string, unknown> = {}) => ({ id: 'pay_1', order_id: 'order_1', amount: 3_563_482, status: 'captured', notes: { booking_code: 'BKE-1' }, ...p }) as any;
  const local = (p: Record<string, unknown> = {}) => ({ id: 'p1', status: 'CAPTURED', amountMinor: 3_563_482n, ...p });

  it('matches, repairs missed captures and flags real problems', () => {
    expect(comparePayment(gw(), local())).toMatchObject({ status: 'MATCHED' });
    expect(comparePayment(gw(), local({ status: 'CREATED' }))).toMatchObject({ status: 'REPAIRED', needsRepair: true });
    expect(comparePayment(gw({ amount: 100 }), local())).toMatchObject({ status: 'MISMATCH', reason: 'amount_mismatch' });
    expect(comparePayment(gw({ status: 'failed' }), local())).toMatchObject({ status: 'MISMATCH', reason: 'captured_locally_not_at_gateway' });
    expect(comparePayment(gw(), null)).toMatchObject({ status: 'MISMATCH', reason: 'unknown_order' });
  });

  it('ignores other integrations’ orders and failures on both sides', () => {
    expect(comparePayment(gw({ notes: {} }), null)).toBeNull();
    expect(comparePayment(gw({ status: 'failed' }), local({ status: 'FAILED' }))).toBeNull();
  });
});

describe('IST days', () => {
  it('maps a calendar day to its UTC window', () => {
    expect(istDay('2026-12-20')).toEqual({ from: new Date('2026-12-19T18:30:00Z'), to: new Date('2026-12-20T18:30:00Z') });
    expect(istYesterday(new Date('2026-12-21T02:00:00Z'))).toBe('2026-12-20'); // 07:30 IST on the 21st
  });
});

describe('ReconciliationService.run', () => {
  function setup(opts: { run?: Record<string, unknown> | null; feeDuplicate?: boolean } = {}) {
    const items: any[] = [];
    const posted: any[] = [];
    const tx: any = {
      gatewayReconItem: {
        create: vi.fn(async ({ data }: any) => {
          if (opts.feeDuplicate) throw Object.assign(new Error('dup'), { cause: { code: '23505' } });
          items.push(data);
        }),
      },
    };
    const prisma: any = {
      gatewayReconRun: {
        findUnique: vi.fn(async () => opts.run ?? null),
        upsert: vi.fn(async () => ({ id: 'run1' })),
        update: vi.fn(),
      },
      gatewayReconItem: { upsert: vi.fn(async ({ create }: any) => void items.push(create)) },
      payment: {
        findMany: vi.fn(async ({ where }: any) =>
          where.gatewayOrderId
            ? [{ id: 'p1', status: 'CREATED', amountMinor: 3_563_482n, gatewayOrderId: 'order_1' }]
            : [{ id: 'p9', gatewayPaymentId: 'pay_9' }],
        ),
        findUnique: vi.fn(async () => ({ id: 'p1', bookingId: 'b1' })),
      },
      refund: { findMany: vi.fn(async () => [{ id: 'r1', gatewayRefundId: 'rfnd_1', payment: { gatewayPaymentId: 'pay_1' } }]), findUnique: vi.fn() },
      outboxEvent: { create: vi.fn() },
      $transaction: (fn: any) => fn(tx),
    };
    const gateway: any = {
      name: 'RAZORPAY',
      listPayments: vi.fn(async () => [{ id: 'pay_1', order_id: 'order_1', amount: 3_563_482, status: 'captured', method: 'upi' }]),
      fetchPayment: vi.fn(async () => ({ id: 'pay_9', status: 'failed' })),
      fetchRefund: vi.fn(async () => ({ id: 'rfnd_1', status: 'processed', acquirer_data: { arn: 'ARN1' } })),
      settlementReport: vi.fn(async () => [{ entity_id: 'pay_1', type: 'payment', amount: 3_563_482, fee: 84_101, tax: 12_829, settlement_id: 'setl_1', settled_at: 0 }]),
    };
    const payments: any = { markCaptured: vi.fn(async () => ({ confirmed: true, refunded: false })) };
    const refunds: any = { markProcessed: vi.fn(), markFailed: vi.fn() };
    const ledger: any = { post: vi.fn(async (_tx: unknown, lines: unknown) => void posted.push(lines)) };
    const svc = new ReconciliationService(prisma, gateway, payments, refunds, ledger, { record: vi.fn() } as any, testEnv());
    return { svc, prisma, gateway, payments, refunds, items, posted };
  }

  it('repairs a missed webhook, flags a payment missing at the gateway, finalises a stuck refund and posts fees', async () => {
    const { svc, payments, refunds, posted, prisma } = setup();
    const out = await svc.run('2026-12-20');
    expect(payments.markCaptured).toHaveBeenCalledWith('p1', expect.objectContaining({ id: 'pay_1' }));
    expect(refunds.markProcessed).toHaveBeenCalledWith({ refundId: 'r1' }, 'ARN1');
    expect(out.summary).toMatchObject({ REPAIRED: 2, MISMATCH: 1, fees_posted: 1, fees_minor: 84_101 });
    expect(posted[0].map((l: any) => [l.account.key, l.direction, l.amountMinor])).toEqual([
      ['gateway_fees', 'D', 71_272n],
      ['gst_input_credit', 'D', 12_829n],
      ['gateway_clearing', 'C', 84_101n],
    ]);
    expect(prisma.outboxEvent.create).toHaveBeenCalled(); // mismatch alert to finance
  });

  it('posts each gateway fee only once across re-runs', async () => {
    const { svc, posted } = setup({ feeDuplicate: true });
    const out = await svc.run('2026-12-20', true);
    expect(posted).toHaveLength(0);
    expect(out.summary).toMatchObject({ fees_posted: 0 });
  });

  it('returns a completed day without re-running unless forced; refuses concurrent runs', async () => {
    const done = setup({ run: { status: 'DONE', summary: { MATCHED: 3 }, startedAt: new Date() } });
    await expect(done.svc.run('2026-12-20')).resolves.toEqual({ date: '2026-12-20', status: 'DONE', summary: { MATCHED: 3 } });
    expect(done.gateway.listPayments).not.toHaveBeenCalled();
    const running = setup({ run: { status: 'RUNNING', startedAt: new Date() } });
    await expect(running.svc.run('2026-12-20')).rejects.toMatchObject({ code: 'IN_USE' });
  });

  it('the scheduler waits until 06:00 IST', async () => {
    const { svc, gateway } = setup();
    await svc.tick(new Date('2026-12-20T23:00:00Z')); // 04:30 IST
    expect(gateway.listPayments).not.toHaveBeenCalled();
    await svc.tick(new Date('2026-12-21T01:00:00Z')); // 06:30 IST
    expect(gateway.listPayments).toHaveBeenCalled();
  });
});

describe('ReconciliationService.resolve', () => {
  it('keeps the note on the item and only resolves open mismatches', async () => {
    const updateMany = vi.fn(async () => ({ count: 1 }));
    const prisma: any = { gatewayReconItem: { findFirst: vi.fn(async ({ where }: any) => (where.id === 'i1' ? { detail: { reason: 'missing_at_gateway' } } : null)), updateMany } };
    const svc = new ReconciliationService(prisma, {} as any, {} as any, {} as any, {} as any, { record: vi.fn() } as any, {} as any);
    await expect(svc.resolve({ userId: 'a1' } as any, 'i1', ' Refunded manually on dashboard ')).resolves.toEqual({ id: 'i1', status: 'RESOLVED' });
    expect((updateMany.mock.calls[0] as any)[0].data.detail).toEqual({ reason: 'missing_at_gateway', resolution_note: 'Refunded manually on dashboard' });
    await expect(svc.resolve({ userId: 'a1' } as any, 'nope', 'x note')).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
});
