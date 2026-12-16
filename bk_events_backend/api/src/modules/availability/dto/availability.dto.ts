import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize, IsArray, IsBoolean, IsDateString, IsIn, IsInt, IsLatitude, IsLongitude, IsObject, IsOptional, IsString,
  IsUUID, Length, Matches, Max, MaxLength, Min, ValidateIf, ValidateNested,
} from 'class-validator';
import { IsI18n } from '../../../common/validation/is-i18n.js';
import type { ResourceType } from '../../../generated/prisma/enums.js';

const RESOURCE_TYPES = ['HALL', 'KITCHEN', 'TEAM', 'VEHICLE', 'DRIVER', 'ROOM_TYPE', 'EVENT_SLOT_UNIT', 'OTHER'] as const;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const nullable = (_: unknown, v: unknown) => v !== null;

export class ResourceDto {
  @IsIn(RESOURCE_TYPES) resource_type!: ResourceType;
  @IsString() @Length(1, 120) name!: string;
  @IsOptional() @IsInt() @Min(0) @Max(100_000) default_qty?: number;
  @IsOptional() @ValidateIf(nullable) @IsInt() @Min(1) @Max(20_000) seating_capacity?: number | null;
  @IsOptional() @ValidateIf(nullable) @IsInt() @Min(1) @Max(20_000) dining_capacity?: number | null;
  @IsOptional() @IsInt() @Min(0) @Max(1440) buffer_before_min?: number;
  @IsOptional() @IsInt() @Min(0) @Max(1440) buffer_after_min?: number;
  @IsOptional() @ValidateIf(nullable) @Matches(/^[a-z0-9-]{1,50}$/) group_key?: string | null;
  @IsOptional() @IsObject() attributes?: Record<string, unknown>;
  @IsOptional() @IsString() @MaxLength(40) timezone?: string;
  @IsOptional() @IsBoolean() is_active?: boolean;
  @ValidateIf((o: ResourceDto) => o.lng !== undefined) @IsLatitude() lat?: number;
  @ValidateIf((o: ResourceDto) => o.lat !== undefined) @IsLongitude() lng?: number;
}

export class UpdateResourceDto {
  @IsOptional() @IsString() @Length(1, 120) name?: string;
  @IsOptional() @IsInt() @Min(0) @Max(100_000) default_qty?: number;
  @IsOptional() @ValidateIf(nullable) @IsInt() @Min(1) @Max(20_000) seating_capacity?: number | null;
  @IsOptional() @ValidateIf(nullable) @IsInt() @Min(1) @Max(20_000) dining_capacity?: number | null;
  @IsOptional() @IsInt() @Min(0) @Max(1440) buffer_before_min?: number;
  @IsOptional() @IsInt() @Min(0) @Max(1440) buffer_after_min?: number;
  @IsOptional() @ValidateIf(nullable) @Matches(/^[a-z0-9-]{1,50}$/) group_key?: string | null;
  @IsOptional() @IsObject() attributes?: Record<string, unknown>;
  @IsOptional() @IsString() @MaxLength(40) timezone?: string;
  @IsOptional() @IsBoolean() is_active?: boolean;
  @ValidateIf((o: UpdateResourceDto) => o.lng !== undefined) @IsLatitude() lat?: number;
  @ValidateIf((o: UpdateResourceDto) => o.lat !== undefined) @IsLongitude() lng?: number;
}

export class ServiceResourceLinkDto {
  @IsUUID() resource_id!: string;
  @IsOptional() @IsInt() @Min(1) @Max(100) qty_per_booking?: number;
  @IsOptional() @IsBoolean() is_pool?: boolean;
}

export class ServiceResourcesDto {
  @IsArray() @ArrayMaxSize(50) @ValidateNested({ each: true }) @Type(() => ServiceResourceLinkDto) resources!: ServiceResourceLinkDto[];
}

export class RuleDto {
  @IsInt() @Min(0) @Max(6) weekday!: number;
  @IsOptional() @ValidateIf(nullable) @IsI18n(40) slot_name?: Record<string, string> | null;
  @Matches(TIME) start_time!: string;
  @Matches(TIME) end_time!: string;
  @IsOptional() @IsBoolean() crosses_midnight?: boolean;
  @IsOptional() @ValidateIf(nullable) @IsInt() @Min(0) price_minor?: number | null;
  @IsOptional() @ValidateIf(nullable) @IsInt() @Min(0) @Max(100_000) qty?: number | null;
  @IsOptional() @ValidateIf(nullable) @Matches(DATE) valid_from?: string | null;
  @IsOptional() @ValidateIf(nullable) @Matches(DATE) valid_to?: string | null;
}

export class RulesDto {
  @IsArray() @ArrayMaxSize(70) @ValidateNested({ each: true }) @Type(() => RuleDto) rules!: RuleDto[];
}

export class OverrideSlotDto {
  @IsOptional() @IsI18n(40) name?: Record<string, string>;
  @Matches(TIME) start_time!: string;
  @Matches(TIME) end_time!: string;
  @IsOptional() @IsBoolean() crosses_midnight?: boolean;
  @IsOptional() @ValidateIf(nullable) @IsInt() @Min(0) price_minor?: number | null;
}

export class OverrideDto {
  @IsOptional() @IsBoolean() is_closed?: boolean;
  @IsOptional() @ValidateIf(nullable) @IsArray() @ArrayMaxSize(10) @ValidateNested({ each: true }) @Type(() => OverrideSlotDto) slots?: OverrideSlotDto[] | null;
  @IsOptional() @ValidateIf(nullable) @IsInt() @Min(0) @Max(100_000) qty?: number | null;
  @IsOptional() @ValidateIf(nullable) @IsString() @MaxLength(300) note?: string | null;
}

export class InventoryDto {
  @Matches(DATE) from!: string;
  @Matches(DATE) to!: string;
  @IsInt() @Min(0) @Max(100_000) total_qty!: number;
}

export class BlockDto {
  @IsUUID() resource_id!: string;
  @IsDateString() start_at!: string;
  @IsDateString() end_at!: string;
  @IsIn(['MAINTENANCE', 'PRIVATE', 'OFFLINE_BOOKING', 'STAFF_LEAVE']) reason!: 'MAINTENANCE' | 'PRIVATE' | 'OFFLINE_BOOKING' | 'STAFF_LEAVE';
  @IsOptional() @IsInt() @Min(1) qty?: number;
}

export class DateRangeQuery {
  @Matches(DATE) from!: string;
  @Matches(DATE) to!: string;
}

export class CalendarQuery extends DateRangeQuery {
  /** comma-separated resource ids */
  @IsOptional()
  @Transform(({ value }) => (typeof value === 'string' ? value.split(',').filter(Boolean) : value))
  @IsUUID('all', { each: true })
  resource_ids?: string[];
}

export class MonthQuery {
  @Matches(/^\d{4}-\d{2}$/) month!: string;
}

export class AvailabilityCheckDto {
  @IsUUID() service_id!: string;
  @IsOptional() @Matches(DATE) date?: string;
  @IsOptional() @Matches(/^([01]\d|2[0-3]):[0-5]\d-([01]\d|2[0-3]):[0-5]\d$/) slot?: string;
  @IsOptional() @IsDateString() start_at?: string;
  @IsOptional() @IsDateString() end_at?: string;
  @IsOptional() @IsInt() @Min(1) @Max(20_000) guests?: number;
  @IsOptional() @Matches(DATE) check_in?: string;
  @IsOptional() @Matches(DATE) check_out?: string;
  @IsOptional() @IsInt() @Min(1) @Max(500) qty?: number;
}
