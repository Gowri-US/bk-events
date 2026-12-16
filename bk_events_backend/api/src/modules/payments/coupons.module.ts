import { Body, Controller, Get, HttpCode, Module, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { PartialType } from '@nestjs/mapped-types';
import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsBoolean, IsDateString, IsIn, IsInt, IsObject, IsOptional, IsUUID, Matches, Max, Min, ValidateIf, ValidateNested } from 'class-validator';
import { Apps, CurrentUser, RequirePermissions } from '../../common/auth/decorators.js';
import { Lang, type Locale } from '../../common/i18n.js';
import { IsI18n } from '../../common/validation/is-i18n.js';
import type { DiscType } from '../../generated/prisma/enums.js';
import { AuthModule } from '../auth/auth.module.js';
import type { AuthUser } from '../auth/auth.types.js';
import { CouponsService } from './coupons.service.js';
import { PaymentsCoreModule } from './payments-core.module.js';

const uuid = new ParseUUIDPipe();

export class CouponScopeDto {
  @IsOptional() @IsArray() @ArrayMaxSize(50) @IsUUID('all', { each: true }) categories?: string[];
  @IsOptional() @IsArray() @ArrayMaxSize(50) @IsUUID('all', { each: true }) cities?: string[];
  @IsOptional() @IsArray() @ArrayMaxSize(200) @IsUUID('all', { each: true }) services?: string[];
  @IsOptional() @IsBoolean() first_booking_only?: boolean;
}

export class CouponDto {
  @Matches(/^[A-Za-z0-9]{4,20}$/, { message: 'code: 4–20 letters/digits' }) code!: string;
  @IsI18n(80) title!: Record<string, string>;
  @IsIn(['PERCENT', 'FLAT']) discount_type!: DiscType;
  /** PERCENT: 1–100. FLAT: paise. */
  @IsInt() @Min(1) @Max(10_000_000) value!: number;
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsInt() @Min(100) max_discount_minor?: number | null;
  @IsOptional() @IsInt() @Min(0) min_order_minor?: number;
  @IsOptional() @IsObject() @ValidateNested() @Type(() => CouponScopeDto) scope?: CouponScopeDto;
  @IsDateString() starts_at!: string;
  @IsDateString() ends_at!: string;
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsInt() @Min(1) usage_limit?: number | null;
  @IsOptional() @IsInt() @Min(1) @Max(100) per_user_limit?: number;
}

export class UpdateCouponDto extends PartialType(CouponDto) {}

export class AvailableQuery {
  @IsUUID() service_id!: string;
}

/** docs/11 §16.8 — customer side. Validation of a specific code happens through POST /quotes { coupon_code }. */
@Controller('coupons')
@Apps('CUSTOMER')
@RequirePermissions('booking:request')
export class CustomerCouponsController {
  constructor(private readonly coupons: CouponsService) {}

  @Get('available')
  async available(@CurrentUser() u: AuthUser, @Query() q: AvailableQuery, @Lang() lang: Locale) {
    return { data: await this.coupons.available(u.userId, q.service_id, lang) };
  }
}

/** docs/05 C8. Content creates (inactive); finance approves the platform budget by activating. */
@Controller('admin/coupons')
@Apps('ADMIN')
export class AdminCouponsController {
  constructor(private readonly coupons: CouponsService) {}

  @Get() @RequirePermissions('content:write')
  async list(@Lang() lang: Locale) {
    return { data: await this.coupons.list(lang) };
  }

  @Post() @RequirePermissions('content:write')
  create(@CurrentUser() u: AuthUser, @Body() dto: CouponDto) {
    return this.coupons.create(u, dto);
  }

  @Patch(':id') @RequirePermissions('content:write')
  update(@CurrentUser() u: AuthUser, @Param('id', uuid) id: string, @Body() dto: UpdateCouponDto) {
    return this.coupons.update(u, id, dto);
  }

  @Post(':id/activate') @RequirePermissions('coupon:fund_approve') @HttpCode(200)
  activate(@CurrentUser() u: AuthUser, @Param('id', uuid) id: string) {
    return this.coupons.setActive(u, id, true);
  }

  /** Anyone who can edit coupons can stop one (e.g. abuse). */
  @Post(':id/deactivate') @RequirePermissions('content:write') @HttpCode(200)
  deactivate(@CurrentUser() u: AuthUser, @Param('id', uuid) id: string) {
    return this.coupons.setActive(u, id, false);
  }
}

@Module({ imports: [AuthModule, PaymentsCoreModule], controllers: [CustomerCouponsController, AdminCouponsController] })
export class CouponsModule {}
