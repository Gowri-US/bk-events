import { Type } from 'class-transformer';
import {
  ArrayMaxSize, IsBoolean, IsIn, IsLatitude, IsLongitude, IsOptional, IsString, IsUrl, IsUUID, Length, Matches,
  MaxLength, ValidateIf, ValidateNested,
} from 'class-validator';
import { NOTIF_TOPICS, PREF_CHANNELS, type NotifTopic } from '../notification-preferences.service.js';
import type { NotifChannel } from '../../../generated/prisma/enums.js';

const E164 = /^\+[1-9]\d{7,14}$/;
const E164_MSG = { message: 'phone must be in E.164 format, e.g. +919847012345' };
export const LOCALES = ['en', 'ml'] as const;

export class UpdateProfileDto {
  @IsOptional() @IsString() @Length(1, 120) full_name?: string;
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsUrl({ protocols: ['https'], require_protocol: true }) avatar_url?: string | null;
  @IsOptional() @IsIn(LOCALES) locale?: string;
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsUUID() default_city_id?: string | null;
}

export class RequestOtpDto {
  @IsIn(['CHANGE_PHONE', 'DELETE_ACCOUNT']) purpose!: 'CHANGE_PHONE' | 'DELETE_ACCOUNT';
  @IsOptional() @Matches(E164, E164_MSG) phone?: string;
}

export class ChangePhoneDto {
  @Matches(E164, E164_MSG) phone!: string;
  @Matches(/^\d{6}$/, { message: 'code must be 6 digits' }) code!: string;
}

export class DeleteAccountDto {
  @IsOptional() @Matches(/^\d{6}$/, { message: 'code must be 6 digits' }) code?: string;
  @IsOptional() @IsString() confirm?: string;
  @IsOptional() @IsString() @MaxLength(500) reason?: string;
}

export class AddressDto {
  @IsOptional() @IsString() @MaxLength(30) label?: string;
  @IsString() @Length(1, 200) line1!: string;
  @IsOptional() @IsString() @MaxLength(200) line2?: string;
  @IsOptional() @IsUUID() locality_id?: string;
  @IsUUID() city_id!: string;
  @IsOptional() @Matches(/^[A-Za-z0-9 -]{3,12}$/) postal_code?: string;
  @ValidateIf((o: AddressDto) => o.lng !== undefined) @IsLatitude() lat?: number;
  @ValidateIf((o: AddressDto) => o.lat !== undefined) @IsLongitude() lng?: number;
  @IsOptional() @IsBoolean() is_default?: boolean;
}

export class UpdateAddressDto {
  @IsOptional() @IsString() @MaxLength(30) label?: string;
  @IsOptional() @IsString() @Length(1, 200) line1?: string;
  @IsOptional() @IsString() @MaxLength(200) line2?: string;
  @IsOptional() @IsUUID() locality_id?: string;
  @IsOptional() @IsUUID() city_id?: string;
  @IsOptional() @Matches(/^[A-Za-z0-9 -]{3,12}$/) postal_code?: string;
  @ValidateIf((o: UpdateAddressDto) => o.lng !== undefined) @IsLatitude() lat?: number;
  @ValidateIf((o: UpdateAddressDto) => o.lat !== undefined) @IsLongitude() lng?: number;
  @IsOptional() @IsBoolean() is_default?: boolean;
}

export class DeviceTokenDto {
  @IsString() @Length(20, 4096) fcm_token!: string;
  @IsOptional() @IsIn(['android', 'ios', 'web']) platform?: string;
}

export class PreferenceItemDto {
  @IsIn(PREF_CHANNELS) channel!: NotifChannel;
  @IsIn(NOTIF_TOPICS) topic!: NotifTopic;
  @IsBoolean() enabled!: boolean;
}

export class PreferencesDto {
  @ValidateNested({ each: true }) @Type(() => PreferenceItemDto) @ArrayMaxSize(50) items!: PreferenceItemDto[];
}
