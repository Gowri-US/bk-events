import { Inject, Injectable, Logger, OnApplicationBootstrap, OnApplicationShutdown, Optional } from '@nestjs/common';
import { ENV, type Env } from '../../config/env.js';
import { formatInr } from '../../common/business-defaults.js';
import { AppError } from '../../common/errors/app-error.js';
import { parseLocale, t, type Locale } from '../../common/i18n.js';
import { EmailProvider, PushProvider, SmsProvider } from '../../infra/messaging/providers.js';
import { PrismaService } from '../../infra/prisma/prisma.service.js';
import { RealtimeBus } from '../../infra/realtime/realtime.bus.js';
import type { AppKind, NotifChannel } from '../../generated/prisma/enums.js';
import { defaultEnabled, LOCKED } from '../users/notification-preferences.service.js';
import { StorageService } from '../../infra/storage/storage.service.js';
import { eventEnabled, PUSH_DEFAULTS, PushSettingsService } from '../settings/push-settings.js';
import { RULES, type Audience, type NotificationRule } from './rules.js';
import { defaultText, render, type MessageText } from './templates.js';

export interface OutboxRow {
  id: bigint;
  aggregate: string;
  aggregate_id: string;
  event_type: string;
  payload: Record<string, unknown>;
  attempts: number;
}

export interface EventContext {
  vars: Record<string, string | undefined>;
  data: Record<string, string>; // deep-link payload for push
  customerId?: string;
  vendorId?: string;
  openerId?: string; // support tickets
}

interface Recipient {
  id: string;
  phone: string | null;
  email: string | null;
  locale: string;
  app: AppKind;
}

const MAX_ATTEMPTS = 5;
const TEMPLATE_TTL_MS = 60_000;

/**
 * Outbox → notifications (docs/08: domain modules never call notifications directly).
 * Each event is mapped by RULES to recipients/channels, rendered from DB templates (fallback: built-ins),
 * filtered by user preferences, stored (inbox + delivery log) and delivered.
 */
@Injectable()
export class NotificationsService implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger(NotificationsService.name);
  private timer?: NodeJS.Timeout;
  private running = false;
  private templateCache = new Map<string, { at: number; row: { subject: string | null; body: string; providerTemplateId: string | null } | null }>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly push: PushProvider,
    private readonly sms: SmsProvider,
    private readonly email: EmailProvider,
    @Inject(ENV) private readonly env: Env,
    @Optional() private readonly realtime?: RealtimeBus,
    @Optional() private readonly settings?: PushSettingsService,
    @Optional() private readonly storage?: StorageService,
  ) {}

  onApplicationBootstrap(): void {
    if (this.env.NODE_ENV === 'test' || process.env.SWEEPER_ENABLED === 'false') return;
    this.timer = setInterval(() => void this.relay(), 5_000);
    this.timer.unref();
  }

  onApplicationShutdown(): void {
    if (this.timer) clearInterval(this.timer);
  }

  /** Claims a batch of outbox rows (SKIP LOCKED → safe with several instances), processes, releases failures for retry. */
  async relay(): Promise<number> {
    if (this.running) return 0;
    this.running = true;
    try {
      const rows = await this.prisma.$queryRaw<OutboxRow[]>`
        UPDATE outbox_events SET published_at = now(), attempts = attempts + 1
         WHERE id IN (SELECT id FROM outbox_events WHERE published_at IS NULL ORDER BY id LIMIT 50 FOR UPDATE SKIP LOCKED)
        RETURNING id, aggregate, aggregate_id, event_type, payload, attempts`;
      for (const row of rows.sort((a, b) => Number(a.id - b.id))) {
        try {
          await this.handle(row);
        } catch (e) {
          const retry = row.attempts < MAX_ATTEMPTS;
          if (retry) await this.prisma.outboxEvent.update({ where: { id: row.id }, data: { publishedAt: null } });
          this.logger.error(`outbox ${row.id} ${row.event_type} failed (attempt ${row.attempts}${retry ? ', will retry' : ', giving up'}): ${(e as Error).message}`);
        }
      }
      return rows.length;
    } finally {
      this.running = false;
    }
  }

  async handle(row: OutboxRow): Promise<number> {
    const rules = RULES[row.event_type];
    const live = row.aggregate === 'booking' || row.event_type.startsWith('payment.');
    if (!rules?.length && !live) return 0;
    const ctx = await this.context(row);
    if (live && ctx.data.type === 'booking') {
      // Live lists/badges in the apps (Socket.IO `booking:updated`); clients refetch the booking.
      const p = row.payload ?? {};
      this.realtime?.emit({
        rooms: [ctx.customerId && `user:${ctx.customerId}`, ctx.vendorId && `vendor:${ctx.vendorId}`].filter((r): r is string => !!r),
        type: 'booking:updated',
        payload: { id: ctx.data.id, code: ctx.data.code, event: row.event_type, status: typeof p.to === 'string' ? p.to : null },
      });
    }
    if (!rules?.length) return 0;
    if (this.settings && !eventEnabled(row.event_type, await this.settings.get())) return 0;
    let sent = 0;
    for (const rule of rules) {
      for (const r of await this.recipients(rule.audience, ctx)) {
        sent += await this.deliver(r, rule, row.event_type, ctx);
      }
    }
    return sent;
  }

  // ── Inbox (docs/11 §16.8) ──
  async inbox(userId: string, q: { cursor?: string; limit: number }) {
    const rows = await this.prisma.notification.findMany({
      where: { userId, channel: 'IN_APP' },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: q.limit + 1,
      ...(q.cursor && { cursor: { id: q.cursor }, skip: 1 }),
    });
    const more = rows.length > q.limit;
    const data = rows.slice(0, q.limit).map((n) => ({ id: n.id, event: n.eventKey, title: n.title, body: n.body, data: this.withCurrentImage(n.data), read: !!n.readAt, at: n.createdAt }));
    return { data, page: { next_cursor: more ? data.at(-1)!.id : null, has_more: more } };
  }

  /** Dev: saved picture addresses follow the Wi-Fi (StorageService.currentUrl). */
  private withCurrentImage(data: unknown) {
    const d = data as Record<string, unknown> | null;
    return typeof d?.image_url === 'string' && this.storage ? { ...d, image_url: this.storage.currentUrl(d.image_url) } : data;
  }

  async unreadCount(userId: string) {
    return { unread: await this.prisma.notification.count({ where: { userId, channel: 'IN_APP', readAt: null } }) };
  }

  async markRead(userId: string, ids?: string[]) {
    const { count } = await this.prisma.notification.updateMany({
      where: { userId, channel: 'IN_APP', readAt: null, ...(ids?.length && { id: { in: ids } }) },
      data: { readAt: new Date(), status: 'READ' },
    });
    return { updated: count };
  }

  // ── Admin templates (docs/05 C8) ──
  async listTemplates() {
    const rows = await this.prisma.notificationTemplate.findMany({ orderBy: [{ eventKey: 'asc' }, { channel: 'asc' }, { locale: 'asc' }] });
    return {
      overrides: rows.map((r) => ({ id: r.id, key: r.eventKey, channel: r.channel, locale: r.locale, subject: r.subject, body: r.body, provider_template_id: r.providerTemplateId, is_active: r.isActive })),
      defaults: Object.entries(defaultTemplatesForAdmin()),
    };
  }

  async upsertTemplate(input: { key: string; channel: NotifChannel; locale: string; subject?: string | null; body: string; provider_template_id?: string | null; is_active?: boolean }) {
    if (!defaultText(input.key, 'en')) throw AppError.rule('Unknown template key', [{ field: 'key', issue: 'not_found' }]);
    const row = await this.prisma.notificationTemplate.upsert({
      where: { eventKey_channel_locale: { eventKey: input.key, channel: input.channel, locale: input.locale } },
      create: { eventKey: input.key, channel: input.channel, locale: input.locale, subject: input.subject ?? null, body: input.body, providerTemplateId: input.provider_template_id ?? null, isActive: input.is_active ?? true },
      update: { subject: input.subject, body: input.body, providerTemplateId: input.provider_template_id, isActive: input.is_active },
    });
    this.templateCache.clear();
    return { id: row.id };
  }

  // ── internals ──
  async context(row: OutboxRow): Promise<EventContext> {
    const p = row.payload ?? {};
    const amountMinor = typeof p.amount_minor === 'number' ? p.amount_minor : undefined;
    const base: Record<string, string | undefined> = {
      reason: typeof p.reason === 'string' ? p.reason : undefined,
      amount: amountMinor === undefined ? undefined : formatInr(amountMinor),
      utr: typeof p.utr === 'string' ? p.utr : undefined,
      when: typeof p.days_before === 'number' ? (p.days_before === 0 ? 'today' : p.days_before === 1 ? 'tomorrow' : `in ${p.days_before} days`) : undefined,
    };

    if (row.aggregate === 'booking' || row.aggregate === 'payment') {
      const bookingId = row.aggregate === 'payment'
        ? (await this.prisma.payment.findUnique({ where: { id: row.aggregate_id }, select: { bookingId: true } }))?.bookingId
        : row.aggregate_id;
      const b = bookingId
        ? await this.prisma.booking.findUnique({
            where: { id: bookingId },
            include: { service: { select: { title: true } }, vendor: { select: { id: true, businessName: true } }, customer: { select: { id: true, fullName: true } }, holds: { where: { kind: 'HARD', status: 'ACTIVE' } } },
          })
        : null;
      if (!b) return { vars: base, data: {} };
      const schedule = ((b.priceSnapshot as { breakdown?: { schedule?: Array<{ kind: string; amount_minor: number }> } }).breakdown?.schedule ?? []);
      const firstDue = schedule.find((s) => s.kind === 'ADVANCE' || s.kind === 'FULL')?.amount_minor;
      return {
        customerId: b.customer.id,
        vendorId: b.vendor.id,
        data: { type: 'booking', id: b.id, code: b.code },
        vars: {
          ...base,
          code: b.code,
          service: t(b.service.title, 'en') ?? 'your booking',
          vendor: b.vendor.businessName,
          customer: b.customer.fullName?.split(/\s+/)[0] ?? 'A customer',
          date: formatDate(b.startsAt, b.timezone),
          respond_by: b.vendorResponseDueAt ? formatDate(b.vendorResponseDueAt, b.timezone) : undefined,
          pay_by: b.holds[0] ? formatDate(b.holds[0].expiresAt, b.timezone) : undefined,
          amount: base.amount ?? (row.event_type === 'booking.vendor_accept' && firstDue ? formatInr(firstDue) : row.event_type === 'booking.late_payment_conflict' ? formatInr(Number(b.paidMinor)) : undefined),
          reason: base.reason ?? b.cancelReason ?? undefined,
        },
      };
    }

    if (row.aggregate === 'subscription') {
      const s = await this.prisma.vendorSubscription.findUnique({ where: { id: row.aggregate_id }, include: { plan: { select: { name: true } } } });
      if (!s) return { vars: base, data: {} };
      return { vendorId: s.vendorId, data: { type: 'subscription', id: s.id }, vars: { ...base, plan: t(s.plan.name, 'en') ?? 'subscription', date: s.endsAt ? formatDate(s.endsAt, 'Asia/Kolkata') : undefined } };
    }

    if (row.aggregate === 'ticket') {
      const tk = await this.prisma.ticket.findUnique({ where: { id: row.aggregate_id }, select: { id: true, code: true, subject: true, openedBy: true } });
      return tk ? { openerId: tk.openedBy, data: { type: 'ticket', id: tk.id, code: tk.code }, vars: { ...base, code: tk.code, subject: tk.subject } } : { vars: base, data: {} };
    }

    if (row.aggregate === 'conversation') {
      const c = await this.prisma.conversation.findUnique({ where: { id: row.aggregate_id }, include: { vendor: { select: { businessName: true } }, customer: { select: { fullName: true } } } });
      if (!c) return { vars: base, data: {} };
      return {
        customerId: c.customerId,
        vendorId: c.vendorId,
        data: { type: 'conversation', id: c.id },
        vars: { ...base, vendor: c.vendor.businessName, customer: c.customer.fullName?.split(/\s+/)[0] ?? 'Customer', preview: typeof p.preview === 'string' ? p.preview : '' },
      };
    }

    if (row.aggregate === 'review') {
      const r = await this.prisma.review.findUnique({ where: { id: row.aggregate_id }, include: { service: { select: { title: true } }, customer: { select: { fullName: true } } } });
      if (!r) return { vars: base, data: {} };
      return {
        vendorId: r.vendorId,
        data: { type: 'review', id: r.id },
        vars: { ...base, rating: String(r.rating), service: t(r.service.title, 'en') ?? 'your listing', customer: r.customer.fullName?.split(/\s+/)[0] ?? 'A customer' },
      };
    }

    if (row.aggregate === 'service') {
      const s = await this.prisma.service.findUnique({ where: { id: row.aggregate_id }, select: { title: true, vendorId: true, vendor: { select: { businessName: true } } } });
      return { vendorId: s?.vendorId, data: { type: 'service', id: row.aggregate_id }, vars: { ...base, service: t(s?.title, 'en') ?? 'Your listing', vendor: s?.vendor.businessName } };
    }

    if (row.aggregate === 'rfq') {
      const r = await this.prisma.rfq.findUnique({ where: { id: row.aggregate_id }, include: { category: { select: { name: true } }, customer: { select: { fullName: true } } } });
      if (!r) return { vars: base, data: {} };
      const vendorId = typeof p.vendor_id === 'string' ? p.vendor_id : undefined;
      const vendor = vendorId ? await this.prisma.vendor.findUnique({ where: { id: vendorId }, select: { businessName: true } }) : null;
      return {
        customerId: r.customerId,
        vendorId,
        data: { type: 'rfq', id: r.id },
        vars: { ...base, category: t(r.category.name, 'en') ?? 'your event', date: formatDate(r.neededOn, 'Asia/Kolkata'), customer: r.customer.fullName?.split(/\s+/)[0] ?? 'A customer', vendor: vendor?.businessName },
      };
    }

    if (row.aggregate === 'vendor') {
      const v = await this.prisma.vendor.findUnique({ where: { id: row.aggregate_id }, select: { businessName: true } });
      const status = typeof p.to === 'string' ? p.to.toLowerCase().replace(/_/g, ' ') : undefined;
      return { vendorId: row.aggregate_id, data: { type: 'vendor', id: row.aggregate_id }, vars: { ...base, vendor: v?.businessName, status } };
    }
    return { vars: base, data: {} };
  }

  private async recipients(audience: Audience, ctx: EventContext): Promise<Recipient[]> {
    const select = { id: true, phone: true, email: true, locale: true, status: true } as const;
    const ok = <T extends { status: string }>(u: T | null): u is T => !!u && u.status === 'ACTIVE';
    switch (audience) {
      case 'customer': {
        if (!ctx.customerId) return [];
        const u = await this.prisma.user.findUnique({ where: { id: ctx.customerId }, select });
        return ok(u) ? [{ ...u, app: 'CUSTOMER' }] : [];
      }
      case 'vendor_owner':
      case 'vendor': {
        if (!ctx.vendorId) return [];
        const roles = audience === 'vendor_owner' ? (['OWNER'] as const) : (['OWNER', 'MANAGER', 'COORDINATOR'] as const);
        const staff = await this.prisma.vendorStaff.findMany({ where: { vendorId: ctx.vendorId, status: 'ACTIVE', deletedAt: null, role: { in: [...roles] } }, select: { user: { select } } });
        return staff.map((s) => s.user).filter(ok).map((u) => ({ ...u, app: 'VENDOR' as const }));
      }
      case 'ticket_opener': {
        if (!ctx.openerId) return [];
        const u = await this.prisma.user.findUnique({ where: { id: ctx.openerId }, select: { ...select, roles: { select: { role: { select: { scope: true } } } }, staffOf: { where: { status: 'ACTIVE' }, select: { id: true }, take: 1 } } });
        if (!ok(u)) return [];
        // Deliver push to the app the person most likely used: vendor app if they are on a vendor team.
        return [{ id: u.id, phone: u.phone, email: u.email, locale: u.locale, app: u.staffOf.length ? 'VENDOR' : 'CUSTOMER' }];
      }
      case 'ops_admins':
      case 'finance_admins':
      case 'vendor_support_admins': {
        const roleKeys = audience === 'finance_admins' ? ['FINANCE_ADMIN', 'SUPER_ADMIN'] : audience === 'ops_admins' ? ['OPERATIONS_ADMIN', 'SUPER_ADMIN'] : ['VENDOR_SUPPORT_ADMIN', 'SUPER_ADMIN'];
        const users = await this.prisma.user.findMany({ where: { roles: { some: { role: { key: { in: roleKeys } } } }, deletedAt: null }, select });
        return users.filter(ok).map((u) => ({ ...u, app: 'ADMIN' as const }));
      }
    }
  }

  private async deliver(r: Recipient, rule: NotificationRule, eventType: string, ctx: EventContext): Promise<number> {
    const locale: Locale = parseLocale(r.locale);
    const prefs = await this.prisma.notificationPreference.findMany({ where: { userId: r.id } });
    const admin = (await this.settings?.get()) ?? PUSH_DEFAULTS;
    const allowed = (ch: NotifChannel) =>
      (ch !== 'PUSH' || admin.phone_push) &&
      (ch === 'IN_APP' ||
      LOCKED.some(([c, tp]) => c === ch && tp === rule.topic) ||
      (prefs.find((x) => x.channel === ch && x.topic === rule.topic)?.enabled ?? defaultEnabled(ch, rule.topic)));
    const channels = [...new Set<NotifChannel>([...(rule.inbox === false ? [] : (['IN_APP'] as NotifChannel[])), ...rule.channels])].filter(allowed);

    let delivered = 0;
    for (const channel of channels) {
      const tpl = await this.template(rule.template, channel, locale);
      if (!tpl) continue;
      const title = render(tpl.title, ctx.vars);
      const body = render(tpl.body, ctx.vars);
      const n = await this.prisma.notification.create({
        data: { userId: r.id, eventKey: rule.template, channel, title, body, data: { ...ctx.data, event: eventType }, status: 'QUEUED' },
      });
      try {
        await this.send(channel, r, { title, body }, ctx, tpl.providerTemplateId);
        await this.prisma.notification.update({ where: { id: n.id }, data: { status: channel === 'IN_APP' ? 'DELIVERED' : 'SENT', sentAt: new Date() } });
        if (channel === 'IN_APP' && admin.instant_in_app) this.realtime?.emit({ rooms: [`user:${r.id}`], type: 'notification:new', payload: { event: eventType } });
        delivered++;
      } catch (e) {
        // A failed channel never blocks the others or the outbox event; the row keeps the error for support.
        await this.prisma.notification.update({ where: { id: n.id }, data: { status: 'FAILED', error: (e as Error).message.slice(0, 500) } });
      }
    }
    return delivered;
  }

  private async send(channel: NotifChannel, r: Recipient, msg: MessageText, ctx: EventContext, providerTemplateId: string | null) {
    switch (channel) {
      case 'IN_APP':
        return;
      case 'PUSH': {
        const devices = await this.prisma.deviceToken.findMany({ where: { userId: r.id, app: r.app }, select: { fcmToken: true } });
        if (!devices.length) throw new Error('no devices');
        const res = await this.push.send(devices.map((d) => d.fcmToken), { ...msg, data: ctx.data });
        if (res.invalidTokens.length) await this.prisma.deviceToken.deleteMany({ where: { fcmToken: { in: res.invalidTokens } } });
        if (res.sent === 0) throw new Error('push not delivered');
        return;
      }
      case 'SMS':
        if (!r.phone) throw new Error('no phone');
        return this.sms.sendText(r.phone, `${msg.title}: ${msg.body}`, providerTemplateId, stringVars(ctx.vars));
      case 'EMAIL':
        if (!r.email) throw new Error('no email');
        return this.email.send(r.email, msg.title, msg.body);
      case 'WHATSAPP':
        throw new Error('WhatsApp not enabled yet (P2)');
    }
  }

  /** DB override for (key, channel, locale) → (key, channel, en) → built-in default. */
  private async template(key: string, channel: NotifChannel, locale: Locale): Promise<(MessageText & { providerTemplateId: string | null }) | null> {
    for (const loc of locale === 'en' ? ['en'] : [locale, 'en']) {
      const ck = `${key}:${channel}:${loc}`;
      let hit = this.templateCache.get(ck);
      if (!hit || Date.now() - hit.at > TEMPLATE_TTL_MS) {
        const row = await this.prisma.notificationTemplate.findUnique({
          where: { eventKey_channel_locale: { eventKey: key, channel, locale: loc } },
          select: { subject: true, body: true, providerTemplateId: true, isActive: true },
        });
        hit = { at: Date.now(), row: row?.isActive ? row : null };
        this.templateCache.set(ck, hit);
      }
      if (hit.row) {
        const def = defaultText(key, loc as Locale);
        return { title: hit.row.subject ?? def?.title ?? '', body: hit.row.body, providerTemplateId: hit.row.providerTemplateId };
      }
    }
    const def = defaultText(key, locale);
    return def ? { ...def, providerTemplateId: null } : null;
  }
}

function formatDate(d: Date, tz: string): string {
  return new Intl.DateTimeFormat('en-IN', { timeZone: tz, day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' }).format(d);
}

function stringVars(vars: Record<string, string | undefined>): Record<string, string> {
  return Object.fromEntries(Object.entries(vars).filter((e): e is [string, string] => typeof e[1] === 'string'));
}

function defaultTemplatesForAdmin() {
  return Object.fromEntries(Object.entries(RULES).flatMap(([event, rules]) => rules.map((r) => [r.template, { event, audience: r.audience, channels: r.channels, text: defaultText(r.template, 'en') }])));
}
