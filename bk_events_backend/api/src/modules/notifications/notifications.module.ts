import { Body, Controller, Get, HttpCode, Module, Post, Put, Query } from '@nestjs/common';
import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsBoolean, IsIn, IsInt, IsOptional, IsString, IsUUID, Length, Matches, Max, MaxLength, Min, ValidateIf } from 'class-validator';
import { Apps, CurrentUser, RequirePermissions } from '../../common/auth/decorators.js';
import { Idempotent } from '../../common/idempotency/idempotency.interceptor.js';
import type { NotifChannel, PushAudience } from '../../generated/prisma/enums.js';
import { AuthModule } from '../auth/auth.module.js';
import type { AuthUser } from '../auth/auth.types.js';
import { MediaModule } from '../media/media.controller.js';
import { CampaignsService } from './campaigns.service.js';
import { NotificationsService } from './notifications.service.js';

export class InboxQuery {
  @IsOptional() @IsUUID() cursor?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(50) limit = 20;
}

export class MarkReadDto {
  /** Omit to mark everything read. */
  @IsOptional() @IsArray() @ArrayMaxSize(100) @IsUUID('all', { each: true }) ids?: string[];
}

export class TemplateDto {
  @Matches(/^[a-z_.]{3,60}$/) key!: string;
  @IsIn(['PUSH', 'SMS', 'EMAIL', 'WHATSAPP', 'IN_APP']) channel!: NotifChannel;
  @IsIn(['en', 'ml']) locale!: string;
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsString() @MaxLength(150) subject?: string | null;
  @IsString() @Length(1, 2000) body!: string;
  /** DLT template id for SMS (MSG91) / approved template for WhatsApp. */
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsString() @MaxLength(60) provider_template_id?: string | null;
  @IsOptional() @IsBoolean() is_active?: boolean;
}

export class CampaignDto {
  @IsString() @Length(1, 80) title!: string;
  @IsString() @Length(1, 300) body!: string;
  /** Optional picture uploaded with `POST /admin/media/banner-image`. */
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsUUID() image_media_id?: string | null;
  /** Screen that opens when it is tapped, e.g. `/service/<id>`. */
  @IsOptional() @ValidateIf((_, v) => v !== null) @Matches(/^\/[A-Za-z0-9/_\-?=&.%]*$/) @MaxLength(300) deep_link?: string | null;
  @IsIn(['CUSTOMER', 'VENDOR', 'ALL']) audience!: PushAudience;
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsUUID() city_id?: string | null;
}

export class ReachQuery {
  @IsIn(['CUSTOMER', 'VENDOR', 'ALL']) audience!: PushAudience;
  @IsOptional() @IsUUID() city_id?: string;
}

export class CampaignListQuery {
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) page = 1;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) page_size = 20;
}

/** docs/11 §16.8 — any signed-in user (customer, vendor or admin) has an inbox. */
@Controller('notifications')
export class InboxController {
  constructor(private readonly svc: NotificationsService) {}

  @Get()
  list(@CurrentUser() u: AuthUser, @Query() q: InboxQuery) {
    return this.svc.inbox(u.userId, q);
  }

  @Get('unread-count')
  unread(@CurrentUser() u: AuthUser) {
    return this.svc.unreadCount(u.userId);
  }

  @Post('read') @HttpCode(200)
  read(@CurrentUser() u: AuthUser, @Body() dto: MarkReadDto) {
    return this.svc.markRead(u.userId, dto.ids);
  }
}

/** docs/05 C8: override built-in texts per event × channel × language. */
@Controller('admin/notification-templates')
@Apps('ADMIN')
@RequirePermissions('content:write')
export class AdminTemplatesController {
  constructor(private readonly svc: NotificationsService) {}

  @Get()
  list() {
    return this.svc.listTemplates();
  }

  @Put()
  upsert(@Body() dto: TemplateDto) {
    return this.svc.upsertTemplate(dto);
  }
}

/** Notifications sent by hand: write, choose who, send (docs/05 C8). */
@Controller('admin/push-campaigns')
@Apps('ADMIN')
@RequirePermissions('content:write')
export class AdminCampaignsController {
  constructor(private readonly svc: CampaignsService) {}

  @Get()
  list(@Query() q: CampaignListQuery) {
    return this.svc.list(q.page, q.page_size);
  }

  /** How many people it would reach. */
  @Get('reach')
  reach(@Query() q: ReachQuery) {
    return this.svc.reach(q.audience, q.city_id);
  }

  /** Idempotency-Key: a double click never notifies people twice. */
  @Post() @Idempotent()
  create(@CurrentUser() u: AuthUser, @Body() dto: CampaignDto) {
    return this.svc.create(u, dto);
  }
}

@Module({
  imports: [AuthModule, MediaModule],
  controllers: [InboxController, AdminTemplatesController, AdminCampaignsController],
  providers: [NotificationsService, CampaignsService],
  exports: [NotificationsService],
})
export class NotificationsModule {}
