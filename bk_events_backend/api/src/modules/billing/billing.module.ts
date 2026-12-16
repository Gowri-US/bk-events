import { Body, Controller, Get, HttpCode, Module, Param, ParseUUIDPipe, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { PartialType } from '@nestjs/mapped-types';
import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsBoolean, IsIn, IsInt, IsOptional, IsString, IsUUID, Length, Matches, Max, MaxLength, Min } from 'class-validator';
import { Apps, CurrentUser, RequirePermissions } from '../../common/auth/decorators.js';
import { Idempotent, IdempotencyInterceptor } from '../../common/idempotency/idempotency.interceptor.js';
import type { BillingPayMethod, PlanInterval, SubStatus, VendorBillingMode } from '../../generated/prisma/enums.js';
import { AuthModule } from '../auth/auth.module.js';
import type { AuthUser } from '../auth/auth.types.js';
import { PaymentsCoreModule } from '../payments/payments-core.module.js';
import { CurrentVendor, VendorPerm, type VendorContext } from '../vendors/vendor-access.js';
import { VendorContextGuard } from '../vendors/vendor-context.guard.js';
import { VendorsModule } from '../vendors/vendors.module.js';
import { AdminPaymentsService } from './admin-payments.service.js';
import { BillingService } from './billing.service.js';

const uuid = new ParseUUIDPipe();
const DATE = /^\d{4}-\d{2}-\d{2}$/;

export class PlanDto {
  @IsString() @Length(2, 60) name!: string;
  @IsInt() @Min(0) @Max(100_000_000) price_minor!: number;
  @IsIn(['MONTHLY', 'QUARTERLY', 'YEARLY']) interval!: PlanInterval;
  @IsOptional() @IsInt() @Min(0) @Max(3000) commission_bps?: number;
  /** What the vendor gets, one line each. */
  @IsOptional() @IsArray() @ArrayMaxSize(12) @IsString({ each: true }) @MaxLength(80, { each: true }) features?: string[];
  @IsOptional() @IsBoolean() is_active?: boolean;
}

export class UpdatePlanDto extends PartialType(PlanDto) {}

export class CreateSubscriptionDto {
  @IsUUID() vendor_id!: string;
  @IsUUID() plan_id!: string;
  @IsIn(['ONLINE', 'CASH']) method!: BillingPayMethod;
}

export class MarkPaidDto {
  @IsIn(['ONLINE', 'CASH']) method!: BillingPayMethod;
  @IsOptional() @IsString() @MaxLength(80) reference?: string;
}

export class ReferenceDto {
  @IsOptional() @IsString() @MaxLength(80) reference?: string;
}

export class BillingModeDto {
  @IsIn(['COMMISSION', 'SUBSCRIPTION']) mode!: VendorBillingMode;
}

class PagedQuery {
  @IsOptional() @IsUUID() vendor_id?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) page = 1;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) page_size = 20;
}

export class SubscriptionLogQuery extends PagedQuery {
  @IsOptional() @IsIn(['PENDING_PAYMENT', 'ACTIVE', 'EXPIRED', 'CANCELLED']) status?: SubStatus;
}

export class CommissionLogQuery extends PagedQuery {
  @IsOptional() @IsIn(['DUE', 'PAID', 'DEDUCTED', 'REVERSED']) state?: string;
}

export class PaymentListQuery extends PagedQuery {
  @IsOptional() @IsIn(['BOOKING', 'SUBSCRIPTION', 'COMMISSION']) type?: string;
  @IsOptional() @IsIn(['ONLINE', 'OFFLINE']) method?: string;
  @IsOptional() @Matches(DATE) from?: string;
  @IsOptional() @Matches(DATE) to?: string;
}

export class CheckoutDto {
  @IsOptional() @IsUUID() plan_id?: string;
}

export class VerifySubscriptionDto {
  @Matches(/^pay_[A-Za-z0-9]{6,30}$/) razorpay_payment_id!: string;
  @Matches(/^order_[A-Za-z0-9]{6,30}$/) razorpay_order_id!: string;
  @Matches(/^[a-f0-9]{64}$/) razorpay_signature!: string;
}

/** Commission / Subscription page (docs/05 C7). */
@Controller('admin/billing')
@Apps('ADMIN')
@RequirePermissions('commission:write')
export class AdminBillingController {
  constructor(private readonly billing: BillingService) {}

  @Get('plans')
  async plans() {
    return { data: await this.billing.plans() };
  }

  @Post('plans')
  createPlan(@CurrentUser() u: AuthUser, @Body() dto: PlanDto) {
    return this.billing.createPlan(u, dto);
  }

  @Patch('plans/:id')
  updatePlan(@CurrentUser() u: AuthUser, @Param('id', uuid) id: string, @Body() dto: UpdatePlanDto) {
    return this.billing.updatePlan(u, id, dto);
  }

  @Get('subscriptions')
  subscriptions(@Query() q: SubscriptionLogQuery) {
    return this.billing.listSubscriptions(q);
  }

  @Post('subscriptions') @Idempotent()
  create(@CurrentUser() u: AuthUser, @Body() dto: CreateSubscriptionDto) {
    return this.billing.createForVendor(u, dto);
  }

  @Post('subscriptions/:id/mark-paid') @Idempotent() @HttpCode(200)
  markPaid(@CurrentUser() u: AuthUser, @Param('id', uuid) id: string, @Body() dto: MarkPaidDto) {
    return this.billing.markPaid(u, id, dto);
  }

  @Post('subscriptions/:id/cancel') @HttpCode(200)
  cancel(@CurrentUser() u: AuthUser, @Param('id', uuid) id: string) {
    return this.billing.cancelUnpaid(u, id);
  }

  @Get('commissions')
  commissions(@Query() q: CommissionLogQuery) {
    return this.billing.commissionLog(q);
  }

  @Post('commissions/:bookingId/mark-paid') @Idempotent() @HttpCode(200)
  commissionPaid(@CurrentUser() u: AuthUser, @Param('bookingId', uuid) id: string, @Body() dto: ReferenceDto) {
    return this.billing.markCommissionPaid(u, id, dto.reference);
  }

  /** Any admin who can see vendors may read why one is (not) shown to customers. */
  @Get('vendors/:id') @RequirePermissions('vendor:read')
  vendor(@Param('id', uuid) id: string) {
    return this.billing.vendorBilling(id);
  }

  @Patch('vendors/:id')
  mode(@CurrentUser() u: AuthUser, @Param('id', uuid) id: string, @Body() dto: BillingModeDto) {
    return this.billing.setMode(u, id, dto.mode);
  }
}

/** Every completed payment in one list: bookings, subscriptions, commission received. */
@Controller('admin/payments')
@Apps('ADMIN')
@RequirePermissions('payment:read')
export class AdminPaymentsController {
  constructor(private readonly payments: AdminPaymentsService) {}

  @Get()
  list(@Query() q: PaymentListQuery) {
    return this.payments.list(q);
  }
}

/** Vendor app: own plan, renewal and payment. Works while the plan is expired, so a vendor can always pay. */
@Controller('vendor/billing')
@Apps('VENDOR')
@UseGuards(VendorContextGuard)
@VendorPerm('billing:manage')
export class VendorBillingController {
  constructor(private readonly billing: BillingService) {}

  @Get() @VendorPerm('vendor:read')
  async get(@CurrentVendor() v: VendorContext) {
    const [billing, plans] = await Promise.all([this.billing.vendorBilling(v.vendorId), this.billing.plans(true)]);
    return { ...billing, plans };
  }

  @Post('checkout') @Idempotent()
  checkout(@CurrentVendor() v: VendorContext, @Body() dto: CheckoutDto) {
    return this.billing.checkout(v, dto.plan_id);
  }

  @Post('subscriptions/:id/verify') @HttpCode(200)
  verify(@CurrentVendor() v: VendorContext, @Param('id', uuid) id: string, @Body() dto: VerifySubscriptionDto) {
    return this.billing.verify(v, id, dto);
  }
}

@Module({
  imports: [AuthModule, PaymentsCoreModule, VendorsModule],
  controllers: [AdminBillingController, AdminPaymentsController, VendorBillingController],
  providers: [BillingService, AdminPaymentsService, IdempotencyInterceptor],
  exports: [BillingService],
})
export class BillingModule {}
