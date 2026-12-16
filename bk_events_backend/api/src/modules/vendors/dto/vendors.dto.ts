import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize, ArrayMinSize, IsArray, IsBoolean, IsDateString, IsEmail, IsIn, IsInt, IsLatitude, IsLongitude, IsObject, IsOptional,
  IsString, IsUrl, IsUUID, Length, Matches, Max, MaxLength, Min, Validate, ValidateIf, ValidateNested,
  ValidatorConstraint, type ValidationArguments, type ValidatorConstraintInterface,
} from 'class-validator';
import { IsI18n } from '../../../common/validation/is-i18n.js';
import type { DocStatus, DocType, VendorLegalType, VendorStaffRole, VendorStatus } from '../../../generated/prisma/enums.js';
import { FSSAI_RE, GSTIN_RE, IFSC_RE, PAN_RE } from '../kyc.js';

const LEGAL_TYPES = ['INDIVIDUAL', 'PROPRIETORSHIP', 'PARTNERSHIP', 'LLP', 'COMPANY', 'TRUST'] as const;
const DOC_TYPES = ['ID_PROOF', 'PAN', 'GST_CERT', 'FSSAI', 'TRADE_LICENSE', 'BANK_PROOF', 'OTHER'] as const;
const STAFF_ROLES = ['MANAGER', 'COORDINATOR', 'CREW', 'ACCOUNTANT'] as const;
const E164 = /^\+[1-9]\d{7,14}$/;
const upper = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.toUpperCase().trim() : value);
const nullable = (_: unknown, v: unknown) => v !== null;
const https = { protocols: ['https'], require_protocol: true };


export class RegisterVendorDto {
  @IsString() @Length(2, 150) business_name!: string;
  @IsIn(LEGAL_TYPES) legal_type!: VendorLegalType;
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(10) @IsUUID('all', { each: true }) category_ids!: string[];
  @IsOptional() @IsI18n(2000) description?: Record<string, string>;
  @IsOptional() @Matches(E164) phone?: string;
  @IsOptional() @IsEmail() email?: string;
}

export class ServiceAreaDto {
  @IsOptional() @IsUUID() city_id?: string;
  @IsOptional() @IsInt() @Min(1) @Max(500) radius_km?: number;
}

export class UpdateVendorProfileDto {
  @IsOptional() @IsString() @Length(2, 150) business_name?: string;
  @IsOptional() @IsIn(LEGAL_TYPES) legal_type?: VendorLegalType;
  @IsOptional() @IsArray() @ArrayMinSize(1) @ArrayMaxSize(10) @IsUUID('all', { each: true }) category_ids?: string[];
  @IsOptional() @Transform(upper) @ValidateIf(nullable) @Matches(GSTIN_RE, { message: 'invalid GSTIN format' }) gstin?: string | null;
  @IsOptional() @Transform(upper) @Matches(PAN_RE, { message: 'invalid PAN format' }) pan?: string;
  @IsOptional() @ValidateIf(nullable) @Matches(FSSAI_RE, { message: 'FSSAI licence is 14 digits' }) fssai_no?: string | null;
  @IsOptional() @ValidateIf(nullable) @IsI18n(2000) description?: Record<string, string> | null;
  @IsOptional() @ValidateIf(nullable) @IsUrl(https) logo_url?: string | null;
  /** Uploaded via `/media` with purpose AVATAR; server sets logo_url to its public URL. */
  @IsOptional() @ValidateIf(nullable) @IsUUID() logo_media_id?: string | null;
  @IsOptional() @ValidateIf(nullable) @IsUrl(https) cover_url?: string | null;
  @IsOptional() @ValidateIf(nullable) @Matches(E164) phone?: string | null;
  @IsOptional() @ValidateIf(nullable) @IsEmail() email?: string | null;
  @IsOptional() @ValidateIf(nullable) @IsUrl(https) website?: string | null;
  /** { line1, line2?, locality?, postal_code, ... } */
  @IsOptional() @IsObject() address?: Record<string, unknown>;
  @IsOptional() @IsUUID() city_id?: string;
  @ValidateIf((o: UpdateVendorProfileDto) => o.lng !== undefined) @IsLatitude() lat?: number;
  @ValidateIf((o: UpdateVendorProfileDto) => o.lat !== undefined) @IsLongitude() lng?: number;
  @IsOptional() @IsArray() @ArrayMaxSize(20) @ValidateNested({ each: true }) @Type(() => ServiceAreaDto) service_areas?: ServiceAreaDto[];
}

export class AddDocumentDto {
  @IsIn(DOC_TYPES) doc_type!: DocType;
  @IsUUID() media_id!: string;
  @IsOptional() @IsDateString() expires_on?: string;
}

export class AddBankAccountDto {
  @IsString() @Length(2, 120) holder_name!: string;
  @Matches(/^\d{9,18}$/, { message: 'account number must be 9–18 digits' }) account_no!: string;
  @Matches(/^\d{9,18}$/) account_no_confirm!: string;
  @Transform(upper) @Matches(IFSC_RE, { message: 'invalid IFSC' }) ifsc!: string;
  @IsOptional() @IsString() @MaxLength(80) bank_name?: string;
  @Matches(/^\d{6}$/, { message: 'code must be 6 digits' }) code!: string;
}

export class InviteStaffDto {
  @Matches(E164) phone!: string;
  @IsIn(STAFF_ROLES) role!: Exclude<VendorStaffRole, 'OWNER'>;
}

export class UpdateStaffDto {
  @IsOptional() @IsIn(STAFF_ROLES) role?: Exclude<VendorStaffRole, 'OWNER'>;
  @IsOptional() @IsIn(['ACTIVE', 'DISABLED']) status?: 'ACTIVE' | 'DISABLED';
}

// ── Admin ──
const VENDOR_STATUSES = ['DRAFT', 'PENDING', 'UNDER_REVIEW', 'APPROVED', 'ACTIVE', 'REJECTED', 'RESUBMITTED', 'SUSPENDED', 'DEACTIVATED'] as const;

export class AdminVendorListQuery {
  /** accepted = APPROVED + ACTIVE (vendor pickers); main = everything except unfinished drafts/blocked/rejected/deleted; blocked = SUSPENDED; rejected = REJECTED. */
  @IsOptional() @IsIn(['main', 'accepted', 'blocked', 'rejected']) tab?: 'main' | 'accepted' | 'blocked' | 'rejected';
  @IsOptional() @IsIn(VENDOR_STATUSES) status?: VendorStatus;
  @IsOptional() @IsUUID() city_id?: string;
  @IsOptional() @IsUUID() category_id?: string;
  @IsOptional() @IsString() @MaxLength(100) q?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) page = 1;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) page_size = 20;
}

export class FieldIssueDto {
  @IsString() @MaxLength(80) field!: string;
  @IsString() @MaxLength(300) issue!: string;
}

export class DocumentReviewDto {
  @IsUUID() document_id!: string;
  @IsIn(['APPROVED', 'REJECTED']) status!: Exclude<DocStatus, 'PENDING'>;
  @IsOptional() @IsString() @MaxLength(500) note?: string;
}

export class VerificationDto {
  @IsIn(['START_REVIEW', 'APPROVE', 'REJECT', 'SUSPEND', 'REACTIVATE']) action!: 'START_REVIEW' | 'APPROVE' | 'REJECT' | 'SUSPEND' | 'REACTIVATE';
  @IsOptional() @IsString() @MaxLength(1000) note?: string;
  @IsOptional() @IsArray() @ArrayMaxSize(50) @ValidateNested({ each: true }) @Type(() => FieldIssueDto) field_issues?: FieldIssueDto[];
  @IsOptional() @IsArray() @ArrayMaxSize(50) @ValidateNested({ each: true }) @Type(() => DocumentReviewDto) document_reviews?: DocumentReviewDto[];
  @IsOptional() @IsArray() @IsUUID('all', { each: true }) approved_category_ids?: string[];
  /** APPROVE without the required KYC documents / bank account (note required, audited). */
  @IsOptional() @IsBoolean() override_kyc?: boolean;
}

export class CommissionOverrideDto {
  @ValidateIf(nullable) @IsInt() @Min(0) @Max(3000) rate_bps!: number | null;
}

/** Admin "Add vendor": creates the owner account + business. Admin-created vendors start APPROVED. */
export class AdminCreateVendorDto {
  @IsString() @Length(2, 150) name!: string;
  @IsEmail() @MaxLength(254) email!: string;
  @IsString() @Length(10, 128) password!: string;
  @Matches(/^\+91[6-9]\d{9}$/, { message: 'phone must be +91 followed by exactly 10 digits' }) phone!: string;
  @IsOptional() @IsIn(LEGAL_TYPES) legal_type?: VendorLegalType;
  @IsOptional() @IsUUID() city_id?: string;
  @IsOptional() @IsArray() @ArrayMaxSize(20) @IsUUID('all', { each: true }) category_ids?: string[];
}

export class AdminUpdateVendorDto {
  @IsOptional() @IsString() @Length(2, 150) business_name?: string;
  @IsOptional() @IsIn(LEGAL_TYPES) legal_type?: VendorLegalType;
  @IsOptional() @ValidateIf(nullable) @Matches(E164, { message: 'phone must be in E.164 format' }) phone?: string | null;
  @IsOptional() @ValidateIf(nullable) @IsEmail() email?: string | null;
  @IsOptional() @ValidateIf(nullable) @IsString() @MaxLength(2000) description?: string | null;
  @IsOptional() @ValidateIf(nullable) @IsUUID() city_id?: string | null;
  /** Profile image uploaded by the admin via `/media` (purpose AVATAR); null removes it. */
  @IsOptional() @ValidateIf(nullable) @IsUUID() logo_media_id?: string | null;
}

export class AdminDeleteVendorDto {
  @IsString() @Length(3, 500) reason!: string;
}

// ── Vendor self sign-up onboarding (one form → vendor submitted for verification) ──
const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;

@ValidatorConstraint({ name: 'closeAfterOpen' })
class CloseAfterOpen implements ValidatorConstraintInterface {
  validate(close: string, args: ValidationArguments) {
    const open = (args.object as { open?: string }).open;
    return typeof open !== 'string' || typeof close !== 'string' || close > open;
  }
  defaultMessage() {
    return 'closing time must be after opening time';
  }
}

export class WorkingDayDto {
  @Matches(HHMM, { message: 'time must be HH:MM' }) open!: string;
  @Matches(HHMM, { message: 'time must be HH:MM' }) @Validate(CloseAfterOpen) close!: string;
}

/** null (or missing) = closed that day. */
export class WorkingHoursDto {
  @IsOptional() @ValidateIf(nullable) @ValidateNested() @Type(() => WorkingDayDto) mon?: WorkingDayDto | null;
  @IsOptional() @ValidateIf(nullable) @ValidateNested() @Type(() => WorkingDayDto) tue?: WorkingDayDto | null;
  @IsOptional() @ValidateIf(nullable) @ValidateNested() @Type(() => WorkingDayDto) wed?: WorkingDayDto | null;
  @IsOptional() @ValidateIf(nullable) @ValidateNested() @Type(() => WorkingDayDto) thu?: WorkingDayDto | null;
  @IsOptional() @ValidateIf(nullable) @ValidateNested() @Type(() => WorkingDayDto) fri?: WorkingDayDto | null;
  @IsOptional() @ValidateIf(nullable) @ValidateNested() @Type(() => WorkingDayDto) sat?: WorkingDayDto | null;
  @IsOptional() @ValidateIf(nullable) @ValidateNested() @Type(() => WorkingDayDto) sun?: WorkingDayDto | null;
}

export class OnboardingAddressDto {
  @IsString() @Length(5, 300) line1!: string;
  @IsOptional() @IsString() @MaxLength(200) line2?: string;
  @Matches(/^\d{6}$/, { message: 'PIN code is 6 digits' }) postal_code!: string;
}

export class OnboardingBankDto {
  @IsString() @Length(2, 120) holder_name!: string;
  @Matches(/^\d{9,18}$/, { message: 'account number must be 9–18 digits' }) account_no!: string;
  @Matches(/^\d{9,18}$/) account_no_confirm!: string;
  @Transform(upper) @Matches(IFSC_RE, { message: 'invalid IFSC' }) ifsc!: string;
  @IsOptional() @IsString() @MaxLength(80) bank_name?: string;
}

export class OnboardingDocumentDto {
  @IsIn(DOC_TYPES) doc_type!: DocType;
  @IsUUID() media_id!: string;
}

export class VendorOnboardingDto {
  @IsString() @Length(2, 150) business_name!: string;
  @IsIn(LEGAL_TYPES) legal_type!: VendorLegalType;
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(10) @IsUUID('all', { each: true }) category_ids!: string[];
  @IsOptional() @IsI18n(2000) description?: Record<string, string>;
  @IsUUID() city_id!: string;
  @ValidateNested() @Type(() => OnboardingAddressDto) address!: OnboardingAddressDto;
  @ValidateNested() @Type(() => WorkingHoursDto) working_hours!: WorkingHoursDto;
  @ValidateNested() @Type(() => OnboardingBankDto) bank!: OnboardingBankDto;
  @Transform(upper) @Matches(PAN_RE, { message: 'invalid PAN format' }) pan!: string;
  @IsOptional() @Transform(upper) @Matches(GSTIN_RE, { message: 'invalid GSTIN format' }) gstin?: string;
  @IsOptional() @Matches(FSSAI_RE, { message: 'FSSAI licence is 14 digits' }) fssai_no?: string;
  /** Last 4 digits only — never the full Aadhaar number. */
  @Matches(/^\d{4}$/, { message: 'enter only the last 4 digits of Aadhaar' }) aadhaar_last4!: string;
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(10) @ValidateNested({ each: true }) @Type(() => OnboardingDocumentDto) documents!: OnboardingDocumentDto[];
}
