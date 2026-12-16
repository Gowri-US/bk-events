import { describe, expect, it, vi } from 'vitest';
import { eventEnabled, PUSH_DEFAULTS } from '../settings/push-settings.js';
import { audienceWhere, CampaignsService } from './campaigns.service.js';

function setup(opts: { users: string[][]; configured?: boolean; muted?: string[]; campaign?: object }) {
  const campaign = { id: 'c1', title: 'Offer', body: 'Book now', imageUrl: 'https://cdn.test/a.png', deepLink: '/search', audience: 'CUSTOMER', cityId: null, lastUserId: null, ...opts.campaign };
  const batches = [...opts.users, []];
  const prisma = {
    pushCampaign: { findUniqueOrThrow: vi.fn(async () => campaign), update: vi.fn() },
    user: { findMany: vi.fn(async (_: { where: Record<string, unknown> }) => batches.shift()!.map((id) => ({ id }))) },
    notification: { createMany: vi.fn() },
    notificationPreference: { findMany: vi.fn(async () => (opts.muted ?? []).map((userId) => ({ userId }))) },
    deviceToken: { findMany: vi.fn(async (_: { where: { userId: { notIn: string[] } } }) => [{ fcmToken: 't1' }]), deleteMany: vi.fn() },
    $transaction: vi.fn(),
  };
  const push = { send: vi.fn(async () => ({ sent: 1, invalidTokens: [] as string[] })) };
  const settings = { phonePushConfigured: opts.configured ?? true, get: async () => PUSH_DEFAULTS };
  const realtime = { emit: vi.fn() };
  const svc = new CampaignsService(prisma as never, {} as never, {} as never, {} as never, push as never, settings as never, realtime as never, { NODE_ENV: 'test' } as never);
  return { svc, prisma, push, realtime };
}

describe('CampaignsService', () => {
  it('saves to the inbox, pushes with the picture, and ends as SENT', async () => {
    const { svc, prisma, push, realtime } = setup({ users: [['u1', 'u2']], muted: ['u2'] });
    await svc.deliver('c1');
    const rows = prisma.notification.createMany.mock.calls[0]![0].data;
    expect(rows).toHaveLength(2);
    expect(rows[0].data).toEqual({ type: 'campaign', id: 'c1', link: '/search', image_url: 'https://cdn.test/a.png' });
    // u2 switched promotions off: inbox only.
    expect(prisma.deviceToken.findMany.mock.calls[0]![0].where.userId.notIn).toEqual(['u2']);
    expect(push.send).toHaveBeenCalledWith(['t1'], expect.objectContaining({ imageUrl: 'https://cdn.test/a.png' }));
    expect(realtime.emit).toHaveBeenCalledWith(expect.objectContaining({ rooms: ['user:u1', 'user:u2'], type: 'notification:new' }));
    expect(prisma.pushCampaign.update).toHaveBeenLastCalledWith({ where: { id: 'c1' }, data: expect.objectContaining({ status: 'SENT' }) });
  });

  it('works without a picture or link, and without Firebase', async () => {
    const { svc, prisma, push } = setup({ users: [['u1']], configured: false, campaign: { imageUrl: null, deepLink: null } });
    await svc.deliver('c1');
    expect(prisma.notification.createMany.mock.calls[0]![0].data[0].data).toEqual({ type: 'campaign', id: 'c1' });
    expect(push.send).not.toHaveBeenCalled();
  });

  it('continues after the last person reached', async () => {
    const { svc, prisma } = setup({ users: [['u3']], campaign: { lastUserId: 'u2' } });
    await svc.deliver('c1');
    expect(prisma.user.findMany.mock.calls[0]![0].where).toMatchObject({ id: { gt: 'u2' } });
  });

  it('a push outage does not stop the campaign', async () => {
    const { svc, push, prisma } = setup({ users: [['u1']] });
    push.send.mockRejectedValue(new Error('down'));
    await svc.deliver('c1');
    expect(prisma.pushCampaign.update).toHaveBeenLastCalledWith({ where: { id: 'c1' }, data: expect.objectContaining({ status: 'SENT' }) });
  });

  it('area narrows customers by their city', () => {
    expect(audienceWhere('CUSTOMER', 'kochi').AND).toEqual([expect.objectContaining({ defaultCityId: 'kochi' })]);
    expect(audienceWhere('CUSTOMER', null).AND).toEqual([expect.not.objectContaining({ defaultCityId: expect.anything() })]);
  });
});

it('only chat and review notifications can be switched off', () => {
  const off = { ...PUSH_DEFAULTS, chat_messages: false, reviews: false };
  expect(eventEnabled('chat.message', off)).toBe(false);
  expect(eventEnabled('review.created', off)).toBe(false);
  expect(eventEnabled('booking.confirmed', off)).toBe(true);
  expect(eventEnabled('payment.captured', off)).toBe(true);
});
