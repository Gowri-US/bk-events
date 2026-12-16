import { Body, Controller, Get, Inject, Injectable, Patch } from '@nestjs/common';
import { IsBoolean, IsInt, IsOptional, Max, Min } from 'class-validator';
import { Apps, CurrentUser, RequirePermissions } from '../../common/auth/decorators.js';
import { ENV, type Env } from '../../config/env.js';
import { AuditService } from '../../infra/audit/audit.service.js';
import { PrismaService } from '../../infra/prisma/prisma.service.js';
import type { AuthUser } from '../auth/auth.types.js';

const KEY = 'notifications.push';
const CACHE_MS = 30_000;

export interface PushSettings {
  /** Automatic notifications also go to phones. Off = they only land in the in-app inbox. */
  phone_push: boolean;
  /** Open apps refresh the bell at once (Socket.IO `notification:new`). */
  instant_in_app: boolean;
  booking_reminders: boolean;
  /** Hour of the day in India (0–23) from which the reminder goes out. */
  booking_reminder_hour: number;
  subscription_reminders: boolean;
  subscription_reminder_hour: number;
  chat_messages: boolean;
  reviews: boolean;
}

export const PUSH_DEFAULTS: PushSettings = {
  phone_push: true,
  instant_in_app: true,
  booking_reminders: true,
  booking_reminder_hour: 7,
  subscription_reminders: true,
  subscription_reminder_hour: 9,
  chat_messages: true,
  reviews: true,
};

/** Events an admin can switch off. Booking and payment updates are not here: people must always get those. */
export function eventEnabled(eventType: string, s: PushSettings): boolean {
  if (eventType.startsWith('chat.')) return s.chat_messages;
  if (eventType === 'review.created') return s.reviews;
  return true;
}

export class PushSettingsDto implements Partial<PushSettings> {
  @IsOptional() @IsBoolean() phone_push?: boolean;
  @IsOptional() @IsBoolean() instant_in_app?: boolean;
  @IsOptional() @IsBoolean() booking_reminders?: boolean;
  @IsOptional() @IsInt() @Min(0) @Max(23) booking_reminder_hour?: number;
  @IsOptional() @IsBoolean() subscription_reminders?: boolean;
  @IsOptional() @IsInt() @Min(0) @Max(23) subscription_reminder_hour?: number;
  @IsOptional() @IsBoolean() chat_messages?: boolean;
  @IsOptional() @IsBoolean() reviews?: boolean;
}

@Injectable()
export class PushSettingsService {
  private cache?: { at: number; value: PushSettings };

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  /** Phones can be reached: Firebase credentials are on the server. */
  get phonePushConfigured(): boolean {
    return this.env.PUSH_PROVIDER === 'fcm';
  }

  async get(): Promise<PushSettings> {
    if (this.cache && Date.now() - this.cache.at < CACHE_MS) return this.cache.value;
    const row = await this.prisma.platformSetting.findUnique({ where: { key: KEY } });
    const value = { ...PUSH_DEFAULTS, ...((row?.value ?? {}) as Partial<PushSettings>) };
    this.cache = { at: Date.now(), value };
    return value;
  }

  async view() {
    const [settings, devices] = await Promise.all([this.get(), this.prisma.deviceToken.count()]);
    return { ...settings, phone_push_configured: this.phonePushConfigured, devices };
  }

  async update(actor: AuthUser, dto: PushSettingsDto) {
    this.cache = undefined;
    const before = await this.get();
    const value = { ...before, ...Object.fromEntries(Object.entries(dto).filter(([, v]) => v !== undefined)) };
    await this.prisma.platformSetting.upsert({
      where: { key: KEY },
      create: { key: KEY, value, description: 'Automatic notifications: which go out, and when', updatedBy: actor.userId },
      update: { value, updatedBy: actor.userId },
    });
    this.cache = undefined;
    await this.audit.record(actor, 'settings.push_update', 'platform_setting', null, { before, after: value });
    return this.view();
  }
}

@Controller('admin/settings/push')
@Apps('ADMIN')
@RequirePermissions('content:write')
export class PushSettingsController {
  constructor(private readonly svc: PushSettingsService) {}

  @Get()
  get() {
    return this.svc.view();
  }

  @Patch()
  update(@CurrentUser() u: AuthUser, @Body() dto: PushSettingsDto) {
    return this.svc.update(u, dto);
  }
}
