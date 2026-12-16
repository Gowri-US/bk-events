import { Inject, Injectable, Logger, OnApplicationBootstrap, OnApplicationShutdown } from '@nestjs/common';
import { ENV, type Env } from '../../config/env.js';
import { PrismaService } from '../../infra/prisma/prisma.service.js';
import { BookingEngineService } from './booking-engine.service.js';

const INTERVAL_MS = 60_000;
const BATCH = 200;

/**
 * Hold sweeper (docs/07 §11.4): every minute expires unanswered requests and unpaid HARD holds.
 * Runs in-process for now (single API instance); moves to the BullMQ worker with delayed jobs later.
 * SKIP LOCKED makes concurrent sweepers on several instances safe; each booking transition re-checks under lock.
 */
@Injectable()
export class BookingExpiryService implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger(BookingExpiryService.name);
  private timer?: NodeJS.Timeout;
  private running = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly engine: BookingEngineService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  onApplicationBootstrap(): void {
    if (this.env.NODE_ENV === 'test' || process.env.SWEEPER_ENABLED === 'false') return;
    this.timer = setInterval(() => void this.sweep(), INTERVAL_MS);
    this.timer.unref();
  }

  onApplicationShutdown(): void {
    if (this.timer) clearInterval(this.timer);
  }

  async sweep(): Promise<{ requests: number; holds: number }> {
    if (this.running) return { requests: 0, holds: 0 };
    this.running = true;
    try {
      const requests = await this.prisma.$queryRaw<Array<{ id: string }>>`
        SELECT id FROM bookings WHERE status = 'PENDING_VENDOR_APPROVAL' AND vendor_response_due_at < now()
         ORDER BY vendor_response_due_at LIMIT ${BATCH} FOR UPDATE SKIP LOCKED`;
      const holds = await this.prisma.$queryRaw<Array<{ id: string }>>`
        SELECT DISTINCT b.id FROM bookings b JOIN booking_holds h ON h.booking_id = b.id
         WHERE b.status = 'AWAITING_PAYMENT' AND h.kind = 'HARD' AND h.status = 'ACTIVE' AND h.expires_at < now()
         LIMIT ${BATCH}`;
      let r = 0;
      let h = 0;
      for (const { id } of requests) if (await this.safe(() => this.engine.expireRequest(id))) r++;
      for (const { id } of holds) if (await this.safe(() => this.engine.expirePaymentHold(id))) h++;
      if (r || h) this.logger.log(`expired ${r} request(s), ${h} payment hold(s)`);
      return { requests: r, holds: h };
    } catch (e) {
      this.logger.error(`sweep failed: ${(e as Error).message}`);
      return { requests: 0, holds: 0 };
    } finally {
      this.running = false;
    }
  }

  private async safe(fn: () => Promise<boolean>): Promise<boolean> {
    try {
      return await fn();
    } catch (e) {
      this.logger.warn(`expiry skipped: ${(e as Error).message}`);
      return false;
    }
  }
}
