import { OmitType, PartialType } from '@nestjs/mapped-types';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize, ArrayMinSize, IsArray, IsBoolean, IsDateString, IsIn, IsInt, IsLatitude, IsLongitude, IsNumber, IsObject,
  IsOptional, IsString, IsUrl, IsUUID, Length, Max, MaxLength, Min, ValidateIf, ValidateNested,
} from 'class-validator';
import { BUSINESS_DEFAULTS } from '../../../common/business-defaults.js';
import { IsI18n } from '../../../common/validation/is-i18n.js';
import type { MediaKind, PriceModel, ServiceStatus } from '../../../generated/prisma/enums.js';

const PRICE_MODELS = ['FLAT', 'PER_PERSON', 'PER_HOUR', 'PER_DAY', 'PER_KM', 'PER_NIGHT'] as const;
const nullable = (_: unknown, v: unknown) => v !== null;
const https = { protocols: ['https'], require_protocol: true };
/** ₹1 crore cap per line keeps paise well inside Number.MAX_SAFE_INTEGER. */
const MAX_MINOR = 10_000_000_00;

export class ServiceDto {
  @IsUUID() category_id!: string;
  @IsI18n(150) title!: Record<string, string>;
  @IsOptional() @ValidateIf(nullable) @IsI18n(5000) description?: Record<string, string> | null;
  @IsOptional() @IsObject() attributes?: Record<string, unknown>;
  @IsUUID() city_id!: string;
  @IsOptional() @ValidateIf(nullable) @IsUUID() locality_id?: string | null;
  @IsOptional() @ValidateIf(nullable) @IsObject() address?: Record<string, unknown> | null;
  @ValidateIf((o: ServiceDto) => o.lng !== undefined) @IsLatitude() lat?: number;
  @ValidateIf((o: ServiceDto) => o.lat !== undefined) @IsLongitude() lng?: number;
  @IsOptional() @ValidateIf(nullable) @IsInt() @Min(1) @Max(500) service_radius_km?: number | null;
  @IsOptional() @ValidateIf(nullable) @IsInt() @Min(1) @Max(20_000) min_guests?: number | null;
  @IsOptional() @ValidateIf(nullable) @IsInt() @Min(1) @Max(20_000) max_guests?: number | null;
  @IsOptional() @IsInt() @Min(BUSINESS_DEFAULTS.advancePctMin) @Max(BUSINESS_DEFAULTS.advancePctMax) advance_pct?: number;
  @IsOptional() @IsInt() @Min(0) @Max(90) balance_due_days?: number;
  @IsOptional() @IsInt() @Min(0) @Max(180) min_lead_days?: number;
  @IsOptional() @IsInt() @Min(7) @Max(730) max_advance_days?: number;
  @IsOptional() @IsBoolean() instant_book?: boolean;
  @IsOptional() @IsBoolean() allow_offline_balance?: boolean;
  @IsOptional() @ValidateIf(nullable) @IsUUID() cancellation_policy_id?: string | null;
}

/** Category can't change after creation: attributes and availability model depend on it. */
export class UpdateServiceDto extends PartialType(OmitType(ServiceDto, ['category_id'] as const)) {}

export class PackageItemDto {
  @IsI18n(120) name!: Record<string, string>;
  @IsOptional() @ValidateIf(nullable) @IsString() @MaxLength(30) course?: string | null;
  @IsOptional() @ValidateIf(nullable) @IsBoolean() is_veg?: boolean | null;
  @IsOptional() @ValidateIf(nullable) @IsString() @MaxLength(40) quantity?: string | null;
  @IsOptional() @ValidateIf(nullable) @IsUUID() menu_item_id?: string | null;
}

export class PackageDto {
  @IsI18n(120) name!: Record<string, string>;
  @IsOptional() @ValidateIf(nullable) @IsI18n(3000) description?: Record<string, string> | null;
  @IsIn(PRICE_MODELS) price_model!: PriceModel;
  @IsInt() @Min(0) @Max(MAX_MINOR) price_minor!: number;
  @IsOptional() @IsInt() @Min(1) min_qty?: number;
  @IsOptional() @ValidateIf(nullable) @IsInt() @Min(1) max_qty?: number | null;
  @IsOptional() @ValidateIf(nullable) @IsNumber({ maxDecimalPlaces: 2 }) @Min(0.5) @Max(240) included_hours?: number | null;
  @IsOptional() @IsObject() attributes?: Record<string, unknown>;
  @IsOptional() @IsBoolean() is_active?: boolean;
  @IsOptional() @IsInt() @Min(0) sort?: number;
  @IsOptional() @IsArray() @ArrayMaxSize(150) @ValidateNested({ each: true }) @Type(() => PackageItemDto) items?: PackageItemDto[];
}

export class UpdatePackageDto extends PartialType(PackageDto) {}

export class AddonDto {
  @IsI18n(120) name!: Record<string, string>;
  @IsIn(PRICE_MODELS) price_model!: PriceModel;
  @IsInt() @Min(0) @Max(MAX_MINOR) price_minor!: number;
  @IsOptional() @ValidateIf(nullable) @IsInt() @Min(1) max_qty?: number | null;
  @IsOptional() @IsBoolean() is_active?: boolean;
}

export class UpdateAddonDto extends PartialType(AddonDto) {}

export class MediaDto {
  @IsIn(['IMAGE', 'VIDEO', 'TOUR_360']) kind!: MediaKind;
  @ValidateIf((o: MediaDto) => o.kind !== 'TOUR_360') @IsUUID() media_id?: string;
  @ValidateIf((o: MediaDto) => o.kind === 'TOUR_360') @IsUrl(https) url?: string;
  @IsOptional() @IsI18n(200) caption?: Record<string, string>;
  @IsOptional() @IsInt() @Min(0) sort?: number;
}

export class ReorderMediaDto {
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(40) @IsUUID('all', { each: true }) media_ids!: string[];
}

export class MenuItemDto {
  @IsI18n(120) name!: Record<string, string>;
  @IsString() @Length(1, 30) course!: string;
  @IsOptional() @ValidateIf(nullable) @IsString() @MaxLength(30) cuisine?: string | null;
  @IsBoolean() is_veg!: boolean;
  @IsOptional() @ValidateIf(nullable) @IsUrl(https) image_url?: string | null;
  @IsOptional() @ValidateIf(nullable) @IsInt() @Min(0) @Max(MAX_MINOR) extra_price_minor?: number | null;
}

export class UpdateMenuItemDto extends PartialType(MenuItemDto) {}

export class TierDto {
  @IsInt() @Min(0) @Max(730) min_days!: number;
  @IsInt() @Min(0) @Max(100) refund_pct!: number;
}

export class PolicyDto {
  @IsString() @Length(2, 80) name!: string;
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(10) @ValidateNested({ each: true }) @Type(() => TierDto) tiers!: TierDto[];
  @IsOptional() @IsInt() @Min(0) @Max(100) vendor_cancel_penalty_pct?: number;
  @IsOptional() @ValidateIf(nullable) @IsI18n(2000) notes?: Record<string, string> | null;
}

export class UpdatePolicyDto extends PartialType(PolicyDto) {}

// ── Admin ──
const SERVICE_STATUSES = ['DRAFT', 'PENDING_REVIEW', 'PUBLISHED', 'REJECTED', 'INACTIVE', 'REMOVED'] as const;

export class AdminServiceListQuery {
  @IsOptional() @IsIn(SERVICE_STATUSES) status?: ServiceStatus;
  @IsOptional() @IsUUID() category_id?: string;
  @IsOptional() @IsUUID() city_id?: string;
  @IsOptional() @IsUUID() vendor_id?: string;
  @IsOptional() @IsString() @MaxLength(100) q?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) page = 1;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) page_size = 20;
}

export class ModerateDto {
  @IsIn(['APPROVE', 'REJECT', 'HIDE', 'REMOVE']) action!: 'APPROVE' | 'REJECT' | 'HIDE' | 'REMOVE';
  @IsOptional() @IsString() @MaxLength(1000) reason?: string;
}

export class FeatureDto {
  @ValidateIf(nullable) @IsDateString() until!: string | null;
}
