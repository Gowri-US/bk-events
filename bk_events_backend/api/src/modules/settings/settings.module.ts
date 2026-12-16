import { Body, Controller, Get, Global, Inject, Injectable, Module, Patch } from '@nestjs/common';
import { IsBoolean } from 'class-validator';
import { Apps, CurrentUser, RequirePermissions } from '../../common/auth/decorators.js';
import { AppError } from '../../common/errors/app-error.js';
import { ENV, type Env } from '../../config/env.js';
import { AuditService } from '../../infra/audit/audit.service.js';
import { PrismaService } from '../../infra/prisma/prisma.service.js';
import type { AuthUser } from '../auth/auth.types.js';
import { PushSettingsController, PushSettingsService } from './push-settings.js';

const ONLINE_PAYMENTS = 'payments.online_enabled';

export class UpdateSettingsDto {
  @IsBoolean() online_payments!: boolean;
}

/** Platform switches stored in `platform_settings` (docs/05 C9). */
@Injectable()
export class PlatformSettingsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  /** Razorpay keys are server secrets: they come from the environment, never from the admin panel. */
  get gatewayConfigured(): boolean {
    return !!this.env.RAZORPAY_KEY_ID && !!this.env.RAZORPAY_KEY_SECRET;
  }

  /**
   * ON: customers pay through Razorpay and the payment confirms the booking.
   * OFF: the vendor's acceptance confirms it and the customer pays the vendor directly.
   * Until an admin chooses, it follows whether Razorpay is configured.
   */
  async onlinePaymentsEnabled(): Promise<boolean> {
    const row = await this.prisma.platformSetting.findUnique({ where: { key: ONLINE_PAYMENTS } });
    return row ? row.value === true : this.gatewayConfigured;
  }

  async view() {
    return {
      online_payments: await this.onlinePaymentsEnabled(),
      razorpay: {
        configured: this.gatewayConfigured,
        webhook_configured: !!this.env.RAZORPAY_WEBHOOK_SECRET,
        mode: !this.env.RAZORPAY_KEY_ID ? null : this.env.RAZORPAY_KEY_ID.startsWith('rzp_live_') ? 'LIVE' : 'TEST',
      },
    };
  }

  async update(actor: AuthUser, dto: UpdateSettingsDto) {
    if (dto.online_payments && !this.gatewayConfigured) {
      throw AppError.rule('Add the Razorpay keys to the server first (RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET)', [{ field: 'online_payments', issue: 'gateway_not_configured' }]);
    }
    const before = await this.onlinePaymentsEnabled();
    await this.prisma.platformSetting.upsert({
      where: { key: ONLINE_PAYMENTS },
      create: { key: ONLINE_PAYMENTS, value: dto.online_payments, description: 'Customers pay online (Razorpay) to confirm a booking', updatedBy: actor.userId },
      update: { value: dto.online_payments, updatedBy: actor.userId },
    });
    await this.audit.record(actor, 'settings.update', 'platform_setting', null, { before: { online_payments: before }, after: { online_payments: dto.online_payments } });
    return this.view();
  }
}

@Controller('admin/settings')
@Apps('ADMIN')
@RequirePermissions('settings:write')
export class AdminSettingsController {
  constructor(private readonly settings: PlatformSettingsService) {}

  @Get()
  get() {
    return this.settings.view();
  }

  @Patch()
  update(@CurrentUser() u: AuthUser, @Body() dto: UpdateSettingsDto) {
    return this.settings.update(u, dto);
  }
}

@Global()
@Module({
  controllers: [AdminSettingsController, PushSettingsController],
  providers: [PlatformSettingsService, PushSettingsService],
  exports: [PlatformSettingsService, PushSettingsService],
})
export class SettingsModule {}
