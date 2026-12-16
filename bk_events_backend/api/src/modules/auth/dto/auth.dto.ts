import { Type } from 'class-transformer';
import { IsBoolean, IsEmail, IsIn, IsOptional, IsString, Length, Matches, MaxLength, MinLength, ValidateNested } from 'class-validator';

/** Admin sign-in (email + TOTP) is a separate flow; these endpoints serve the two mobile apps. */
export const MOBILE_APPS = ['CUSTOMER', 'VENDOR'] as const;
export type MobileApp = (typeof MOBILE_APPS)[number];

const E164 = /^\+[1-9]\d{7,14}$/;

export class DeviceDto {
  @IsOptional() @IsString() @MaxLength(100) id?: string;
  @IsOptional() @IsString() @MaxLength(120) name?: string;
  @IsOptional() @IsIn(['android', 'ios', 'web']) platform?: string;
}

abstract class AppLoginDto {
  @IsIn(MOBILE_APPS) app!: MobileApp;
  @IsOptional() @ValidateNested() @Type(() => DeviceDto) device?: DeviceDto;
}

export class SendOtpDto {
  @Matches(E164, { message: 'phone must be in E.164 format, e.g. +919847012345' }) phone!: string;
  @IsIn(MOBILE_APPS) app!: MobileApp;
}

export class VerifyOtpDto extends AppLoginDto {
  @Matches(E164, { message: 'phone must be in E.164 format, e.g. +919847012345' }) phone!: string;
  @Matches(/^\d{6}$/, { message: 'code must be 6 digits' }) code!: string;
}

export class EmailRegisterDto extends AppLoginDto {
  @IsEmail() @MaxLength(254) email!: string;
  @IsString() @MinLength(10) @MaxLength(128) password!: string;
  @IsString() @Length(1, 120) full_name!: string;
}

export class EmailLoginDto extends AppLoginDto {
  @IsEmail() email!: string;
  @IsString() @MaxLength(128) password!: string;
}

export class GoogleLoginDto extends AppLoginDto {
  @IsString() @MaxLength(4096) id_token!: string;
}

export class RefreshDto {
  @IsString() @MaxLength(200) refresh_token!: string;
}

export class LogoutDto {
  @IsOptional() @IsBoolean() all_devices?: boolean;
}

/** Vendor self sign-up (vendor app). Address is validated here and prefilled into onboarding. */
export class VendorSignupStartDto {
  @IsString() @Length(2, 120) full_name!: string;
  @Matches(E164, { message: 'phone must be in E.164 format, e.g. +919847012345' }) phone!: string;
  @IsEmail() @MaxLength(254) email!: string;
  @IsString() @Length(5, 300) address!: string;
  @IsString() @MinLength(10) @MaxLength(128) password!: string;
}

export class VendorSignupVerifyDto extends VendorSignupStartDto {
  @Matches(/^\d{6}$/, { message: 'code must be 6 digits' }) code!: string;
  @IsOptional() @ValidateNested() @Type(() => DeviceDto) device?: DeviceDto;
}
