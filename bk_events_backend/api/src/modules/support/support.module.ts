import { Body, Controller, Get, HttpCode, Module, Param, ParseUUIDPipe, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { Transform, Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsBoolean, IsIn, IsInt, IsOptional, IsString, IsUUID, Length, Max, Min, ValidateIf } from 'class-validator';
import { Apps, CurrentUser, RequirePermissions } from '../../common/auth/decorators.js';
import { Idempotent, IdempotencyInterceptor } from '../../common/idempotency/idempotency.interceptor.js';
import type { DisputeStatus, TicketCategory, TicketPriority, TicketStatus } from '../../generated/prisma/enums.js';
import { AuthModule } from '../auth/auth.module.js';
import type { AuthUser } from '../auth/auth.types.js';
import { BookingsModule } from '../bookings/bookings.module.js';
import { MediaModule } from '../media/media.controller.js';
import { PaymentsCoreModule } from '../payments/payments-core.module.js';
import { CurrentVendor, VendorPerm, type VendorContext } from '../vendors/vendor-access.js';
import { VendorContextGuard } from '../vendors/vendor-context.guard.js';
import { VendorsModule } from '../vendors/vendors.module.js';
import { DISPUTE_REASONS, DisputesService, type DisputeReason, type Resolution } from './disputes.service.js';
import { TicketsService } from './tickets.service.js';

const uuid = new ParseUUIDPipe();
const CATEGORIES = ['BOOKING', 'PAYMENT', 'REFUND', 'ACCOUNT', 'VENDOR_ONBOARDING', 'TECHNICAL', 'OTHER'] as const;
const STATUSES = ['OPEN', 'PENDING_USER', 'IN_PROGRESS', 'RESOLVED', 'CLOSED'] as const;
const PRIORITIES = ['LOW', 'MEDIUM', 'HIGH', 'URGENT'] as const;

export class OpenTicketDto {
  @IsIn(CATEGORIES) category!: TicketCategory;
  @IsString() @Length(3, 160) subject!: string;
  @IsString() @Length(5, 4000) description!: string;
  @IsOptional() @IsUUID() booking_id?: string;
  @IsOptional() @IsArray() @ArrayMaxSize(5) @IsUUID('all', { each: true }) attachment_ids?: string[];
}

export class TicketListQuery {
  @IsOptional() @IsIn(STATUSES) status?: TicketStatus;
  @IsOptional() @IsUUID() cursor?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(50) limit = 20;
}

export class ReplyDto {
  @IsString() @Length(1, 4000) body!: string;
  @IsOptional() @IsArray() @ArrayMaxSize(5) @IsUUID('all', { each: true }) attachment_ids?: string[];
}

export class DisputeDto {
  @IsIn(DISPUTE_REASONS) reason_code!: DisputeReason;
  @IsString() @Length(10, 4000) description!: string;
  @IsOptional() @IsArray() @ArrayMaxSize(10) @IsUUID('all', { each: true }) attachment_ids?: string[];
}

export class AdminTicketQuery {
  /** Omitted = unresolved only; ALL = every status. */
  @IsOptional() @IsIn([...STATUSES, 'ALL']) status?: TicketStatus | 'ALL';
  @IsOptional() @IsIn(PRIORITIES) priority?: TicketPriority;
  @IsOptional() @IsIn(['me', 'unassigned']) assignee?: 'me' | 'unassigned';
  @IsOptional() @Transform(({ value }) => value === 'true' || value === true) @IsBoolean() overdue?: boolean;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) page = 1;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) page_size = 20;
}

export class AdminReplyDto {
  @IsString() @Length(1, 4000) body!: string;
  @IsOptional() @IsBoolean() internal?: boolean;
  @IsOptional() @IsIn(STATUSES) status?: TicketStatus;
}

export class AdminTicketUpdateDto {
  @IsOptional() @IsIn(STATUSES) status?: TicketStatus;
  @IsOptional() @IsIn(PRIORITIES) priority?: TicketPriority;
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsUUID() assignee_id?: string | null;
}

export class AdminDisputeQuery {
  /** Omitted = open + under review; ALL = every status. */
  @IsOptional() @IsIn(['OPEN', 'UNDER_REVIEW', 'RESOLVED', 'REJECTED', 'ALL']) status?: DisputeStatus | 'ALL';
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) page = 1;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) page_size = 20;
}

export class ResolveDisputeDto {
  @IsIn(['NO_ACTION', 'PARTIAL_REFUND', 'FULL_REFUND', 'VENDOR_PENALTY']) resolution!: Resolution;
  @IsOptional() @IsInt() @Min(1) refund_minor?: number;
  @IsOptional() @IsInt() @Min(0) penalty_minor?: number;
  /** Sent to the customer and vendor. */
  @IsString() @Length(10, 2000) note!: string;
}

// ── Customer ──
@Controller()
@Apps('CUSTOMER')
@RequirePermissions('profile:manage')
export class CustomerSupportController {
  constructor(
    private readonly tickets: TicketsService,
    private readonly disputes: DisputesService,
  ) {}

  @Post('support/tickets')
  open(@CurrentUser() u: AuthUser, @Body() dto: OpenTicketDto) {
    return this.tickets.open(u, dto, { customerId: u.userId });
  }

  @Get('support/tickets')
  list(@CurrentUser() u: AuthUser, @Query() q: TicketListQuery) {
    return this.tickets.listMine(u, q);
  }

  @Get('support/tickets/:id')
  detail(@CurrentUser() u: AuthUser, @Param('id', uuid) id: string) {
    return this.tickets.detail(id, { userId: u.userId });
  }

  @Post('support/tickets/:id/messages')
  reply(@CurrentUser() u: AuthUser, @Param('id', uuid) id: string, @Body() dto: ReplyDto) {
    return this.tickets.replyAsOpener(u, id, dto.body, dto.attachment_ids);
  }

  @Post('bookings/:id/dispute') @Idempotent()
  dispute(@CurrentUser() u: AuthUser, @Param('id', uuid) id: string, @Body() dto: DisputeDto) {
    return this.disputes.raise(u, id, dto);
  }
}

// ── Vendor ──
@Controller('vendor')
@Apps('VENDOR')
@UseGuards(VendorContextGuard)
@VendorPerm('vendor:read')
export class VendorSupportController {
  constructor(
    private readonly tickets: TicketsService,
    private readonly disputes: DisputesService,
  ) {}

  @Post('support/tickets')
  open(@CurrentUser() u: AuthUser, @CurrentVendor() v: VendorContext, @Body() dto: OpenTicketDto) {
    return this.tickets.open(u, dto, { vendorId: v.vendorId });
  }

  @Get('support/tickets')
  list(@CurrentUser() u: AuthUser, @Query() q: TicketListQuery) {
    return this.tickets.listMine(u, q);
  }

  @Get('support/tickets/:id')
  detail(@CurrentUser() u: AuthUser, @Param('id', uuid) id: string) {
    return this.tickets.detail(id, { userId: u.userId });
  }

  @Post('support/tickets/:id/messages')
  reply(@CurrentUser() u: AuthUser, @Param('id', uuid) id: string, @Body() dto: ReplyDto) {
    return this.tickets.replyAsOpener(u, id, dto.body, dto.attachment_ids);
  }

  @Post('bookings/:id/dispute') @VendorPerm('bookings:manage') @Idempotent()
  dispute(@CurrentUser() u: AuthUser, @CurrentVendor() v: VendorContext, @Param('id', uuid) id: string, @Body() dto: DisputeDto) {
    return this.disputes.raise(u, id, dto, v);
  }
}

// ── Admin ──
@Controller('admin')
@Apps('ADMIN')
export class AdminSupportController {
  constructor(
    private readonly tickets: TicketsService,
    private readonly disputes: DisputesService,
  ) {}

  @Get('tickets') @RequirePermissions('support:manage')
  list(@CurrentUser() u: AuthUser, @Query() q: AdminTicketQuery) {
    return this.tickets.listForAdmin(q, u);
  }

  @Get('support/agents') @RequirePermissions('support:manage')
  agents() {
    return this.tickets.agents();
  }

  @Get('tickets/:id') @RequirePermissions('support:manage')
  detail(@Param('id', uuid) id: string) {
    return this.tickets.detail(id, { admin: true });
  }

  @Post('tickets/:id/messages') @RequirePermissions('support:manage')
  reply(@CurrentUser() u: AuthUser, @Param('id', uuid) id: string, @Body() dto: AdminReplyDto) {
    return this.tickets.replyAsAdmin(u, id, dto);
  }

  @Patch('tickets/:id') @RequirePermissions('support:manage')
  update(@CurrentUser() u: AuthUser, @Param('id', uuid) id: string, @Body() dto: AdminTicketUpdateDto) {
    return this.tickets.update(u, id, dto);
  }

  @Get('disputes') @RequirePermissions('dispute:resolve')
  disputesList(@Query() q: AdminDisputeQuery) {
    return this.disputes.listForAdmin(q);
  }

  @Get('disputes/:id') @RequirePermissions('dispute:resolve')
  disputeDetail(@Param('id', uuid) id: string) {
    return this.disputes.detailForAdmin(id);
  }

  @Post('disputes/:id/review') @RequirePermissions('dispute:resolve') @HttpCode(200)
  review(@CurrentUser() u: AuthUser, @Param('id', uuid) id: string) {
    return this.disputes.startReview(u, id);
  }

  @Post('disputes/:id/resolve') @RequirePermissions('dispute:resolve') @Idempotent() @HttpCode(200)
  resolve(@CurrentUser() u: AuthUser, @Param('id', uuid) id: string, @Body() dto: ResolveDisputeDto) {
    return this.disputes.resolve(u, id, dto);
  }
}

@Module({
  imports: [AuthModule, BookingsModule, PaymentsCoreModule, MediaModule, VendorsModule],
  controllers: [CustomerSupportController, VendorSupportController, AdminSupportController],
  providers: [TicketsService, DisputesService, IdempotencyInterceptor],
})
export class SupportModule {}
