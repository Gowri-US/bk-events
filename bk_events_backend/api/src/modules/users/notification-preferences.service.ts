import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../infra/prisma/prisma.service.js';
import type { NotifChannel } from '../../generated/prisma/enums.js';

export const NOTIF_TOPICS = ['BOOKINGS', 'PAYMENTS', 'CHAT', 'REMINDERS', 'PROMOTIONS'] as const;
export type NotifTopic = (typeof NOTIF_TOPICS)[number];
export const PREF_CHANNELS: NotifChannel[] = ['PUSH', 'SMS', 'EMAIL', 'WHATSAPP'];

/** Transactional topics can't be fully muted: at least push stays on so users learn about their bookings/money. */
export const LOCKED: Array<[NotifChannel, NotifTopic]> = [
  ['PUSH', 'BOOKINGS'],
  ['PUSH', 'PAYMENTS'],
];

export function defaultEnabled(channel: NotifChannel, topic: NotifTopic): boolean {
  return !(topic === 'PROMOTIONS' && (channel === 'SMS' || channel === 'WHATSAPP'));
}

export interface PreferenceItem {
  channel: NotifChannel;
  topic: NotifTopic;
  enabled: boolean;
  locked?: boolean;
}

@Injectable()
export class NotificationPreferencesService {
  constructor(private readonly prisma: PrismaService) {}

  async get(userId: string): Promise<PreferenceItem[]> {
    const saved = await this.prisma.notificationPreference.findMany({ where: { userId } });
    const map = new Map(saved.map((p) => [`${p.channel}:${p.topic}`, p.enabled]));
    return PREF_CHANNELS.flatMap((channel) =>
      NOTIF_TOPICS.map((topic) => {
        const locked = LOCKED.some(([c, t]) => c === channel && t === topic);
        return {
          channel,
          topic,
          enabled: locked || (map.get(`${channel}:${topic}`) ?? defaultEnabled(channel, topic)),
          ...(locked ? { locked } : {}),
        };
      }),
    );
  }

  async set(userId: string, items: PreferenceItem[]): Promise<PreferenceItem[]> {
    const writable = items.filter((i) => !LOCKED.some(([c, t]) => c === i.channel && t === i.topic));
    await this.prisma.$transaction(
      writable.map((i) =>
        this.prisma.notificationPreference.upsert({
          where: { userId_channel_topic: { userId, channel: i.channel, topic: i.topic } },
          create: { userId, channel: i.channel, topic: i.topic, enabled: i.enabled },
          update: { enabled: i.enabled },
        }),
      ),
    );
    return this.get(userId);
  }
}
