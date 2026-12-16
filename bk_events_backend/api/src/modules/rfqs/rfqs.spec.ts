import { priceQuote, quoteSubtotal, quoteView, RFQ_RULES, RfqsService } from './rfqs.service.js';

const DAY = 86_400_000;
const user = { userId: 'cu1' } as any;
const vendorCtx = { vendorId: 'v1', role: 'OWNER', status: 'ACTIVE' } as any;
const future = (days: number) => new Date(Date.now() + days * DAY);
const ymd = (d: Date) => new Date(d.getTime() + 5.5 * 3_600_000).toISOString().slice(0, 10);

function makeService(prisma: any) {
  const commissions = { snapshotFor: vi.fn(async () => ({ rate_bps: 1000 })) } as any;
  return new RfqsService(prisma, commissions, { onlinePaymentsEnabled: vi.fn(async () => true) } as any);
}

describe('quote helpers', () => {
  it('subtotal and view never use floats', () => {
    const lines = [{ name: 'Stage décor', qty: 1, unit_price_minor: 15_000_000 }, { name: 'Flowers', qty: 3, unit_price_minor: 333_333 }];
    expect(quoteSubtotal(lines)).toBe(15_999_999n);
    const v = quoteView({ id: 'q1', version: 2, serviceId: 's1', lineItems: { lines, starts_at: 'a', ends_at: 'b' }, totalMinor: 15_999_999n, validUntil: new Date(), terms: null, status: 'SENT', createdAt: new Date() });
    expect(v.lines[1]).toMatchObject({ qty: 3, amount: { amount_minor: 999_999 } });
    expect(v.subtotal?.amount_minor).toBe(15_999_999);
  });

  it('prices like a normal booking: GST only for registered vendors, fee + GST, advance schedule', () => {
    const items = { lines: [{ name: 'Wedding planning', qty: 1, unit_price_minor: 10_000_000 }], starts_at: future(60).toISOString() };
    const svc = { advancePct: 25, balanceDueDays: 7, category: { gstRateBps: 1800, sacCode: '998596' }, vendor: { gstin: '32AAPFU0939F1ZV' } };
    const b = priceQuote('q1', items, svc, new Date());
    expect(b.tax_minor).toBe(1_800_000n);
    expect(b.fee_minor).toBe(23_482n); // ₹199 + 18 %
    expect(b.total_minor).toBe(11_823_482n);
    expect(b.schedule.map((s) => s.kind)).toEqual(['ADVANCE', 'BALANCE']);
    const unregistered = priceQuote('q1', items, { ...svc, vendor: { gstin: null } }, new Date());
    expect(unregistered.tax_minor).toBe(0n);
  });
});

describe('RfqsService.create', () => {
  const base = { category_id: 'c1', brief: 'Full wedding planning for 400 guests in Kochi', needed_on: ymd(future(45)), vendor_ids: ['v1', 'v2'] };

  function setup(opts: { model?: string; eligible?: string[] } = {}) {
    const created: any[] = [];
    const prisma: any = {
      category: { findFirst: vi.fn(async () => ({ id: 'c1', parentId: null, bookingModel: opts.model ?? 'QUOTE_ONLY' })) },
      vendor: { findMany: vi.fn(async () => (opts.eligible ?? ['v1', 'v2']).map((id) => ({ id }))) },
      event: { findFirst: vi.fn() },
      rfq: { count: vi.fn(async () => 0) },
      $transaction: async (fn: any) =>
        fn({
          rfq: { create: vi.fn(async ({ data }: any) => (created.push(data), { id: 'r1', status: 'OPEN', expiresAt: data.expiresAt })) },
          outboxEvent: { createMany: vi.fn(async ({ data }: any) => created.push({ outbox: data })) },
        }),
    };
    return { svc: makeService(prisma), created };
  }

  it('creates an RFQ for 1–5 eligible vendors and notifies each', async () => {
    const { svc, created } = setup();
    const r = await svc.create(user, base);
    expect(r.status).toBe('OPEN');
    expect(created[0].vendors.create).toEqual([{ vendorId: 'v1', status: 'SENT' }, { vendorId: 'v2', status: 'SENT' }]);
    expect(created[1].outbox.map((o: any) => o.payload.vendor_id)).toEqual(['v1', 'v2']);
    expect(r.expires_at.getTime()).toBeLessThanOrEqual(Date.now() + RFQ_RULES.rfqLifetimeDays * DAY + 1000);
  });

  it('rejects direct-booking categories, ineligible vendors, too many vendors and past dates', async () => {
    await expect(setup({ model: 'SLOT' }).svc.create(user, base)).rejects.toMatchObject({ details: [{ issue: 'not_quote_only' }] });
    await expect(setup({ eligible: ['v1'] }).svc.create(user, base)).rejects.toMatchObject({ details: [{ field: 'vendor_ids.v2', issue: 'not_available' }] });
    await expect(setup().svc.create(user, { ...base, vendor_ids: ['a', 'b', 'c', 'd', 'e', 'f'] })).rejects.toMatchObject({ details: [{ issue: 'count' }] });
    await expect(setup().svc.create(user, { ...base, needed_on: '2020-01-01' })).rejects.toMatchObject({ details: [{ issue: 'past' }] });
  });
});

describe('RfqsService.sendQuote', () => {
  const quote = (over: Record<string, unknown> = {}) => ({
    service_id: 's1',
    lines: [{ name: 'Planning', qty: 1, unit_price_minor: 5_000_000 }],
    starts_at: future(30).toISOString(),
    ends_at: new Date(future(30).getTime() + 8 * 3_600_000).toISOString(),
    valid_until: future(7).toISOString(),
    ...over,
  });

  function setup(last: any = null, rfqStatus = 'OPEN') {
    const tx: any = {
      $queryRaw: vi.fn(async () => [{ status: last ? 'QUOTED' : 'SENT', rfq_status: rfqStatus, category_id: 'c1' }]),
      service: { findFirst: vi.fn(async () => ({ id: 's1' })) },
      rfqQuote: {
        findFirst: vi.fn(async () => last),
        update: vi.fn(),
        create: vi.fn(async ({ data }: any) => ({ id: 'q2', createdAt: new Date(), status: 'SENT', terms: null, ...data })),
      },
      rfqVendor: { update: vi.fn() },
      outboxEvent: { create: vi.fn() },
    };
    const prisma: any = { $transaction: async (fn: any) => fn(tx) };
    return { svc: makeService(prisma), tx };
  }

  it('first quote is version 1; a revision bumps the version and marks the old one REVISED', async () => {
    const first = setup();
    expect(await first.svc.sendQuote(user, vendorCtx, 'r1', quote())).toMatchObject({ version: 1, subtotal: { amount_minor: 5_000_000 } });
    const rev = setup({ id: 'q1', version: 1, status: 'SENT' });
    expect(await rev.svc.sendQuote(user, vendorCtx, 'r1', quote())).toMatchObject({ version: 2 });
    expect(rev.tx.rfqQuote.update).toHaveBeenCalledWith({ where: { id: 'q1' }, data: { status: 'REVISED' } });
    expect(rev.tx.outboxEvent.create.mock.calls[0][0].data.payload).toMatchObject({ revised: true });
  });

  it('validity ≤ 14 days and before the event; closed RFQs refuse quotes', async () => {
    const { svc } = setup();
    await expect(svc.sendQuote(user, vendorCtx, 'r1', quote({ valid_until: future(20).toISOString() }))).rejects.toMatchObject({ details: [{ field: 'valid_until', issue: 'range' }] });
    await expect(svc.sendQuote(user, vendorCtx, 'r1', quote({ starts_at: future(3).toISOString(), ends_at: future(4).toISOString(), valid_until: future(5).toISOString() }))).rejects.toMatchObject({ details: [{ issue: 'after_event' }] });
    await expect(svc.sendQuote(user, vendorCtx, 'r1', quote({ lines: [{ name: 'x', qty: 1, unit_price_minor: 0 }] }))).rejects.toMatchObject({ details: [{ issue: 'zero' }] });
    await expect(setup(null, 'CLOSED').svc.sendQuote(user, vendorCtx, 'r1', quote())).rejects.toMatchObject({ code: 'INVALID_STATE_TRANSITION' });
  });
});

describe('RfqsService.accept', () => {
  function setup(q: any) {
    const calls: Record<string, any[]> = { booking: [], hold: [], outbox: [], quoteUpdates: [], quoteUpdateMany: [], rfqUpdate: [] };
    const tx: any = {
      $queryRaw: vi.fn(async (strings: TemplateStringsArray) =>
        strings.join('').includes('nextval') ? [{ n: 42n }] : [{ id: 'r1', status: 'OPEN', customer_id: 'cu1', event_id: null }],
      ),
      rfqQuote: {
        findFirst: vi.fn(async () => q),
        update: vi.fn(async (a: any) => calls.quoteUpdates.push(a)),
        updateMany: vi.fn(async (a: any) => calls.quoteUpdateMany.push(a)),
      },
      service: {
        findFirst: vi.fn(async () => ({
          id: 's1', advancePct: 25, balanceDueDays: 7, allowOfflineBalance: true, cancellationPolicy: null,
          category: { gstRateBps: 1800, sacCode: '998596' }, vendor: { gstin: null, status: 'ACTIVE' },
        })),
      },
      booking: { create: vi.fn(async ({ data }: any) => (calls.booking.push(data), { id: 'b1', ...data })) },
      bookingHold: { create: vi.fn(async ({ data }: any) => calls.hold.push(data)) },
      bookingStatusHistory: { create: vi.fn() },
      rfqVendor: { updateMany: vi.fn(), update: vi.fn() },
      rfq: { update: vi.fn(async (a: any) => calls.rfqUpdate.push(a)) },
      outboxEvent: { create: vi.fn(async ({ data }: any) => calls.outbox.push(data)) },
    };
    const prisma: any = { $transaction: async (fn: any) => fn(tx) };
    return { svc: makeService(prisma), calls };
  }

  const start = future(40);
  const sent = {
    id: 'q1', rfqId: 'r1', vendorId: 'v1', serviceId: 's1', status: 'SENT', terms: 'Includes 2 site visits', validUntil: future(5),
    lineItems: { lines: [{ name: 'Planning', qty: 1, unit_price_minor: 8_000_000 }], starts_at: start.toISOString(), ends_at: new Date(start.getTime() + 6 * 3_600_000).toISOString() },
  };

  it('creates an AWAITING_PAYMENT booking (source QUOTE) with a 24 h hard hold and closes the RFQ', async () => {
    const { svc, calls } = setup(sent);
    const r = await svc.accept(user, 'r1', 'q1', {});
    expect(r).toMatchObject({ booking_id: 'b1', code: expect.stringMatching(/^BKE-\d{4}-000042$/), status: 'AWAITING_PAYMENT' });
    const b = calls.booking[0];
    expect(b).toMatchObject({ source: 'QUOTE', rfqQuoteId: 'q1', vendorId: 'v1', subtotalMinor: 8_000_000n, taxMinor: 0n, feeMinor: 23_482n, totalMinor: 8_023_482n });
    expect(b.priceSnapshot.request).toMatchObject({ source: 'RFQ', quote_id: 'q1' });
    expect(b.policySnapshot.quote_terms).toBe('Includes 2 site visits');
    const holdHours = (calls.hold[0].expiresAt.getTime() - Date.now()) / 3_600_000;
    expect(holdHours).toBeGreaterThan(23.9);
    expect(calls.hold[0].kind).toBe('HARD');
    expect(calls.quoteUpdates[0]).toEqual({ where: { id: 'q1' }, data: { status: 'ACCEPTED' } });
    expect(calls.quoteUpdateMany[0].data).toEqual({ status: 'DECLINED_BY_CUSTOMER' });
    expect(calls.rfqUpdate[0].data).toEqual({ status: 'CLOSED' });
    expect(calls.outbox.map((o) => o.eventType).sort()).toEqual(['booking.vendor_accept', 'rfq.quote_accepted']);
  });

  it('refuses expired, revised or withdrawn quotes', async () => {
    await expect(setup({ ...sent, validUntil: new Date(Date.now() - 1000) }).svc.accept(user, 'r1', 'q1', {})).rejects.toMatchObject({ code: 'QUOTE_EXPIRED' });
    await expect(setup(null).svc.accept(user, 'r1', 'q1', {})).rejects.toMatchObject({ code: 'QUOTE_EXPIRED' });
  });
});
