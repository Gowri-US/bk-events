import { Inject, Injectable, Logger, OnApplicationBootstrap, OnApplicationShutdown } from '@nestjs/common';
import { AppError } from '../../common/errors/app-error.js';
import { t } from '../../common/i18n.js';
import { ENV, type Env } from '../../config/env.js';
import type { Prisma, PushCampaign } from '../../generated/prisma/client.js';
import type { AppKind, PushAudience } from '../../generated/prisma/enums.js';
import { AuditService } from '../../infra/audit/audit.service.js';
import { PushProvider } from '../../infra/messaging/providers.js';
import { PrismaService } from '../../infra/prisma/prisma.service.js';
import { RealtimeBus } from '../../infra/realtime/realtime.bus.js';
import { StorageService } from '../../infra/storage/storage.service.js';
import type { AuthUser } from '../auth/auth.types.js';
import { MediaService } from '../media/media.service.js';
import { PushSettingsService } from '../settings/push-settings.js';

export interface CampaignInput {
  title: string;
  body: string;
  image_media_id?: string | null;
  deep_link?: string | null;
  audience: PushAudience;
  city_id?: string | null;
}

const BATCH = 500;
const PUSH_BATCH = 100;

/** Who gets it. `city` = the customer's own city, or where the vendor is based or works. */
export function audienceWhere(audience: PushAudience, cityId: string | null | undefined): Prisma.UserWhereInput {
  const customers: Prisma.UserWhereInput = { roles: { some: { role: { key: 'CUSTOMER' } } }, ...(cityId && { defaultCityId: cityId }) };
  const vendors: Prisma.UserWhereInput = {
    staffOf: {
      some: {
        status: 'ACTIVE',
        deletedAt: null,
        vendor: { status: { in: ['APPROVED', 'ACTIVE'] }, deletedAt: null, ...(cityId && { OR: [{ cityId }, { serviceAreas: { some: { cityId } } }] }) },
      },
    },
  };
  const who = audience === 'CUSTOMER' ? customers : audience === 'VENDOR' ? vendors : { OR: [customers, vendors] };
  return { status: 'ACTIVE', deletedAt: null, AND: [who] };
}

/**
 * Notifications an admin writes and sends (docs/05 C8): saved to each person's in-app inbox, and pushed to their
 * phone unless they switched promotions off. Sent in batches in the background; the last person reached is saved
 * with each batch, so a restart continues without telling anyone twice.
 */
@Injectable()
export class CampaignsService implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger(CampaignsService.name);
  private timer?: NodeJS.Timeout;
  private running = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly media: MediaService,
    private readonly storage: StorageService,
    private readonly audit: AuditService,
    private readonly push: PushProvider,
    private readonly settings: PushSettingsService,
    private readonly realtime: RealtimeBus,
    @Inject(ENV) private readonly env: Env,
  ) {}

  onApplicationBootstrap(): void {
    if (this.env.NODE_ENV === 'test' || process.env.SWEEPER_ENABLED === 'false') return;
    this.timer = setInterval(() => void this.run(), 5_000);
    this.timer.unref();
  }

  onApplicationShutdown(): void {
    if (this.timer) clearInterval(this.timer);
  }

  async list(page: number, pageSize: number) {
    const [total, rows] = await Promise.all([
      this.prisma.pushCampaign.count(),
      this.prisma.pushCampaign.findMany({ orderBy: { createdAt: 'desc' }, skip: (page - 1) * pageSize, take: pageSize, include: { city: { select: { name: true } } } }),
    ]);
    return { data: rows.map((r) => this.view(r)), page: { page, page_size: pageSize, total } };
  }

  async reach(audience: PushAudience, cityId?: string) {
    return { people: await this.prisma.user.count({ where: audienceWhere(audience, cityId) }) };
  }

  async create(actor: AuthUser, input: CampaignInput) {
    const title = input.title.trim();
    const body = input.body.trim();
    if (!title) throw AppError.rule('Write a title', [{ field: 'title', issue: 'required' }]);
    if (!body) throw AppError.rule('Write a message', [{ field: 'body', issue: 'required' }]);
    if (input.city_id && !(await this.prisma.city.count({ where: { id: input.city_id } }))) throw AppError.rule('Unknown area', [{ field: 'city_id', issue: 'not_found' }]);
    const imageUrl = input.image_media_id ? this.media.publicUrl((await this.media.requireReady(input.image_media_id, actor.userId, 'BANNER')).storageKey) : null;
    const c = await this.prisma.pushCampaign.create({
      data: { title, body, imageUrl, deepLink: input.deep_link || null, audience: input.audience, cityId: input.city_id ?? null, createdBy: actor.userId },
      include: { city: { select: { name: true } } },
    });
    await this.audit.record(actor, 'push_campaign.create', 'push_campaign', c.id, { after: this.view(c) });
    return this.view(c);
  }

  // ── Sending ──
  async run(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      for (;;) {
        // SENDING without progress for 5 minutes = the server stopped half way: pick it up again.
        const [claimed] = await this.prisma.$queryRaw<Array<{ id: string }>>`
          UPDATE push_campaigns SET status = 'SENDING', updated_at = now()
           WHERE id = (SELECT id FROM push_campaigns
                        WHERE status = 'QUEUED' OR (status = 'SENDING' AND updated_at < now() - interval '5 minutes')
                        ORDER BY created_at LIMIT 1 FOR UPDATE SKIP LOCKED)
          RETURNING id`;
        if (!claimed) return;
        await this.deliver(claimed.id);
      }
    } catch (e) {
      this.logger.error(`campaign failed, will be retried: ${(e as Error).message}`);
    } finally {
      this.running = false;
    }
  }

  async deliver(id: string): Promise<void> {
    const c = await this.prisma.pushCampaign.findUniqueOrThrow({ where: { id } });
    const data = { type: 'campaign', id: c.id, ...(c.deepLink && { link: c.deepLink }), ...(c.imageUrl && { image_url: c.imageUrl }) };
    const apps: AppKind[] = c.audience === 'ALL' ? ['CUSTOMER', 'VENDOR'] : [c.audience];
    const instant = (await this.settings.get()).instant_in_app;
    let cursor = c.lastUserId;
    for (;;) {
      const users = await this.prisma.user.findMany({
        where: { ...audienceWhere(c.audience, c.cityId), ...(cursor && { id: { gt: cursor } }) },
        select: { id: true },
        orderBy: { id: 'asc' },
        take: BATCH,
      });
      if (!users.length) break;
      const ids = users.map((u) => u.id);
      cursor = ids.at(-1)!;
      const now = new Date();
      await this.prisma.$transaction([
        this.prisma.notification.createMany({
          data: ids.map((userId) => ({ userId, eventKey: 'campaign', channel: 'IN_APP' as const, title: c.title, body: c.body, data, status: 'DELIVERED' as const, sentAt: now })),
        }),
        this.prisma.pushCampaign.update({ where: { id }, data: { lastUserId: cursor, recipients: { increment: ids.length } } }),
      ]);
      if (instant) this.realtime.emit({ rooms: ids.map((u) => `user:${u}`), type: 'notification:new', payload: { event: 'campaign' } });
      const sent = await this.pushTo(ids, apps, { title: c.title, body: c.body, data, imageUrl: c.imageUrl ?? undefined });
      if (sent) await this.prisma.pushCampaign.update({ where: { id }, data: { pushSent: { increment: sent } } });
    }
    await this.prisma.pushCampaign.update({ where: { id }, data: { status: 'SENT', sentAt: new Date() } });
  }

  private async pushTo(userIds: string[], apps: AppKind[], msg: { title: string; body: string; data: Record<string, string>; imageUrl?: string }): Promise<number> {
    if (!this.settings.phonePushConfigured) return 0;
    const muted = await this.prisma.notificationPreference.findMany({ where: { userId: { in: userIds }, channel: 'PUSH', topic: 'PROMOTIONS', enabled: false }, select: { userId: true } });
    const devices = await this.prisma.deviceToken.findMany({
      where: { userId: { in: userIds, notIn: muted.map((m) => m.userId) }, app: { in: apps } },
      select: { fcmToken: true },
    });
    let sent = 0;
    for (let i = 0; i < devices.length; i += PUSH_BATCH) {
      try {
        const res = await this.push.send(devices.slice(i, i + PUSH_BATCH).map((d) => d.fcmToken), msg);
        sent += res.sent;
        if (res.invalidTokens.length) await this.prisma.deviceToken.deleteMany({ where: { fcmToken: { in: res.invalidTokens } } });
      } catch (e) {
        // The inbox entry is already saved; a push outage must not stop the rest.
        this.logger.warn(`push batch failed: ${(e as Error).message}`);
      }
    }
    return sent;
  }

  private view(c: PushCampaign & { city?: { name: unknown } | null }) {
    return {
      id: c.id,
      title: c.title,
      body: c.body,
      image_url: this.storage.currentUrl(c.imageUrl),
      deep_link: c.deepLink,
      audience: c.audience,
      city: c.city ? { id: c.cityId, name: t(c.city.name, 'en') } : null,
      status: c.status,
      recipients: c.recipients,
      push_sent: c.pushSent,
      created_at: c.createdAt,
      sent_at: c.sentAt,
    };
  }
}
