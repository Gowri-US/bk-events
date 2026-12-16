import { BookingEngineService } from './booking-engine.service.js';

const VENDOR = { userId: 'vu', app: 'VENDOR' as const, roles: [], sessionId: 's' };
const CUSTOMER = { userId: 'cu', app: 'CUSTOMER' as const, roles: [], sessionId: 's' };
const CTX = { vendorId: 'v1', role: 'OWNER' as const, status: 'ACTIVE' as const };

function booking(p: Record<string, unknown> = {}) {
  return {
    id: 'b1', status: 'PENDING_VENDOR_APPROVAL', customer_id: 'cu', vendor_id: 'v1', service_id: 's1',
    starts_at: new Date(Date.now() + 30 * 86_400_000), ends_at: new Date(Date.now() + 30 * 86_400_000 + 8 * 3_600_000),
    paid_minor: 0n, fee_minor: 23_482n, vendor_response_due_at: new Date(Date.now() + 3_600_000),
    price_snapshot: { request: { service_id: 's1', date: '2026-12-20', slot: '15:00-23:00' } }, ...p,
  };
}

function setup(row: Record<string, unknown> | null, online = true) {
  const calls: string[] = [];
  const tx: any = {
    $queryRaw: vi.fn(async () => (row ? [row] : [])),
    bookingHold: { create: vi.fn(async ({ data }: any) => ({ id: 'h1', ...data })), updateMany: vi.fn(async ({ data }: any) => (calls.push(`hold:${data.status}`), { count: 1 })), count: vi.fn(async () => 0) },
    booking: {
      updateMany: vi.fn(async ({ data }: any) => (calls.push(`booking:${data.status}`), { count: 1 })),
      findUniqueOrThrow: vi.fn(async () => ({ refundedMinor: 0n, timezone: 'Asia/Kolkata', subtotalMinor: 12_000_000n, policySnapshot: { tiers: [{ min_days: 30, refund_pct: 75 }, { min_days: 7, refund_pct: 25 }, { min_days: 0, refund_pct: 0 }] } })),
    },
    $executeRawUnsafe: vi.fn(async (sql: string) => void calls.push(sql.split(' ')[0])),
    bookingStatusHistory: { create: vi.fn() },
    outboxEvent: { create: vi.fn(async ({ data }: any) => void calls.push(data.eventType)) },
  };
  const prisma: any = {
    $transaction: (fn: any) => fn(tx),
    booking: {
      findUniqueOrThrow: vi.fn(async () => ({ serviceId: 's1', startsAt: new Date(), endsAt: new Date() })),
      findMany: vi.fn(async () => [{ id: 'b2', code: 'BKE-2026-000002', priceSnapshot: {} }]),
      findFirst: vi.fn(async () => null),
    },
  };
  const plan = { serviceId: 's1', vendorId: 'v1', model: 'SLOT', start: new Date(), end: new Date(), slot: null, exclusive: [], quantity: [] };
  const availability: any = { plan: vi.fn(async () => plan), conflictsFor: vi.fn(async () => []) };
  const reservations: any = {
    reserve: vi.fn(async () => (calls.push('reserve'), { allocationIds: ['a1'], inventoryReservationIds: [] })),
    release: vi.fn(async () => void calls.push('release')),
    confirm: vi.fn(async () => void calls.push('confirm')),
  };
  const refunds: any = {
    createInTx: vi.fn(async (_tx: unknown, _b: string, amount: bigint) => (calls.push(`refund:${amount}`), { refunded_online_minor: Number(amount), not_refundable_online_minor: 0, refund_ids: [] })),
    executePending: vi.fn(async () => 0),
  };
  const commissions: any = {
    snapshotFor: vi.fn(async () => ({ rate_bps: 600 })),
    settleCompletionInTx: vi.fn(async () => (calls.push('settle'), { commission: 720_000n, commissionGst: 129_600n, tcs: 120_000n, tds: 14_160n, total: 983_760n })),
    settleCancellationInTx: vi.fn(async (_tx: unknown, _b: string, retained: bigint, penalty: bigint) => void calls.push(`settle-cancel:${retained}:${penalty}`)),
  };
  return { svc: new BookingEngineService(prisma, availability, reservations, refunds, commissions, { releaseInTx: vi.fn(async () => {}) } as any, { issueServiceInTx: vi.fn(async () => void calls.push('invoice')), creditNoteInTx: vi.fn(async () => void calls.push('credit-note')) } as any, { onlinePaymentsEnabled: vi.fn(async () => online) } as any), tx, prisma, reservations, refunds, commissions, calls };
}

describe('BookingEngineService', () => {
  it('accept: takes a 30-min HARD hold via the reservation write path, converts the SOFT hold, reports competing requests', async () => {
    const { svc, reservations, calls } = setup(booking());
    const out = await svc.accept(VENDOR, CTX, 'b1');
    expect(out.status).toBe('AWAITING_PAYMENT');
    const opts = reservations.reserve.mock.calls[0][2];
    expect(opts).toMatchObject({ bookingId: 'b1', holdId: 'h1', status: 'HELD' });
    expect(opts.expiresAt.getTime() - Date.now()).toBeGreaterThan(29 * 60_000);
    expect(calls).toEqual(['reserve', 'hold:CONVERTED', 'booking:AWAITING_PAYMENT', 'booking.vendor_accept']);
    expect(out.conflicting_requests).toEqual([{ id: 'b2', code: 'BKE-2026-000002' }]);
  });

  it('accept with online payment off when booked: reserves as CONFIRMED, no payment hold', async () => {
    const { svc, reservations, tx, calls } = setup(booking({ price_snapshot: { request: { service_id: 's1' }, breakdown: { payment_offline: true } } }));
    const out = await svc.accept(VENDOR, CTX, 'b1');
    expect(out).toMatchObject({ status: 'CONFIRMED', hold: null });
    expect(reservations.reserve.mock.calls[0][2]).toMatchObject({ status: 'CONFIRMED', holdId: null });
    expect(tx.bookingHold.create).not.toHaveBeenCalled();
    expect(calls.slice(0, 4)).toEqual(['reserve', 'hold:CONVERTED', 'booking:CONFIRMED', 'booking.vendor_accept_direct']);
  });

  it('accept: expired request or another vendor’s booking is refused', async () => {
    await expect(setup(booking({ vendor_response_due_at: new Date(Date.now() - 1000) })).svc.accept(VENDOR, CTX, 'b1')).rejects.toMatchObject({ code: 'HOLD_EXPIRED' });
    await expect(setup(booking({ vendor_id: 'other' })).svc.accept(VENDOR, CTX, 'b1')).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(setup(booking({ status: 'CONFIRMED' })).svc.accept(VENDOR, CTX, 'b1')).rejects.toMatchObject({ code: 'INVALID_STATE_TRANSITION' });
  });

  it('accept: a concurrent status change is a 409, not a silent overwrite', async () => {
    const { svc, tx } = setup(booking());
    tx.booking.updateMany = vi.fn(async () => ({ count: 0 }));
    await expect(svc.accept(VENDOR, CTX, 'b1')).rejects.toMatchObject({ code: 'INVALID_STATE_TRANSITION', status: 409 });
  });

  it('customer cancel of an unpaid accepted booking releases reservations', async () => {
    const { svc, calls } = setup(booking({ status: 'AWAITING_PAYMENT' }));
    await expect(svc.cancelByCustomer(CUSTOMER, 'b1', 'changed plans')).resolves.toMatchObject({ id: 'b1', status: 'CANCELLED', refund: { amount_minor: 0 } });
    expect(calls).toEqual(['release', 'hold:RELEASED', 'booking:CANCELLED', 'booking.customer_cancel', 'refund:0']);
  });

  it('customer cancel of a paid booking refunds per policy tiers (45 days → 75% of paid minus fee)', async () => {
    const start = new Date(Date.now() + 45 * 86_400_000 + 12 * 3_600_000);
    const { svc, refunds, calls } = setup(booking({ status: 'CONFIRMED', paid_minor: 3_563_482n, starts_at: start }));
    const out = await svc.cancelByCustomer(CUSTOMER, 'b1');
    expect(out.refund.amount_minor).toBe(2_655_000); // ₹26,550 (docs/01 §4.5)
    // Vendor keeps ₹8,850 of the service share (fee stays with the platform) → commissionable.
    expect(calls.at(-1)).toBe('settle-cancel:885000:0');
    expect(refunds.executePending).toHaveBeenCalledWith('b1');
  });

  it('vendor cancellation refunds everything; admin can override the amount (never above paid)', async () => {
    const paid = booking({ status: 'CONFIRMED', paid_minor: 3_563_482n });
    await expect(setup(paid).svc.cancelByVendor(VENDOR, CTX, 'b1', 'hall flooded')).resolves.toMatchObject({ refund: { amount_minor: 3_563_482 } });
    await expect(setup(paid).svc.cancelByAdmin(VENDOR, 'b1', 'dispute', 1_000_000)).resolves.toMatchObject({ refund: { amount_minor: 1_000_000 } });
    await expect(setup(paid).svc.cancelByAdmin(VENDOR, 'b1', 'x', 9_999_999)).rejects.toMatchObject({ code: 'BUSINESS_RULE' });
  });

  it('vendor cancelling a confirmed booking pays the policy penalty on the service subtotal', async () => {
    const { svc, tx, calls } = setup(booking({ status: 'CONFIRMED', paid_minor: 3_563_482n }));
    tx.booking.findUniqueOrThrow = vi.fn(async () => ({ refundedMinor: 0n, timezone: 'Asia/Kolkata', subtotalMinor: 12_000_000n, policySnapshot: { tiers: [{ min_days: 0, refund_pct: 0 }], vendor_cancel_penalty_pct: 10 } }));
    const out = await svc.cancelByVendor(VENDOR, CTX, 'b1', 'double booked offline');
    expect(out.vendor_penalty_minor).toBe(1_200_000); // 10% of ₹1,20,000
    expect(calls.slice(-2)).toEqual(['settle-cancel:0:1200000', 'credit-note']); // fee refunded → credit note
  });

  it('completion settles commission once', async () => {
    const { svc, calls } = setup(booking({ status: 'IN_PROGRESS', starts_at: new Date(Date.now() - 3_600_000) }));
    const out = await svc.complete(VENDOR, CTX, 'b1');
    expect(out.deductions).toEqual({ commission_minor: 720_000, commission_gst_minor: 129_600, tcs_minor: 120_000, tds_minor: 14_160, total_minor: 983_760 });
    expect(calls).toEqual(['booking:COMPLETED', 'booking.complete', 'settle', 'invoice']);
  });

  it('late payment: re-reserves if the slot is still free, otherwise cancels (caller refunds)', async () => {
    const free = setup(booking({ status: 'EXPIRED' }));
    await expect(free.svc.recoverLatePaymentInTx(free.tx, 'b1')).resolves.toBe(true);
    expect(free.calls).toEqual(['SAVEPOINT', 'reserve', 'RELEASE', 'booking:CONFIRMED', 'booking.late_payment_recovered']);

    const taken = setup(booking({ status: 'EXPIRED' }));
    taken.reservations.reserve = vi.fn(async () => { throw Object.assign(new Error('x'), { cause: { code: '23P01' } }); });
    await expect(taken.svc.recoverLatePaymentInTx(taken.tx, 'b1')).resolves.toBe(false);
    expect(taken.calls).toEqual(['SAVEPOINT', 'ROLLBACK', 'booking:CANCELLED', 'booking.late_payment_conflict']);
  });

  it('confirmInTx is idempotent', async () => {
    const first = setup(booking({ status: 'AWAITING_PAYMENT' }));
    await expect(first.svc.confirmInTx(first.tx, 'b1')).resolves.toBe(true);
    expect(first.calls).toEqual(['confirm', 'hold:CONVERTED', 'booking:CONFIRMED', 'booking.payment_captured']);
    const again = setup(booking({ status: 'CONFIRMED' }));
    await expect(again.svc.confirmInTx(again.tx, 'b1')).resolves.toBe(false);
    expect(again.reservations.confirm).not.toHaveBeenCalled();
  });

  it('expiry jobs re-check under lock and skip bookings that moved on', async () => {
    const live = setup(booking({ vendor_response_due_at: new Date(Date.now() + 60_000) }));
    await expect(live.svc.expireRequest('b1')).resolves.toBe(false);
    const due = setup(booking({ vendor_response_due_at: new Date(Date.now() - 60_000) }));
    await expect(due.svc.expireRequest('b1')).resolves.toBe(true);
    const paidMeanwhile = setup(booking({ status: 'CONFIRMED' }));
    await expect(paidMeanwhile.svc.expirePaymentHold('b1')).resolves.toBe(false);
  });

  it('cancellation preview applies the policy snapshot to the amount paid minus the fee (docs/01 §4.5)', async () => {
    const { svc, prisma } = setup(null);
    const start = new Date(Date.now() + 45 * 86_400_000 + 12 * 3_600_000);
    prisma.booking.findFirst = vi.fn(async () => ({
      id: 'b1', status: 'CONFIRMED', timezone: 'Asia/Kolkata', startsAt: start, paidMinor: 3_563_482n, refundedMinor: 0n, feeMinor: 23_482n, subtotalMinor: 12_000_000n,
      policySnapshot: { tiers: [{ min_days: 30, refund_pct: 75 }, { min_days: 7, refund_pct: 25 }, { min_days: 0, refund_pct: 0 }], vendor_cancel_penalty_pct: 10 },
    }));
    const p = await svc.cancellationPreview('b1', { customerId: 'cu' });
    expect(p).toMatchObject({ refund_pct: 75, non_refundable_fee_minor: 23_482, refund_minor: 2_655_000 }); // ₹26,550
    const v = await svc.cancellationPreview('b1', { vendorId: 'v1' }, 'VENDOR');
    expect(v).toMatchObject({ refund_pct: 100, refund_minor: 3_563_482, vendor_penalty_minor: 1_200_000 });
  });
});
