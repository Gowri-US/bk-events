import { Body, Controller, Get, Headers, HttpCode, Module, Param, ParseUUIDPipe, Post, Req, Res, UseGuards } from '@nestjs/common';
import type { RawBodyRequest } from '@nestjs/common';
import type { Request, Response } from 'express';
import { IsIn, IsInt, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min } from 'class-validator';
import { Apps, CurrentUser, Public, RequirePermissions } from '../../common/auth/decorators.js';
import { Idempotent, IdempotencyInterceptor } from '../../common/idempotency/idempotency.interceptor.js';
import type { PaymentKind } from '../../generated/prisma/enums.js';
import { AuthModule } from '../auth/auth.module.js';
import type { AuthUser } from '../auth/auth.types.js';
import { BillingModule } from '../billing/billing.module.js';
import { BookingsModule } from '../bookings/bookings.module.js';
import { MediaModule } from '../media/media.controller.js';
import { CurrentVendor, VendorPerm, type VendorContext } from '../vendors/vendor-access.js';
import { VendorContextGuard } from '../vendors/vendor-context.guard.js';
import { VendorsModule } from '../vendors/vendors.module.js';
import { PaymentsCoreModule } from './payments-core.module.js';
import { PaymentsService } from './payments.service.js';
import { RefundsService } from './refunds.service.js';

const uuid = new ParseUUIDPipe();

export class CreatePaymentDto {
  @IsIn(['ADVANCE', 'BALANCE', 'FULL']) kind!: PaymentKind;
}

export class VerifyPaymentDto {
  @Matches(/^pay_[A-Za-z0-9]{6,30}$/) razorpay_payment_id!: string;
  @Matches(/^order_[A-Za-z0-9]{6,30}$/) razorpay_order_id!: string;
  @Matches(/^[a-f0-9]{64}$/) razorpay_signature!: string;
}

export class OfflinePaymentDto {
  @IsInt() @Min(1) @Max(100_000_000_00) amount_minor!: number;
  @IsIn(['CASH', 'UPI', 'BANK_TRANSFER', 'CHEQUE', 'OTHER']) method!: string;
  @IsOptional() @IsString() @MaxLength(80) reference?: string;
  @IsOptional() @IsUUID() proof_media_id?: string;
}

/** docs/11 §16.7 */
@Controller()
@Apps('CUSTOMER')
@RequirePermissions('booking:request')
export class CustomerPaymentsController {
  constructor(
    private readonly payments: PaymentsService,
    private readonly refunds: RefundsService,
  ) {}

  @Post('bookings/:id/payments') @Idempotent()
  create(@CurrentUser() u: AuthUser, @Param('id', uuid) id: string, @Body() dto: CreatePaymentDto) {
    return this.payments.createOrder(u, id, dto.kind);
  }

  @Post('payments/:id/verify') @HttpCode(200)
  verify(@CurrentUser() u: AuthUser, @Param('id', uuid) id: string, @Body() dto: VerifyPaymentDto) {
    return this.payments.verify(u, id, dto);
  }

  @Get('payments/:id')
  status(@CurrentUser() u: AuthUser, @Param('id', uuid) id: string) {
    return this.payments.status(u, id);
  }

  @Get('bookings/:id/refunds')
  async refundsFor(@CurrentUser() u: AuthUser, @Param('id', uuid) id: string) {
    return { data: await this.refunds.listForBooking(id, { customerId: u.userId }) };
  }
}

@Controller('vendor/bookings')
@Apps('VENDOR')
@UseGuards(VendorContextGuard)
@VendorPerm('bookings:manage')
export class VendorPaymentsController {
  constructor(private readonly payments: PaymentsService) {}

  @Post(':id/offline-payment') @Idempotent()
  offline(@CurrentUser() u: AuthUser, @CurrentVendor() v: VendorContext, @Param('id', uuid) id: string, @Body() dto: OfflinePaymentDto) {
    return this.payments.recordOffline(u, v, id, dto);
  }
}

/** Razorpay → us. Signature over the raw body; 200 once processed, 500 to make Razorpay retry. */
@Public()
@Controller('webhooks')
export class WebhooksController {
  constructor(private readonly payments: PaymentsService) {}

  @Post('razorpay')
  async razorpay(
    @Req() req: RawBodyRequest<Request>,
    @Res() res: Response,
    @Headers('x-razorpay-signature') signature?: string,
    @Headers('x-razorpay-event-id') eventId?: string,
  ) {
    const out = await this.payments.handleWebhook(req.rawBody, signature, eventId);
    res.status(out.status).json(out.body);
  }
}

@Module({
  imports: [AuthModule, PaymentsCoreModule, BillingModule, BookingsModule, MediaModule, VendorsModule],
  controllers: [CustomerPaymentsController, VendorPaymentsController, WebhooksController],
  providers: [PaymentsService, IdempotencyInterceptor],
  exports: [PaymentsService],
})
export class PaymentsModule {}
