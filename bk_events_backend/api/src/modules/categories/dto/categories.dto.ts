import { PartialType, OmitType } from '@nestjs/mapped-types';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize, ArrayMinSize, IsArray, IsBoolean, IsIn, IsInt, IsObject, IsOptional, IsString, IsUrl, IsUUID, Matches,
  Max, MaxLength, Min, ValidateIf, ValidateNested,
} from 'class-validator';
import { IsI18n } from '../../../common/validation/is-i18n.js';
import type { AttrTarget, AttrType, BookingModel, DocType, PriceModel } from '../../../generated/prisma/enums.js';

const BOOKING_MODELS = ['SLOT', 'CAPACITY', 'TEAM', 'VEHICLE', 'ROOM_INVENTORY', 'QUOTE_ONLY'] as const;
const PRICE_MODELS = ['FLAT', 'PER_PERSON', 'PER_HOUR', 'PER_DAY', 'PER_KM', 'PER_NIGHT'] as const;
const ATTR_TYPES = ['TEXT', 'NUMBER', 'BOOLEAN', 'SELECT', 'MULTISELECT', 'RANGE', 'TIME', 'DATE', 'URL'] as const;
const ATTR_TARGETS = ['SERVICE', 'PACKAGE', 'RESOURCE'] as const;
const DOC_TYPES = ['ID_PROOF', 'PAN', 'GST_CERT', 'FSSAI', 'TRADE_LICENSE', 'BANK_PROOF', 'OTHER'] as const;
const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const KEY = /^[a-z][a-z0-9_]{1,49}$/;
const https = { protocols: ['https'], require_protocol: true };
const nullable = (_: unknown, v: unknown) => v !== null;

export class CategoryDto {
  @IsOptional() @ValidateIf(nullable) @IsUUID() parent_id?: string | null;
  @Matches(SLUG, { message: 'slug must be lowercase-kebab-case' }) @MaxLength(80) slug!: string;
  @IsI18n(80) name!: Record<string, string>;
  @IsOptional() @ValidateIf(nullable) @IsI18n(1000) description?: Record<string, string> | null;
  @IsOptional() @ValidateIf(nullable) @IsUrl(https) icon_url?: string | null;
  @IsOptional() @ValidateIf(nullable) @IsUrl(https) image_url?: string | null;
  @IsIn(BOOKING_MODELS) booking_model!: BookingModel;
  @IsArray() @ArrayMinSize(1) @IsIn(PRICE_MODELS, { each: true }) allowed_price_models!: PriceModel[];
  @IsOptional() @IsInt() @Min(0) @Max(3000) default_commission_bps?: number; // ≤ 30% (docs/05 §8.3)
  @IsOptional() @ValidateIf(nullable) @Matches(/^\d{4,8}$/) sac_code?: string | null;
  @IsOptional() @IsInt() @Min(0) @Max(2800) gst_rate_bps?: number;
  @IsOptional() @IsBoolean() instant_book_allowed?: boolean;
  /** KYC documents vendors in this category must upload, e.g. ["FSSAI"] for catering. */
  @IsOptional() @IsArray() @IsIn(DOC_TYPES, { each: true }) required_doc_types?: DocType[];
  @IsOptional() @IsInt() @Min(0) @Max(10_000) sort?: number;
  @IsOptional() @IsBoolean() is_active?: boolean;
}

export class UpdateCategoryDto extends PartialType(CategoryDto) {}

export class AttrOptionDto {
  @Matches(KEY, { message: 'option value must be snake_case' }) value!: string;
  @IsI18n(80) label!: Record<string, string>;
}

export class AttributeDto {
  @Matches(KEY, { message: 'key must be snake_case, 2–50 chars' }) key!: string;
  @IsI18n(80) label!: Record<string, string>;
  @IsIn(ATTR_TYPES) data_type!: AttrType;
  @IsIn(ATTR_TARGETS) applies_to!: AttrTarget;
  @IsOptional() @ValidateIf(nullable) @IsString() @MaxLength(20) unit?: string | null;
  @IsOptional() @ValidateIf(nullable) @IsArray() @ArrayMaxSize(200) @ValidateNested({ each: true }) @Type(() => AttrOptionDto)
  options?: AttrOptionDto[] | null;
  @IsOptional() @IsBoolean() is_required?: boolean;
  @IsOptional() @IsBoolean() is_filterable?: boolean;
  @IsOptional() @IsBoolean() show_on_card?: boolean;
  @IsOptional() @ValidateIf(nullable) @IsObject() validation?: Record<string, unknown> | null;
  @IsOptional() @ValidateIf(nullable) @IsString() @MaxLength(40) group_name?: string | null;
  @IsOptional() @IsInt() @Min(0) @Max(10_000) sort?: number;
}

export class UpdateAttributeDto extends PartialType(OmitType(AttributeDto, ['key', 'data_type', 'applies_to'] as const)) {}

export class DeprecateDto {
  @IsOptional() @IsBoolean() deprecated?: boolean;
}

export class CapacityRangeDto {
  @IsI18n(40) label!: Record<string, string>;
  @IsInt() @Min(1) @Max(100_000) min_guests!: number;
  @IsOptional() @ValidateIf(nullable) @IsInt() @Min(2) @Max(100_000) max_guests?: number | null;
  @IsOptional() @IsInt() @Min(0) sort?: number;
}

export class UpdateCapacityRangeDto extends PartialType(CapacityRangeDto) {}

export class EventTypeDto {
  @Matches(KEY) key!: string;
  @IsI18n(60) name!: Record<string, string>;
  @IsOptional() @ValidateIf(nullable) @IsUrl(https) icon_url?: string | null;
  /** category slug → percent of budget, e.g. {"auditorium": 25, "catering": 35} */
  @IsOptional() @ValidateIf(nullable) @IsObject() budget_template?: Record<string, number> | null;
  @IsOptional() @ValidateIf(nullable) @IsArray() checklist_template?: unknown[] | null;
  @IsOptional() @IsInt() @Min(0) sort?: number;
  @IsOptional() @IsBoolean() is_active?: boolean;
}

export class UpdateEventTypeDto extends PartialType(OmitType(EventTypeDto, ['key'] as const)) {}

export class ValidateAttributesDto {
  @IsIn(ATTR_TARGETS) target!: AttrTarget;
  @IsObject() values!: Record<string, unknown>;
}
