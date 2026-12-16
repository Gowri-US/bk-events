import { Inject, Injectable, Logger, OnApplicationBootstrap, OnApplicationShutdown } from '@nestjs/common';
import { ENV, type Env } from '../../config/env.js';
import { PrismaService } from '../../infra/prisma/prisma.service.js';
import { PushSettingsService } from '../settings/push-settings.js';

const INTERVAL_MS = 15 * 60_000;
/** Days before the booking date (IST) on which the vendor is reminded: D-2, D-1 and the day itself. */
export const REMINDER_DAYS = [2, 1, 0] as const;

/** Hour of `now` in IST (UTC+5:30, no DST). */
export function istHour(now: Date): number {
  return new Date(now.getTime() + 330 * 60_000).getUTCHours();
}

/**
 * Vendor booking reminders (docs/04 B3): for every CONFIRMED / IN_PROGRESS booking, one `booking.reminder` outbox
 * event per reminder day; the notifications relay turns it into an inbox entry + push for the vendor team.
 * Example: booking on 29 Nov → reminders on 27, 28 and 29 Nov. A booking made late (e.g. the day before)
 * only gets the reminders still ahead. Dedupe is by the outbox row itself (one per booking × days_before).
 * In-process timer like the hold sweeper; moves to the BullMQ worker with the other schedulers.
 */
@Injectable()
export class BookingRemindersService implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger(BookingRemindersService.name);
  private timer?: NodeJS.Timeout;
  private running = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: PushSettingsService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  onApplicationBootstrap(): void {
    if (this.env.NODE_ENV === 'test' || process.env.SWEEPER_ENABLED === 'false') return;
    this.timer = setInterval(() => void this.run(), INTERVAL_MS);
    this.timer.unref();
    setTimeout(() => void this.run(), 30_000).unref();
  }

  onApplicationShutdown(): void {
    if (this.timer) clearInterval(this.timer);
  }

  async run(now = new Date()): Promise<number> {
    if (this.running) return 0;
    this.running = true;
    try {
      // From the hour the admin chose (07:00 IST by default), so nobody is woken up at midnight for the D-2 notice.
      const s = await this.settings.get();
      if (!s.booking_reminders || istHour(now) < s.booking_reminder_hour) return 0;
      const due = await this.prisma.$queryRaw<Array<{ id: string; days_before: number }>>`
        SELECT b.id, d.days_before
          FROM bookings b
         CROSS JOIN LATERAL (
           SELECT ((b.starts_at AT TIME ZONE 'Asia/Kolkata')::date - (${now}::timestamptz AT TIME ZONE 'Asia/Kolkata')::date)::int AS days_before
         ) d
         WHERE b.status IN ('CONFIRMED', 'IN_PROGRESS')
           AND b.ends_at > ${now}::timestamptz
           AND d.days_before = ANY(${[...REMINDER_DAYS]}::int[])
           AND NOT EXISTS (
             SELECT 1 FROM outbox_events o
              WHERE o.aggregate = 'booking' AND o.aggregate_id = b.id AND o.event_type = 'booking.reminder'
                AND (o.payload->>'days_before')::int = d.days_before)
         LIMIT 500`;
      for (const r of due) {
        await this.prisma.outboxEvent.create({ data: { aggregate: 'booking', aggregateId: r.id, eventType: 'booking.reminder', payload: { days_before: r.days_before } } });
      }
      if (due.length) this.logger.log(`queued ${due.length} booking reminder(s)`);
      return due.length;
    } catch (e) {
      this.logger.error(`reminders failed: ${(e as Error).message}`);
      return 0;
    } finally {
      this.running = false;
    }
  }
}
