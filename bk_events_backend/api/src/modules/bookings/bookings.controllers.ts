import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query, UseGuards } from '@nestjs/common';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize, IsArray, IsDateString, IsIn, IsInt, IsObject, IsOptional, IsString, IsUUID, Length, Matches, Max, MaxLength, Min, ValidateNested,
} from 'class-validator';
import { Apps, CurrentUser, RequirePermissions } from '../../common/auth/decorators.js';
import { Idempotent } from '../../common/idempotency/idempotency.interceptor.js';
import { Lang, type Locale } from '../../common/i18n.js';
import type { BookingStatus } from '../../generated/prisma/enums.js';
import type { AuthUser } from '../auth/auth.types.js';
import { CurrentVendor, VendorPerm, type VendorContext } from '../vendors/vendor-access.js';
import { VendorContextGuard } from '../vendors/vendor-context.guard.js';
import { actorTypeOf } from '../../infra/audit/audit.service.js';
import { BookingEngineService } from './booking-engine.service.js';
import { BookingQueriesService } from './booking-queries.service.js';
import { QuotesService } from './quotes.service.js';

const uuid = new ParseUUIDPipe();
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const STATUSES = ['DRAFT', 'PENDING_VENDOR_APPROVAL', 'REJECTED', 'EXPIRED', 'AWAITING_PAYMENT', 'CONFIRMED', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED', 'DISPUTED'] as const;

// ── DTOs ──
export class AddonQtyDto {
  @IsUUID() id!: string;
  @IsInt() @Min(1) @Max(1000) qty!: number;
}

export class QuoteDto {
  @IsUUID() service_id!: string;
  @IsOptional() @IsUUID() package_id?: string;
  @IsOptional() @IsArray() @ArrayMaxSize(30) @ValidateNested({ each: true }) @Type(() => AddonQtyDto) addons?: AddonQtyDto[];
  @IsOptional() @Matches(DATE) date?: string;
  @IsOptional() @Matches(/^([01]\d|2[0-3]):[0-5]\d-([01]\d|2[0-3]):[0-5]\d$/) slot?: string;
  @IsOptional() @IsDateString() start_at?: string;
  @IsOptional() @IsDateString() end_at?: string;
  @IsOptional() @IsInt() @Min(1) @Max(20_000) guests?: number;
  @IsOptional() @Matches(DATE) check_in?: string;
  @IsOptional() @Matches(DATE) check_out?: string;
  @IsOptional() @IsInt() @Min(1) @Max(500) qty?: number;
  @IsOptional() @IsInt() @Min(1) @Max(5000) est_km?: number;
  @IsOptional() @Matches(/^[A-Za-z0-9]{4,20}$/) coupon_code?: string;
}

export class CreateBookingDto {
  @IsUUID() quote_id!: string;
  @IsOptional() @IsUUID() event_id?: string;
  @IsOptional() @IsString() @MaxLength(2000) customer_notes?: string;
  @IsOptional() @IsObject() service_address?: Record<string, unknown>;
}

export class CustomerListQuery {
  @IsOptional() @IsIn(['requests', 'upcoming', 'past', 'cancelled']) status_group?: 'requests' | 'upcoming' | 'past' | 'cancelled';
  @IsOptional() @IsUUID() event_id?: string;
  @IsOptional() @IsUUID() cursor?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(50) limit = 20;
}

export class VendorListQuery {
  @IsOptional() @IsIn(STATUSES) status?: BookingStatus;
  @IsOptional() @Matches(DATE) from?: string;
  @IsOptional() @Matches(DATE) to?: string;
  @IsOptional() @IsUUID() service_id?: string;
  @IsOptional() @IsString() @MaxLength(20) q?: string;
  @IsOptional() @IsUUID() cursor?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(50) limit = 20;
}

export class AdminListQuery {
  @IsOptional() @IsIn(STATUSES) status?: BookingStatus;
  @IsOptional() @IsString() @MaxLength(20) code?: string;
  @IsOptional() @IsUUID() vendor_id?: string;
  @IsOptional() @IsUUID() customer_id?: string;
  @IsOptional() @IsUUID() category_id?: string;
  @IsOptional() @Matches(DATE) from?: string;
  @IsOptional() @Matches(DATE) to?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) page = 1;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) page_size = 20;
}

export class ReasonDto {
  @IsOptional() @IsString() @MaxLength(500) reason?: string;
}

export class RequiredReasonDto {
  @IsString() @MaxLength(500) reason!: string;
}

/** Vendor's own offline / walk-in booking: the same quote request plus the customer's name and mobile. */
export class VendorOfflineQuoteDto extends QuoteDto {}

export class VendorOfflineBookingDto extends QuoteDto {
  @IsString() @Length(2, 120) customer_name!: string;
  /** 10-digit Indian mobile; the booking is attached to the customer account with this number (created if new). */
  @Matches(/^[6-9]\d{9}$/, { message: 'customer_phone must be exactly 10 digits' }) customer_phone!: string;
  @IsOptional() @IsString() @MaxLength(2000) customer_notes?: string;
  @IsOptional() @IsObject() service_address?: Record<string, unknown>;
}

export class AdminQuoteDto extends QuoteDto {
  @IsUUID() customer_id!: string;
}

export class AdminCreateBookingDto extends CreateBookingDto {
  @IsUUID() customer_id!: string;
}

export class AdminCancelDto extends RequiredReasonDto {
  /** Override the refund (paise). Default: full refund of what was paid. */
  @IsOptional() @IsInt() @Min(0) refund_minor?: number;
}

export class AcceptDto {
  @IsOptional() @IsString() @MaxLength(500) note?: string;
}

export class RejectDto {
  @IsIn(['NOT_AVAILABLE', 'PRICE_CHANGED', 'OUTSIDE_SERVICE_AREA', 'REQUIREMENTS_NOT_MET', 'OTHER']) reason_code!: string;
  @IsOptional() @IsString() @MaxLength(500) note?: string;
}

// ── Customer ──
/** docs/11 §16.4 + §16.6 */
@Controller()
@Apps('CUSTOMER')
@RequirePermissions('booking:request')
export class CustomerBookingsController {
  constructor(
    private readonly quotes: QuotesService,
    private readonly engine: BookingEngineService,
    private readonly queries: BookingQueriesService,
  ) {}

  @Post('quotes')
  quote(@CurrentUser() u: AuthUser, @Body() dto: QuoteDto) {
    return this.quotes.create(u.userId, dto);
  }

  @Post('bookings') @Idempotent()
  create(@CurrentUser() u: AuthUser, @Body() dto: CreateBookingDto) {
    return this.engine.create(u, dto);
  }

  @Get('bookings')
  list(@CurrentUser() u: AuthUser, @Query() q: CustomerListQuery, @Lang() lang: Locale) {
    return this.queries.listForCustomer(u.userId, q, lang);
  }

  @Get('bookings/:id')
  detail(@CurrentUser() u: AuthUser, @Param('id', uuid) id: string, @Lang() lang: Locale) {
    return this.queries.detail(id, { customerId: u.userId }, 'customer', lang);
  }

  @Get('bookings/:id/cancellation-preview')
  preview(@CurrentUser() u: AuthUser, @Param('id', uuid) id: string) {
    return this.engine.cancellationPreview(id, { customerId: u.userId }, 'CUSTOMER');
  }

  @Post('bookings/:id/cancel') @Idempotent() @HttpCode(200)
  cancel(@CurrentUser() u: AuthUser, @Param('id', uuid) id: string, @Body() dto: ReasonDto) {
    return this.engine.cancelByCustomer(u, id, dto.reason);
  }
}

// ── Vendor ──
@Controller('vendor/bookings')
@Apps('VENDOR')
@UseGuards(VendorContextGuard)
@VendorPerm('bookings:manage')
export class VendorBookingsController {
  constructor(
    private readonly engine: BookingEngineService,
    private readonly queries: BookingQueriesService,
    private readonly quotes: QuotesService,
  ) {}

  /** Price preview for an offline booking (no platform fee). Also checks the date/slot is still free. */
  @Post('quote') @HttpCode(200)
  async offlineQuote(@CurrentUser() u: AuthUser, @CurrentVendor() v: VendorContext, @Body() dto: VendorOfflineQuoteDto) {
    const { coupon_code: _ignored, ...req } = dto;
    const q = await this.quotes.create(u.userId, req, { vendorId: v.vendorId, offline: true });
    return q;
  }

  /**
   * Vendor adds their own (offline / walk-in) booking. Same quote + availability plan + DB reservation as an app
   * booking, inside one transaction; a taken slot fails with 409 SLOT_UNAVAILABLE. Confirmed at once, payment offline.
   */
  @Post() @Idempotent()
  async createOffline(@CurrentUser() u: AuthUser, @CurrentVendor() v: VendorContext, @Body() dto: VendorOfflineBookingDto) {
    const { customer_name, customer_phone, customer_notes, service_address, coupon_code: _ignored, ...req } = dto;
    const customer = await this.queries.customerForVendorBooking(customer_name, `+91${customer_phone}`);
    const quote = await this.quotes.create(customer.userId, req, { vendorId: v.vendorId, offline: true });
    return this.engine.create(customer, { quote_id: quote.quote_id, customer_notes, service_address }, { by: { type: 'VENDOR', id: u.userId }, source: 'VENDOR', vendorId: v.vendorId });
  }

  @Get() @VendorPerm('bookings:read_assigned')
  list(@CurrentVendor() v: VendorContext, @Query() q: VendorListQuery, @Lang() lang: Locale) {
    return this.queries.listForVendor(v.vendorId, q, lang);
  }

  @Get(':id') @VendorPerm('bookings:read_assigned')
  detail(@CurrentVendor() v: VendorContext, @Param('id', uuid) id: string, @Lang() lang: Locale) {
    return this.queries.detail(id, { vendorId: v.vendorId }, 'vendor', lang);
  }

  @Post(':id/accept') @Idempotent() @HttpCode(200)
  accept(@CurrentUser() u: AuthUser, @CurrentVendor() v: VendorContext, @Param('id', uuid) id: string, @Body() dto: AcceptDto) {
    return this.engine.accept(u, v, id, dto.note);
  }

  @Post(':id/reject') @Idempotent() @HttpCode(200)
  reject(@CurrentUser() u: AuthUser, @CurrentVendor() v: VendorContext, @Param('id', uuid) id: string, @Body() dto: RejectDto) {
    return this.engine.reject(u, v, id, dto.reason_code, dto.note);
  }

  @Post(':id/start') @HttpCode(200)
  start(@CurrentUser() u: AuthUser, @CurrentVendor() v: VendorContext, @Param('id', uuid) id: string) {
    return this.engine.start(u, v, id);
  }

  @Post(':id/complete') @HttpCode(200)
  complete(@CurrentUser() u: AuthUser, @CurrentVendor() v: VendorContext, @Param('id', uuid) id: string) {
    return this.engine.complete(u, v, id);
  }

  @Get(':id/cancellation-preview')
  preview(@CurrentVendor() v: VendorContext, @Param('id', uuid) id: string) {
    return this.engine.cancellationPreview(id, { vendorId: v.vendorId }, 'VENDOR');
  }

  @Post(':id/cancel') @Idempotent() @HttpCode(200)
  cancel(@CurrentUser() u: AuthUser, @CurrentVendor() v: VendorContext, @Param('id', uuid) id: string, @Body() dto: RequiredReasonDto) {
    return this.engine.cancelByVendor(u, v, id, dto.reason);
  }
}

// ── Admin ──
@Controller('admin/bookings')
@Apps('ADMIN')
export class AdminBookingsController {
  constructor(
    private readonly engine: BookingEngineService,
    private readonly queries: BookingQueriesService,
    private readonly quotes: QuotesService,
  ) {}

  @Get() @RequirePermissions('booking:read')
  list(@Query() q: AdminListQuery) {
    return this.queries.listForAdmin(q);
  }

  /** Price + availability for a booking the admin is making for a customer (same quote engine as the app). */
  @Post('quote') @RequirePermissions('booking:create') @HttpCode(200)
  async quote(@Body() dto: AdminQuoteDto) {
    const { customer_id, ...req } = dto;
    const customer = await this.queries.customerForAdminBooking(customer_id);
    return this.quotes.create(customer.userId, req);
  }

  /** Books the quote for the customer. Same holds and rules as an app booking; source=ADMIN, history shows the admin. */
  @Post() @RequirePermissions('booking:create') @Idempotent()
  async create(@CurrentUser() u: AuthUser, @Body() dto: AdminCreateBookingDto) {
    const { customer_id, ...input } = dto;
    const customer = await this.queries.customerForAdminBooking(customer_id);
    return this.engine.create(customer, input, { by: { type: actorTypeOf(u), id: u.userId }, source: 'ADMIN' });
  }

  @Get(':id') @RequirePermissions('booking:read')
  detail(@Param('id', uuid) id: string) {
    return this.queries.detail(id, {}, 'admin', 'en');
  }

  /** Accept a pending request on the vendor's behalf → awaiting payment (payment hold starts). */
  @Post(':id/accept') @RequirePermissions('booking:write') @Idempotent() @HttpCode(200)
  accept(@CurrentUser() u: AuthUser, @Param('id', uuid) id: string, @Body() dto: AcceptDto) {
    return this.engine.acceptByAdmin(u, id, dto.note);
  }

  @Post(':id/reject') @RequirePermissions('booking:write') @Idempotent() @HttpCode(200)
  reject(@CurrentUser() u: AuthUser, @Param('id', uuid) id: string, @Body() dto: RejectDto) {
    return this.engine.rejectByAdmin(u, id, dto.reason_code, dto.note);
  }

  @Post(':id/cancel') @RequirePermissions('booking:cancel') @Idempotent() @HttpCode(200)
  cancel(@CurrentUser() u: AuthUser, @Param('id', uuid) id: string, @Body() dto: AdminCancelDto) {
    return this.engine.cancelByAdmin(u, id, dto.reason, dto.refund_minor);
  }
}
