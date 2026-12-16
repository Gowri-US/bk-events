import { initialName, reviewEligibility, ReviewsService } from '../reviews/reviews.service.js';
import { ChatService, maskContacts } from './chat.service.js';

const CUSTOMER = { userId: 'cu', app: 'CUSTOMER' as const, roles: [], sessionId: 's' };
const VENDOR_USER = { userId: 'vu', app: 'VENDOR' as const, roles: [], sessionId: 's' };
const DAY = 86_400_000;

describe('contact masking (anti-disintermediation)', () => {
  it.each([
    ['Call me on 9847012345', 'Call me on [hidden]'],
    ['ph: +91 98470 12345 pls', 'ph: [hidden] pls'],
    ['whatsapp 98470-12345', 'whatsapp [hidden]'],
    ['landline 0471 2345 678 9', 'landline [hidden]'],
    ['mail anu.thomas@gmail.com', 'mail [hidden]'],
    ['see https://lotus.in/offer and wa.me/919847012345', 'see [hidden] and [hidden]'],
  ])('%s', (input, expected) => {
    expect(maskContacts(input)).toEqual({ text: expected, masked: true });
  });

  it('leaves normal event talk alone (dates, guest counts, prices)', () => {
    const msg = 'Is 20/12/2026 free for 300 guests? Budget ₹1,20,000 for 6 hours.';
    expect(maskContacts(msg)).toEqual({ text: msg, masked: false });
  });
});

describe('ChatService', () => {
  function setup(opts: { confirmed?: number; conv?: Record<string, unknown> | null } = {}) {
    const events: any[] = [];
    const created: any[] = [];
    const tx: any = {
      message: { create: vi.fn(async ({ data }: any) => (created.push(data), { id: 'm1', readAt: null, createdAt: new Date(), payload: null, ...data })) },
      conversation: { update: vi.fn() },
      outboxEvent: { create: vi.fn() },
    };
    const prisma: any = {
      conversation: { findUnique: vi.fn(async () => (opts.conv === undefined ? { id: 'c1', customerId: 'cu', vendorId: 'v1' } : opts.conv)) },
      booking: { count: vi.fn(async () => opts.confirmed ?? 0), findFirst: vi.fn(async () => null) },
      $transaction: (fn: any) => fn(tx),
    };
    const svc = new ChatService(prisma, {} as any, {} as any);
    svc.events$.subscribe((e) => events.push(e));
    return { svc, created, events, tx };
  }
  const vendorActor = (vendorId: string) => ({ side: 'vendor' as const, user: VENDOR_USER, vendor: { vendorId, role: 'OWNER' as const, status: 'ACTIVE' as const } });

  it('masks contacts before a confirmed booking, and bumps the other side’s unread counter', async () => {
    const { svc, created, tx, events } = setup();
    const out = await svc.send({ side: 'customer', user: CUSTOMER }, 'c1', { kind: 'TEXT', body: 'Call 9847012345' });
    expect(out).toMatchObject({ body: 'Call [hidden]', masked: true, from: 'customer' });
    expect(created[0].isMasked).toBe(true);
    expect(tx.conversation.update.mock.calls[0][0].data).toMatchObject({ vendorUnread: { increment: 1 } });
    expect(tx.outboxEvent.create.mock.calls[0][0].data.eventType).toBe('chat.message_to_vendor');
    expect(events[0]).toMatchObject({ type: 'message:new', customerId: 'cu', vendorId: 'v1' });
  });

  it('stops masking once the pair has a confirmed booking', async () => {
    const out = await setup({ confirmed: 1 }).svc.send(vendorActor('v1'), 'c1', { kind: 'TEXT', body: 'Call 9847012345' });
    expect(out).toMatchObject({ body: 'Call 9847012345', masked: false, from: 'vendor' });
  });

  it('other vendors and other customers cannot read or write the thread', async () => {
    const { svc } = setup();
    await expect(svc.send(vendorActor('v2'), 'c1', { kind: 'TEXT', body: 'hi' })).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(svc.messages({ side: 'customer', user: { ...CUSTOMER, userId: 'someone' } }, 'c1', { limit: 10 })).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('booking cards must reference a booking between the same customer and vendor', async () => {
    await expect(setup().svc.send({ side: 'customer', user: CUSTOMER }, 'c1', { kind: 'BOOKING_CARD', booking_id: 'b-other' })).rejects.toMatchObject({ code: 'BUSINESS_RULE' });
  });
});

describe('reviews', () => {
  it('eligibility: completed bookings only, within 60 days', () => {
    const now = new Date('2027-01-10T00:00:00Z');
    expect(reviewEligibility({ status: 'CONFIRMED', completedAt: null }, now)).toMatch(/after the booking is completed/);
    expect(reviewEligibility({ status: 'COMPLETED', completedAt: new Date(now.getTime() - 10 * DAY) }, now)).toBeNull();
    expect(reviewEligibility({ status: 'COMPLETED', completedAt: new Date(now.getTime() - 61 * DAY) }, now)).toMatch(/close 60 days/);
  });

  it('shows initials publicly', () => {
    expect(initialName('Anu Mary Thomas')).toBe('Anu T.');
    expect(initialName('Sreekanth')).toBe('Sreekanth');
    expect(initialName(null)).toBe('Customer');
  });

  function setup(booking: Record<string, unknown> | null) {
    const sqls: string[] = [];
    const tx: any = {
      review: { create: vi.fn(async ({ data }: any) => ({ id: 'r1', status: 'PUBLISHED', ...data })) },
      $executeRaw: vi.fn(async (strings: TemplateStringsArray) => void sqls.push(strings.join('?'))),
      outboxEvent: { create: vi.fn() },
    };
    const prisma: any = { booking: { findFirst: vi.fn(async () => booking) }, $transaction: (fn: any) => fn(tx) };
    return { svc: new ReviewsService(prisma, { requireReady: vi.fn() } as any, { record: vi.fn() } as any), tx, sqls };
  }

  it('creates a review, recomputes service and vendor ratings from published reviews, and notifies the vendor', async () => {
    const { svc, tx, sqls } = setup({ id: 'b1', status: 'COMPLETED', completedAt: new Date(Date.now() - DAY), serviceId: 's1', vendorId: 'v1' });
    await expect(svc.create(CUSTOMER, 'b1', { rating: 5, sub_ratings: { quality: 5 }, body: 'Lovely hall' })).resolves.toEqual({ id: 'r1', status: 'PUBLISHED' });
    expect(sqls).toHaveLength(2);
    expect(sqls[0]).toContain("status = 'PUBLISHED'");
    expect(tx.outboxEvent.create.mock.calls[0][0].data.eventType).toBe('review.created');
  });

  it('refuses reviews for other customers’ or unfinished bookings', async () => {
    await expect(setup(null).svc.create(CUSTOMER, 'b1', { rating: 5 })).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(setup({ id: 'b1', status: 'CONFIRMED', completedAt: null }).svc.create(CUSTOMER, 'b1', { rating: 4 })).rejects.toMatchObject({ code: 'BUSINESS_RULE' });
  });

  it('a second review on the same booking is a conflict', async () => {
    const { svc, tx } = setup({ id: 'b1', status: 'COMPLETED', completedAt: new Date(), serviceId: 's1', vendorId: 'v1' });
    tx.review.create = vi.fn(async () => {
      throw Object.assign(new Error('dup'), { cause: { code: '23505' } });
    });
    await expect(svc.create(CUSTOMER, 'b1', { rating: 3 })).rejects.toMatchObject({ code: 'IN_USE' });
  });
});
