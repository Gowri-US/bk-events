import { testEnv } from '../auth/testing/fakes.js';
import { NotificationsService, type OutboxRow } from './notifications.service.js';
import { RULES } from './rules.js';
import { DEFAULT_TEMPLATES, render } from './templates.js';

describe('templates', () => {
  it('every rule points at a built-in template with an English text', () => {
    for (const rules of Object.values(RULES)) for (const r of rules) expect(DEFAULT_TEMPLATES[r.template]?.en, r.template).toBeTruthy();
  });

  it('renders variables, drops unknown ones and empty brackets', () => {
    expect(render('{{vendor}} accepted {{code}} ({{missing}}). Pay {{amount}}.', { vendor: 'Lotus', code: 'BKE-2026-000001', amount: '₹35,634.82' })).toBe(
      'Lotus accepted BKE-2026-000001 . Pay ₹35,634.82.',
    );
  });

  it('booking/payment rules never use promotional topics', () => {
    expect(Object.values(RULES).flat().every((r) => r.topic !== 'PROMOTIONS')).toBe(true);
  });
});

const CUSTOMER = { id: 'cu', phone: '+919800000001', email: 'anu@example.com', locale: 'ml', status: 'ACTIVE' };
const OWNER = { id: 'vo', phone: '+919800000002', email: 'lotus@example.com', locale: 'en', status: 'ACTIVE' };

function setup(opts: { prefs?: Array<{ channel: string; topic: string; enabled: boolean }>; templates?: Record<string, unknown>; pushInvalid?: string[]; noDevices?: boolean } = {}) {
  const created: any[] = [];
  const updates: any[] = [];
  const prisma: any = {
    booking: {
      findUnique: vi.fn(async () => ({
        id: 'b1', code: 'BKE-2026-000001', timezone: 'Asia/Kolkata', startsAt: new Date('2026-12-20T09:30:00Z'), vendorResponseDueAt: null, paidMinor: 0n, cancelReason: null,
        priceSnapshot: { breakdown: { schedule: [{ kind: 'ADVANCE', amount_minor: 3_563_482 }] } },
        service: { title: { en: 'Lotus Convention Centre' } }, vendor: { id: 'v1', businessName: 'Lotus Events' }, customer: { id: 'cu', fullName: 'Anu Thomas' },
        holds: [{ expiresAt: new Date('2026-11-12T10:00:00Z') }],
      })),
    },
    user: { findUnique: vi.fn(async () => CUSTOMER), findMany: vi.fn(async () => []) },
    vendorStaff: { findMany: vi.fn(async () => [{ user: OWNER }]) },
    notificationPreference: { findMany: vi.fn(async () => opts.prefs ?? []) },
    notificationTemplate: { findUnique: vi.fn(async ({ where }: any) => (opts.templates?.[`${where.eventKey_channel_locale.channel}:${where.eventKey_channel_locale.locale}`] as never) ?? null) },
    notification: {
      create: vi.fn(async ({ data }: any) => (created.push(data), { id: `n${created.length}`, ...data })),
      update: vi.fn(async ({ where, data }: any) => void updates.push({ id: where.id, ...data })),
    },
    deviceToken: {
      findMany: vi.fn(async () => (opts.noDevices ? [] : [{ fcmToken: 'tok-1' }, { fcmToken: 'tok-old' }])),
      deleteMany: vi.fn(),
    },
    outboxEvent: { update: vi.fn() },
  };
  const push: any = { send: vi.fn(async (tokens: string[]) => ({ sent: tokens.length - (opts.pushInvalid?.length ?? 0), invalidTokens: opts.pushInvalid ?? [] })) };
  const sms: any = { sendText: vi.fn(async () => {}) };
  const email: any = { send: vi.fn(async () => {}) };
  const svc = new NotificationsService(prisma, push, sms, email, testEnv());
  return { svc, prisma, push, sms, email, created, updates };
}

const accept: OutboxRow = { id: 1n, aggregate: 'booking', aggregate_id: 'b1', event_type: 'booking.vendor_accept', payload: { from: 'PENDING_VENDOR_APPROVAL', to: 'AWAITING_PAYMENT' }, attempts: 1 };

describe('NotificationsService.handle', () => {
  it('vendor accept → customer gets inbox + push + SMS in Malayalam with amount and pay-by', async () => {
    const { svc, created, push, sms } = setup();
    await svc.handle(accept);
    expect(created.map((c) => c.channel)).toEqual(['IN_APP', 'PUSH', 'SMS']);
    expect(created[0].title).toBe('അഭ്യർത്ഥന സ്വീകരിച്ചു');
    expect(created[0].body).toContain('₹35,634.82');
    expect(created[0].data).toMatchObject({ type: 'booking', id: 'b1', code: 'BKE-2026-000001' });
    expect(push.send.mock.calls[0][1].data).toMatchObject({ type: 'booking', id: 'b1' });
    expect(sms.sendText).toHaveBeenCalledWith('+919800000001', expect.any(String), null, expect.objectContaining({ code: 'BKE-2026-000001' }));
  });

  it('respects opt-outs but keeps locked transactional push', async () => {
    const { svc, created } = setup({ prefs: [{ channel: 'SMS', topic: 'BOOKINGS', enabled: false }, { channel: 'PUSH', topic: 'BOOKINGS', enabled: false }] });
    await svc.handle(accept);
    expect(created.map((c) => c.channel)).toEqual(['IN_APP', 'PUSH']);
  });

  it('booking confirmed notifies both customer and the vendor team', async () => {
    const { svc, created } = setup();
    await svc.handle({ ...accept, event_type: 'booking.payment_captured' });
    const byUser = (id: string) => created.filter((c) => c.userId === id).map((c) => c.channel);
    expect(byUser('cu')).toEqual(['IN_APP', 'PUSH', 'SMS', 'EMAIL']);
    expect(byUser('vo')).toEqual(['IN_APP', 'PUSH', 'SMS']);
  });

  it('a failing channel is recorded and does not stop the others; dead FCM tokens are removed', async () => {
    const { svc, updates, prisma } = setup({ pushInvalid: ['tok-old'] });
    await svc.handle(accept);
    expect(prisma.deviceToken.deleteMany).toHaveBeenCalledWith({ where: { fcmToken: { in: ['tok-old'] } } });
    const noDevices = setup({ noDevices: true });
    await noDevices.svc.handle(accept);
    expect(noDevices.updates.find((u) => u.status === 'FAILED')).toMatchObject({ error: 'no devices' });
    expect(noDevices.updates.filter((u) => u.status === 'SENT' || u.status === 'DELIVERED')).toHaveLength(2); // inbox + SMS
    expect(updates.length).toBeGreaterThan(0);
  });

  it('admin template overrides win, per channel and locale', async () => {
    const { svc, created } = setup({ templates: { 'SMS:ml': { subject: null, body: 'BK: {{code}} അംഗീകരിച്ചു', providerTemplateId: 'dlt-123', isActive: true } } });
    await svc.handle(accept);
    expect(created.find((c) => c.channel === 'SMS').body).toBe('BK: BKE-2026-000001 അംഗീകരിച്ചു');
  });

  it('ignores events without rules', async () => {
    const { svc, created } = setup();
    await expect(svc.handle({ ...accept, event_type: 'service.content_changed' })).resolves.toBe(0);
    expect(created).toHaveLength(0);
  });
});
