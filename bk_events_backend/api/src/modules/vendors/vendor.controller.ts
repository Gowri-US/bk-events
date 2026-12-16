import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, UseGuards } from '@nestjs/common';
import { Apps, CurrentUser } from '../../common/auth/decorators.js';
import { AppError } from '../../common/errors/app-error.js';
import { Idempotent } from '../../common/idempotency/idempotency.interceptor.js';
import type { AuthUser } from '../auth/auth.types.js';
import { CurrentVendor, VendorPerm, type VendorContext } from './vendor-access.js';
import { VendorContextGuard } from './vendor-context.guard.js';
import { VendorsService } from './vendors.service.js';
import { AddBankAccountDto, AddDocumentDto, InviteStaffDto, RegisterVendorDto, UpdateStaffDto, UpdateVendorProfileDto, VendorOnboardingDto } from './dto/vendors.dto.js';

const uuid = new ParseUUIDPipe();

/** Vendor-app onboarding (no vendor context yet). */
@Controller('vendor')
@Apps('VENDOR')
export class VendorOnboardingController {
  constructor(private readonly vendors: VendorsService) {}

  @Post('register')
  register(@CurrentUser() u: AuthUser, @Body() dto: RegisterVendorDto) {
    return this.vendors.register(u, dto);
  }

  /** Self sign-up: whole business + KYC form in one call → submitted for verification (PENDING). */
  @Post('onboarding') @Idempotent()
  onboarding(@CurrentUser() u: AuthUser, @Body() dto: VendorOnboardingDto) {
    return this.vendors.onboard(u, dto);
  }

  @Get('businesses')
  async businesses(@CurrentUser() u: AuthUser) {
    return { data: await this.vendors.myVendors(u) };
  }
}

/** Everything scoped to one vendor business (docs/11 §16.9). `X-Vendor-Id` selects the business if the user has several. */
@Controller('vendor')
@Apps('VENDOR')
@UseGuards(VendorContextGuard)
@VendorPerm('vendor:read')
export class VendorController {
  constructor(private readonly vendors: VendorsService) {}

  @Get('profile')
  profile(@CurrentVendor() v: VendorContext) {
    return this.vendors.getProfile(v);
  }

  @Patch('profile') @VendorPerm('profile:edit')
  updateProfile(@CurrentUser() u: AuthUser, @CurrentVendor() v: VendorContext, @Body() dto: UpdateVendorProfileDto) {
    return this.vendors.updateProfile(u, v, dto);
  }

  // ── KYC ──
  @Get('documents') @VendorPerm('documents:manage')
  async documents(@CurrentVendor() v: VendorContext) {
    return { data: await this.vendors.listDocuments(v) };
  }

  @Post('documents') @VendorPerm('documents:manage')
  addDocument(@CurrentUser() u: AuthUser, @CurrentVendor() v: VendorContext, @Body() dto: AddDocumentDto) {
    return this.vendors.addDocument(u, v, dto.doc_type, dto.media_id, dto.expires_on);
  }

  @Delete('documents/:id') @VendorPerm('documents:manage') @HttpCode(204)
  async removeDocument(@CurrentUser() u: AuthUser, @CurrentVendor() v: VendorContext, @Param('id', uuid) id: string) {
    await this.vendors.removeDocument(u, v, id);
  }

  @Get('verification')
  verification(@CurrentVendor() v: VendorContext) {
    return this.vendors.verificationStatus(v);
  }

  @Post('submit-verification') @VendorPerm('verification:submit') @HttpCode(200)
  submit(@CurrentUser() u: AuthUser, @CurrentVendor() v: VendorContext) {
    return this.vendors.submit(u, v);
  }

  // ── Bank ──
  @Get('bank-accounts') @VendorPerm('bank:manage')
  async bankAccounts(@CurrentVendor() v: VendorContext) {
    return { data: await this.vendors.listBankAccounts(v) };
  }

  @Post('bank-accounts/otp') @VendorPerm('bank:manage') @HttpCode(200)
  bankOtp(@CurrentUser() u: AuthUser) {
    return this.vendors.requestBankOtp(u);
  }

  @Post('bank-accounts') @VendorPerm('bank:manage')
  addBank(@CurrentUser() u: AuthUser, @CurrentVendor() v: VendorContext, @Body() dto: AddBankAccountDto) {
    if (dto.account_no !== dto.account_no_confirm) {
      throw AppError.rule('Account numbers do not match', [{ field: 'account_no_confirm', issue: 'mismatch' }]);
    }
    return this.vendors.addBankAccount(u, v, dto, dto.code);
  }

  // ── Staff ──
  @Get('staff') @VendorPerm('staff:manage')
  async staff(@CurrentVendor() v: VendorContext) {
    return { data: await this.vendors.listStaff(v) };
  }

  @Post('staff') @VendorPerm('staff:manage')
  invite(@CurrentUser() u: AuthUser, @CurrentVendor() v: VendorContext, @Body() dto: InviteStaffDto) {
    return this.vendors.inviteStaff(u, v, dto.phone, dto.role);
  }

  @Patch('staff/:id') @VendorPerm('staff:manage')
  updateStaff(@CurrentUser() u: AuthUser, @CurrentVendor() v: VendorContext, @Param('id', uuid) id: string, @Body() dto: UpdateStaffDto) {
    return this.vendors.updateStaff(u, v, id, dto);
  }
}
