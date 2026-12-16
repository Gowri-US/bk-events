import { createHmac } from 'node:crypto';
import { testEnv } from '../auth/testing/fakes.js';
import { RazorpayGateway } from './gateway/payment-gateway.js';
import { LedgerService } from './ledger.service.js';
import { allocateRefund, derivePaymentStatus, splitCapture } from './money-rules.js';
import { PaymentsService } from './payments.service.js';
import { RefundsService } from './refunds.service.js';

const env = testEnv({ RAZORPAY_KEY_ID: 'rzp_test_abc', RAZORPAY_KEY_SECRET: 'key_secret', RAZORPAY_WEBHOOK_SECRET: 'hook_secret' });
const CUSTOMER = { userId: 'cu', app: 'CUSTOMER' as const, roles: [], sessionId: 's' };

describe('money rules', () => {
  it('derives payment_status', () => {
    expect(derivePaymentStatus(100n, 0n, 0n, false)).toBe('UNPAID');
    expect(derivePaymentStatus(100n, 25n, 0n, false)).toBe('PARTIALLY_PAID');
    expect(derivePaymentStatus(100n, 100n, 0n, false)).toBe('PAID');
    expect(derivePaymentStatus(100n, 100n, 40n, false)).toBe('PARTIALLY_REFUNDED');
    expect(derivePaymentStatus(100n, 100n, 100n, false)).toBe('REFUNDED');
    expect(derivePaymentStatus(100n, 100n, 0n, true)).toBe('REFUND_PENDING');
  });

  it('takes the whole fee from the first capture only', () => {
    // Advance ₹35,634.82 = ₹35,400 vendor share + ₹199 fee + ₹35.82 GST (docs/13 §18.5)
    expect(splitCapture(3_563_482n, 23_482n, 3_582n, false)).toEqual({ vendorMinor: 3_540_000n, feeNetMinor: 19_900n, feeTaxMinor: 3_582n });
    expect(splitCapture(10_620_000n, 23_482n, 3_582n, true)).toEqual({ vendorMinor: 10_620_000n, feeNetMinor: 0n, feeTaxMinor: 0n });
  });

  it('allocates refunds newest payment first and refuses to over-refund', () => {
    const payments = [
      { id: 'adv', refundable: 3_563_482n, capturedAt: new Date('2026-11-12') },
      { id: 'bal', refundable: 10_620_000n, capturedAt: new Date('2026-12-10') },
    ];
    expect(allocateRefund(12_000_000n, payments)).toEqual([{ paymentId: 'bal', amountMinor: 10_620_000n }, { paymentId: 'adv', amountMinor: 1_380_000n }]);
    expect(() => allocateRefund(20_000_000n, payments)).toThrow();
  });
});

describe('Razorpay signatures', () => {
  const gw = new RazorpayGateway(env);

  it('verifies checkout signature = HMAC(key_secret, order_id|payment_id)', () => {
    const sig = createHmac('sha256', 'key_secret').update('order_ABC123|pay_XYZ789').digest('hex');
    expect(gw.verifyCheckoutSignature('order_ABC123', 'pay_XYZ789', sig)).toBe(true);
    expect(gw.verifyCheckoutSignature('order_ABC123', 'pay_OTHER1', sig)).toBe(false);
  });

  it('verifies webhook signature over the raw body only', () => {
    const body = Buffer.from('{"event":"payment.captured"}');
    const sig = createHmac('sha256', 'hook_secret').update(body).digest('hex');
    expect(gw.verifyWebhookSignature(body, sig)).toBe(true);
    expect(gw.verifyWebhookSignature(Buffer.from('{"event": "payment.captured"}'), sig)).toBe(false); // re-serialised JSON fails
  });
});

describe('LedgerService', () => {
  it('rejects unbalanced posts', async () => {
    await expect(
      new LedgerService().post({} as any, [{ account: { key: 'a', type: 'ASSET' }, direction: 'D', amountMinor: 10n, memo: 'x' }], {}),
    ).rejects.toThrow(/Unbalanced/);
  });
});

function paymentsSetup(opts: { paymentStatus?: string; bookingStatus?: string; amount?: bigint; priorCaptures?: number } = {}) {
  const calls: string[] = [];
  const posted: any[] = [];
  const tx: any = {
    $queryRaw: vi.fn(async (strings: TemplateStringsArray) => {
      const sql = strings.join('?');
      if (sql.includes('FROM payments')) return [{ id: 'p1', status: opts.paymentStatus ?? 'CREATED', booking_id: 'b1', kind: 'ADVANCE', amount_minor: 3_563_482n }];
      return [{ id: 'b1', status: opts.bookingStatus ?? 'AWAITING_PAYMENT', vendor_id: 'v1', total_minor: 14_183_482n, paid_minor: 0n, refunded_minor: 0n, fee_minor: 23_482n, ends_at: new Date('2026-12-20T17:30:00Z'), code: 'BKE-2026-000001' }];
    }),
    payment: { count: vi.fn(async () => opts.priorCaptures ?? 0), update: vi.fn(async () => void calls.push('payment:CAPTURED')) },
    booking: { update: vi.fn(async () => void calls.push('booking:paid')) },
    bookingItem: { findFirst: vi.fn(async () => ({ taxMinor: 3_582n })) },
    outboxEvent: { create: vi.fn(async ({ data }: any) => void calls.push(data.eventType)) },
  };
  const prisma: any = {
    $transaction: (fn: any) => fn(tx),
    $executeRaw: vi.fn(async () => 1),
    paymentEvent: { findUniqueOrThrow: vi.fn(async () => ({ id: 1n, processedAt: null })), update: vi.fn() },
    payment: { findUnique: vi.fn(async () => ({ id: 'p1' })), updateMany: vi.fn() },
  };
  const ledger: any = { post: vi.fn(async (_tx: unknown, lines: unknown, refs: unknown) => (posted.push({ lines, refs }), 'txn')) };
  const refunds: any = {
    createInTx: vi.fn(async () => (calls.push('refund'), { refunded_online_minor: 0, not_refundable_online_minor: 0, refund_ids: [] })),
    refreshPaymentStatus: vi.fn(),
    executePending: vi.fn(async () => 0),
    markProcessed: vi.fn(),
    markFailed: vi.fn(),
  };
  const engine: any = {
    confirmInTx: vi.fn(async () => (calls.push('confirm'), true)),
    recoverLatePaymentInTx: vi.fn(async () => false),
    rejectNowUnavailable: vi.fn(async () => []),
  };
  const gateway = new RazorpayGateway(env);
  const coupons: any = { fundingForCapture: vi.fn(async () => 0n) };
  const svc = new PaymentsService(prisma, gateway, ledger, refunds, coupons, engine, {} as any, { issuePlatformFeeInTx: vi.fn() } as any, { onlinePaymentsEnabled: vi.fn(async () => true) } as any, { capturedOnline: vi.fn(async () => false) } as any);
  return { svc, tx, prisma, ledger, posted, refunds, engine, calls };
}

describe('PaymentsService.markCaptured', () => {
  const gp = { id: 'pay_XYZ789', amount: 3_563_482, method: 'upi' };

  it('captures, posts a balanced ledger split and confirms the booking', async () => {
    const { svc, posted, calls, engine } = paymentsSetup();
    await expect(svc.markCaptured('p1', gp)).resolves.toEqual({ confirmed: true, refunded: false });
    expect(calls).toEqual(['payment:CAPTURED', 'booking:paid', 'confirm', 'payment.captured']);
    const lines = posted[0].lines.map((l: any) => [l.account.key, l.direction, l.amountMinor]);
    expect(lines).toEqual([
      ['gateway_clearing', 'D', 3_563_482n],
      ['coupon_expense', 'D', 0n], // no coupon on this booking (zero lines are dropped by LedgerService)
      ['vendor_payable:v1', 'C', 3_540_000n],
      ['platform_fee_revenue', 'C', 19_900n],
      ['gst_output', 'C', 3_582n],
    ]);
    expect(posted[0].refs.eligibleAt.toISOString()).toBe('2026-12-22T17:30:00.000Z'); // event end + 48 h dispute window
    expect(engine.rejectNowUnavailable).toHaveBeenCalledWith('b1');
  });

  it('is idempotent: a second capture (webhook after verify) does nothing', async () => {
    const { svc, ledger, engine } = paymentsSetup({ paymentStatus: 'CAPTURED' });
    await expect(svc.markCaptured('p1', gp)).resolves.toEqual({ confirmed: false, refunded: false });
    expect(ledger.post).not.toHaveBeenCalled();
    expect(engine.confirmInTx).not.toHaveBeenCalled();
  });

  it('refuses a mismatched amount', async () => {
    const { svc, calls } = paymentsSetup();
    await expect(svc.markCaptured('p1', { ...gp, amount: 100 })).rejects.toMatchObject({ code: 'BUSINESS_RULE' });
    expect(calls).toEqual(['payment.amount_mismatch']);
  });

  it('late payment with the slot gone → full auto-refund', async () => {
    const { svc, refunds, engine } = paymentsSetup({ bookingStatus: 'EXPIRED' });
    await expect(svc.markCaptured('p1', gp)).resolves.toEqual({ confirmed: false, refunded: true });
    expect(engine.recoverLatePaymentInTx).toHaveBeenCalled();
    expect(refunds.createInTx.mock.calls[0].slice(1, 3)).toEqual(['b1', 3_563_482n]);
    expect(refunds.executePending).toHaveBeenCalledWith('b1');
  });

  it('payment arriving for a booking the customer already cancelled is refunded', async () => {
    const { svc } = paymentsSetup({ bookingStatus: 'CANCELLED' });
    await expect(svc.markCaptured('p1', gp)).resolves.toEqual({ confirmed: false, refunded: true });
  });
});

describe('PaymentsService.handleWebhook', () => {
  const body = (o: unknown) => Buffer.from(JSON.stringify(o));
  const sign = (b: Buffer) => createHmac('sha256', 'hook_secret').update(b).digest('hex');
  const captured = { event: 'payment.captured', payload: { payment: { entity: { id: 'pay_XYZ789', order_id: 'order_ABC123', amount: 3_563_482, status: 'captured', method: 'upi' } } } };

  it('rejects bad signatures without storing anything', async () => {
    const { svc, prisma } = paymentsSetup();
    await expect(svc.handleWebhook(body(captured), 'deadbeef', 'evt_1')).resolves.toMatchObject({ status: 400 });
    expect(prisma.$executeRaw).not.toHaveBeenCalled();
  });

  it('processes once and acknowledges duplicates', async () => {
    const { svc, prisma, engine } = paymentsSetup();
    const raw = body(captured);
    await expect(svc.handleWebhook(raw, sign(raw), 'evt_1')).resolves.toEqual({ status: 200, body: { ok: true } });
    expect(engine.confirmInTx).toHaveBeenCalledTimes(1);
    prisma.paymentEvent.findUniqueOrThrow = vi.fn(async () => ({ id: 1n, processedAt: new Date() }));
    await expect(svc.handleWebhook(raw, sign(raw), 'evt_1')).resolves.toEqual({ status: 200, body: { duplicate: true } });
    expect(engine.confirmInTx).toHaveBeenCalledTimes(1);
  });

  it('answers 500 on processing errors so Razorpay retries', async () => {
    const { svc, engine } = paymentsSetup();
    engine.confirmInTx = vi.fn(async () => {
      throw new Error('db down');
    });
    const raw = body(captured);
    await expect(svc.handleWebhook(raw, sign(raw), 'evt_2')).resolves.toMatchObject({ status: 500 });
  });

  it('routes refund events by our receipt (refund id)', async () => {
    const { svc, refunds } = paymentsSetup();
    const raw = body({ event: 'refund.processed', payload: { refund: { entity: { id: 'rfnd_1', payment_id: 'pay_XYZ789', amount: 100, status: 'processed', receipt: 'our-refund-id', acquirer_data: { arn: 'ARN123' } } } } });
    await svc.handleWebhook(raw, sign(raw), 'evt_3');
    expect(refunds.markProcessed).toHaveBeenCalledWith({ refundId: 'our-refund-id' }, 'ARN123');
  });
});

describe('RefundsService.executePending', () => {
  it('does not refund twice when a previous attempt already reached the gateway (receipt match)', async () => {
    const prisma: any = {
      refund: {
        findMany: vi.fn(async () => [{ id: 'r1', amountMinor: 100n, payment: { gatewayPaymentId: 'pay_1' } }]),
        updateMany: vi.fn(async () => ({ count: 1 })),
        update: vi.fn(),
      },
    };
    const gateway: any = { listRefunds: vi.fn(async () => [{ id: 'rfnd_1', receipt: 'r1', status: 'pending' }]), refund: vi.fn() };
    const svc = new RefundsService(prisma, gateway, new LedgerService(), env);
    await svc.executePending('b1');
    expect(gateway.refund).not.toHaveBeenCalled();
    expect(prisma.refund.update).toHaveBeenCalledWith({ where: { id: 'r1' }, data: { gatewayRefundId: 'rfnd_1' } });
  });

  it('puts the refund back to PENDING when the gateway call fails', async () => {
    const prisma: any = {
      refund: {
        findMany: vi.fn(async () => [{ id: 'r1', amountMinor: 100n, payment: { gatewayPaymentId: 'pay_1' } }]),
        updateMany: vi.fn(async () => ({ count: 1 })),
        update: vi.fn(),
      },
    };
    const gateway: any = { listRefunds: vi.fn(async () => []), refund: vi.fn(async () => { throw new Error('timeout'); }) };
    await new RefundsService(prisma, gateway, new LedgerService(), env).executePending('b1');
    expect(prisma.refund.updateMany).toHaveBeenLastCalledWith({ where: { id: 'r1', status: 'PROCESSING', gatewayRefundId: null }, data: { status: 'PENDING' } });
  });
});

describe('PaymentsService.createOrder', () => {
  function setup(b: Record<string, unknown>) {
    const prisma: any = {
      booking: { findFirst: vi.fn(async () => ({ id: 'b1', code: 'BKE-1', currency: 'INR', totalMinor: 14_183_482n, paidMinor: 0n, refundedMinor: 0n, customer: {}, holds: [{ expiresAt: new Date(Date.now() + 600_000) }], priceSnapshot: { breakdown: { schedule: [{ kind: 'ADVANCE', amount_minor: 3_563_482 }, { kind: 'BALANCE', amount_minor: 10_620_000 }] } }, ...b })) },
      payment: { create: vi.fn(async ({ data }: any) => ({ id: 'p1', ...data })), update: vi.fn() },
    };
    const gateway: any = { name: 'RAZORPAY', publicKeyId: 'rzp_test_abc', createOrder: vi.fn(async (amount: number) => ({ id: 'order_1', amount })) };
    return { svc: new PaymentsService(prisma, gateway, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any, { onlinePaymentsEnabled: vi.fn(async () => true) } as any, { capturedOnline: vi.fn(async () => false) } as any), gateway };
  }

  it('charges the scheduled advance while the hold is live', async () => {
    const { svc, gateway } = setup({ status: 'AWAITING_PAYMENT' });
    const out = await svc.createOrder(CUSTOMER, 'b1', 'ADVANCE');
    expect(gateway.createOrder.mock.calls[0][0]).toBe(3_563_482);
    expect(out).toMatchObject({ gateway_order_id: 'order_1', key_id: 'rzp_test_abc' });
  });

  it('refuses advance after the hold expired, and balance before confirmation', async () => {
    await expect(setup({ status: 'AWAITING_PAYMENT', holds: [] }).svc.createOrder(CUSTOMER, 'b1', 'ADVANCE')).rejects.toMatchObject({ code: 'HOLD_EXPIRED' });
    await expect(setup({ status: 'AWAITING_PAYMENT' }).svc.createOrder(CUSTOMER, 'b1', 'BALANCE')).rejects.toMatchObject({ code: 'INVALID_STATE_TRANSITION' });
  });

  it('balance = total minus net paid', async () => {
    const { svc, gateway } = setup({ status: 'CONFIRMED', paidMinor: 3_563_482n });
    await svc.createOrder(CUSTOMER, 'b1', 'BALANCE');
    expect(gateway.createOrder.mock.calls[0][0]).toBe(10_620_000);
  });
});
