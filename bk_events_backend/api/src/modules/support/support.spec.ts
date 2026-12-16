import { DisputesService } from './disputes.service.js';
import { autoPriority, SLA_HOURS, ticketCode, TicketsService } from './tickets.service.js';

const CUSTOMER = { userId: 'cu', app: 'CUSTOMER' as const, roles: [], sessionId: 's' };
const ADMIN = { userId: 'adm', app: 'ADMIN' as const, roles: ['OPERATIONS_ADMIN'], sessionId: 's' };
const DAY = 86_400_000;

describe('ticket rules', () => {
  const now = new Date('2026-12-18T10:00:00Z');
  it('prioritises imminent events and money problems', () => {
    expect(autoPriority('BOOKING', new Date('2026-12-20T09:30:00Z'), now)).toBe('URGENT');
    expect(autoPriority('REFUND', null, now)).toBe('HIGH');
    expect(autoPriority('BOOKING', new Date('2027-02-01T00:00:00Z'), now)).toBe('MEDIUM');
    expect(autoPriority('ACCOUNT', null, now)).toBe('LOW');
    expect(SLA_HOURS.URGENT).toBeLessThan(SLA_HOURS.HIGH);
  });

  it('generates readable codes', () => {
    expect(ticketCode(now)).toMatch(/^TKT-2612-[0-9A-F]{8}$/);
  });
});

describe('TicketsService', () => {
  function setup(ticket: Record<string, unknown> | null = null, booking: Record<string, unknown> | null = { startsAt: new Date(Date.now() + 30 * DAY) }) {
    const writes: any[] = [];
    const prisma: any = {
      booking: { findFirst: vi.fn(async () => booking) },
      ticket: {
        create: vi.fn(async ({ data }: any) => (writes.push(['create', data]), { id: 't1', ...data, status: 'OPEN' })),
        findFirst: vi.fn(async () => ticket),
        findUnique: vi.fn(async () => ticket),
        update: vi.fn(async ({ data }: any) => void writes.push(['update', data])),
      },
      ticketMessage: { create: vi.fn(async ({ data }: any) => void writes.push(['message', data])) },
      dispute: { count: vi.fn(async () => 0) },
      outboxEvent: { create: vi.fn(async ({ data }: any) => void writes.push(['outbox', data.eventType])) },
      $transaction: async (ops: unknown[]) => ops,
    };
    return { svc: new TicketsService(prisma, { requireReady: vi.fn() } as any, {} as any, { record: vi.fn() } as any), prisma, writes };
  }

  it('opens a ticket with first message and SLA; booking must belong to the opener', async () => {
    const { svc, writes } = setup();
    const out = await svc.open(CUSTOMER, { category: 'PAYMENT', subject: 'Charged twice', description: 'I see two debits' , booking_id: 'b1' }, { customerId: 'cu' });
    expect(out.priority).toBe('HIGH');
    expect(writes[0][1].messages.create.body).toBe('I see two debits');
    expect(out.sla_due_at!.getTime() - Date.now()).toBeGreaterThan(7.9 * 3_600_000);
    await expect(setup(null, null).svc.open(CUSTOMER, { category: 'BOOKING', subject: 'x', description: 'help me', booking_id: 'other' }, { customerId: 'cu' })).rejects.toMatchObject({ code: 'BUSINESS_RULE' });
  });

  it('openers can reopen a resolved ticket within 7 days, never a closed one', async () => {
    await expect(setup({ id: 't1', status: 'CLOSED', updatedAt: new Date() }).svc.replyAsOpener(CUSTOMER, 't1', 'still broken')).rejects.toMatchObject({ code: 'BUSINESS_RULE' });
    await expect(setup({ id: 't1', status: 'RESOLVED', updatedAt: new Date(Date.now() - 8 * DAY) }).svc.replyAsOpener(CUSTOMER, 't1', 'still broken')).rejects.toMatchObject({ code: 'BUSINESS_RULE' });
    await expect(setup({ id: 't1', status: 'RESOLVED', updatedAt: new Date(Date.now() - DAY) }).svc.replyAsOpener(CUSTOMER, 't1', 'still broken')).resolves.toEqual({ id: 't1', status: 'IN_PROGRESS' });
  });

  it('a public support reply waits on the user, stops the SLA clock and notifies; internal notes do neither', async () => {
    const pub = setup({ id: 't1', status: 'OPEN', assigneeId: null });
    await pub.svc.replyAsAdmin(ADMIN, 't1', { body: 'We have refunded the duplicate.' });
    expect(pub.writes).toContainEqual(['update', { status: 'PENDING_USER', assigneeId: 'adm', slaDueAt: null }]);
    expect(pub.writes).toContainEqual(['outbox', 'ticket.replied']);

    const note = setup({ id: 't1', status: 'IN_PROGRESS', assigneeId: 'x' });
    await note.svc.replyAsAdmin(ADMIN, 't1', { body: 'Checked Razorpay', internal: true });
    expect(note.writes.find((w) => w[0] === 'outbox')).toBeUndefined();
    expect(note.writes).toContainEqual(['update', { status: 'IN_PROGRESS', assigneeId: 'x' }]);
  });

  it('cannot resolve a ticket while its dispute is open', async () => {
    const { svc, prisma } = setup({ id: 't1', status: 'IN_PROGRESS' });
    prisma.dispute.count = vi.fn(async () => 1);
    await expect(svc.update(ADMIN, 't1', { status: 'RESOLVED' })).rejects.toMatchObject({ code: 'BUSINESS_RULE' });
  });
});

describe('DisputesService', () => {
  function setup(opts: { dispute?: Record<string, unknown>; paid?: bigint } = {}) {
    const calls: string[] = [];
    const tx: any = {
      $queryRaw: vi.fn(async () => [{ id: 'd1', status: 'OPEN', booking_id: 'b1', ticket_id: 't1', ...opts.dispute }]),
      booking: { findUniqueOrThrow: vi.fn(async () => ({ paidMinor: opts.paid ?? 14_183_482n, refundedMinor: 0n, subtotalMinor: 12_000_000n, feeMinor: 23_482n })) },
      dispute: { create: vi.fn(async () => ({ id: 'd1', status: 'OPEN' })), update: vi.fn(async ({ data }: any) => void calls.push(`dispute:${data.status}`)) },
      outboxEvent: { create: vi.fn(async ({ data }: any) => void calls.push(data.eventType)) },
    };
    const prisma: any = { $transaction: (fn: any) => fn(tx) };
    const engine: any = {
      raiseDisputeInTx: vi.fn(async () => void calls.push('engine:raise')),
      resolveDisputeInTx: vi.fn(async (_tx: unknown, _b: string, cancel: boolean) => void calls.push(cancel ? 'engine:cancel' : 'engine:complete')),
    };
    const tickets: any = {
      open: vi.fn(async () => (calls.push('ticket:open'), { id: 't1', code: 'TKT-2612-ABCD1234' })),
      replyAsAdmin: vi.fn(async (_a: unknown, _id: string, input: any) => void calls.push(`ticket:${input.status}`)),
    };
    const refunds: any = { createInTx: vi.fn(async (_tx: unknown, _b: string, amount: bigint) => void calls.push(`refund:${amount}`)), executePending: vi.fn(async () => 0) };
    const commissions: any = {
      reverseSettlementInTx: vi.fn(async () => void calls.push('reverse-commission')),
      settleCancellationInTx: vi.fn(async (_tx: unknown, _b: string, _r: bigint, penalty: bigint) => void calls.push(`penalty:${penalty}`)),
    };
    return { svc: new DisputesService(prisma, engine, tickets, refunds, commissions, { record: vi.fn() } as any, { creditNoteInTx: vi.fn(async (_tx: unknown, _b: string, kind: string, amount: bigint) => void calls.push(`cn:${kind}:${amount}`)) } as any), calls, tx, refunds };
  }

  it('raising freezes the booking (DISPUTED), opens a HIGH ticket and records the dispute', async () => {
    const { svc, calls } = setup();
    await expect(svc.raise(CUSTOMER, 'b1', { reason_code: 'NO_SHOW', description: 'Photographer never came' })).resolves.toMatchObject({ dispute_id: 'd1', ticket_code: 'TKT-2612-ABCD1234' });
    expect(calls).toEqual(['engine:raise', 'ticket:open', 'dispute.raised']);
  });

  it('a second open dispute on the same booking is a conflict', async () => {
    const { svc, tx } = setup();
    tx.dispute.create = vi.fn(async () => {
      throw Object.assign(new Error('dup'), { cause: { code: '23505' } });
    });
    await expect(svc.raise(CUSTOMER, 'b1', { reason_code: 'QUALITY', description: 'Food was cold' })).rejects.toMatchObject({ code: 'IN_USE' });
  });

  it('full refund cancels, refunds everything paid and reverses commission', async () => {
    const { svc, calls, refunds } = setup();
    const out = await svc.resolve(ADMIN, 'd1', { resolution: 'FULL_REFUND', note: 'Vendor did not show up; full refund issued.' });
    expect(out.refund_minor).toBe(14_183_482);
    expect(calls).toEqual(['engine:cancel', 'refund:14183482', 'reverse-commission', 'cn:SERVICE_ON_BEHALF:14160000', 'cn:PLATFORM_FEE:23482', 'dispute:RESOLVED', 'ticket:RESOLVED', 'dispute.resolved']);
    expect(refunds.executePending).toHaveBeenCalledWith('b1');
  });

  it('partial refund + penalty keeps the booking completed', async () => {
    const { svc, calls } = setup();
    await svc.resolve(ADMIN, 'd1', { resolution: 'PARTIAL_REFUND', refund_minor: 1_000_000, penalty_minor: 500_000, note: 'Decoration incomplete; partial refund.' });
    expect(calls).toEqual(['engine:complete', 'refund:1000000', 'penalty:500000', 'cn:SERVICE_ON_BEHALF:1000000', 'dispute:RESOLVED', 'ticket:RESOLVED', 'dispute.resolved']);
  });

  it('validates amounts and state', async () => {
    await expect(setup().svc.resolve(ADMIN, 'd1', { resolution: 'PARTIAL_REFUND', note: 'xxxxxxxxxx' })).rejects.toMatchObject({ code: 'BUSINESS_RULE' });
    await expect(setup({ paid: 1_000n }).svc.resolve(ADMIN, 'd1', { resolution: 'PARTIAL_REFUND', refund_minor: 1_000, note: 'xxxxxxxxxx' })).rejects.toMatchObject({ code: 'BUSINESS_RULE' });
    await expect(setup().svc.resolve(ADMIN, 'd1', { resolution: 'VENDOR_PENALTY', note: 'xxxxxxxxxx' })).rejects.toMatchObject({ code: 'BUSINESS_RULE' });
    await expect(setup({ dispute: { status: 'RESOLVED' } }).svc.resolve(ADMIN, 'd1', { resolution: 'NO_ACTION', note: 'xxxxxxxxxx' })).rejects.toMatchObject({ code: 'INVALID_STATE_TRANSITION' });
  });
});

describe('DisputesService.detailForAdmin', () => {
  it('returns refundable amount and penalty cap; 404 when missing', async () => {
    const row = {
      id: 'd1', status: 'OPEN', reasonCode: 'NO_SHOW', raisedByType: 'CUSTOMER', bookingId: 'b1', ticketId: 't1', ticket: { code: 'TKT-1' },
      resolution: null, refundMinor: null, penaltyMinor: null, resolvedAt: null, createdAt: new Date('2026-12-01'),
      booking: { code: 'BKE-1', status: 'DISPUTED', subtotalMinor: 10_000_00n, totalMinor: 12_000_00n, paidMinor: 12_000_00n, refundedMinor: 2_000_00n, startsAt: new Date(), vendorId: 'v1', customerId: 'c1', vendor: { businessName: 'Lotus' }, customer: { fullName: 'Anu' } },
    };
    const prisma: any = { dispute: { findUnique: vi.fn(async ({ where }: any) => (where.id === 'd1' ? row : null)) } };
    const svc = new DisputesService(prisma, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any);
    await expect(svc.detailForAdmin('d1')).resolves.toMatchObject({
      booking: { paid: { amount_minor: 10_000_00 }, service_value: { amount_minor: 10_000_00 } },
      ticket: { id: 't1', code: 'TKT-1' },
      refund: null,
    });
    await expect(svc.detailForAdmin('x')).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
});

describe('TicketsService assignment', () => {
  it('only support staff can be assigned', async () => {
    const prisma: any = {
      ticket: { findUnique: vi.fn(async () => ({ id: 't1', status: 'OPEN', priority: 'MEDIUM', assigneeId: null, slaDueAt: null, createdAt: new Date() })), update: vi.fn() },
      user: { findMany: vi.fn(async () => [{ id: 'a1', fullName: 'Asha', email: 'asha@bk.in' }]) },
      dispute: { count: vi.fn(async () => 0) },
      outboxEvent: { create: vi.fn() },
    };
    const svc = new TicketsService(prisma, {} as any, {} as any, { record: vi.fn() } as any);
    const me = { userId: 'a1' } as any;
    await expect(svc.agents()).resolves.toEqual([{ id: 'a1', name: 'Asha', email: 'asha@bk.in' }]);
    await expect(svc.update(me, 't1', { assignee_id: '11111111-1111-1111-1111-111111111111' })).rejects.toMatchObject({ code: 'BUSINESS_RULE' });
    await expect(svc.update(me, 't1', { assignee_id: 'a1' })).resolves.toMatchObject({ assignee_id: 'a1' });
    await expect(svc.update(me, 't1', { assignee_id: null })).resolves.toMatchObject({ assignee_id: null });
  });
});
