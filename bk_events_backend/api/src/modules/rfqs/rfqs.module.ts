import { Body, Controller, Get, HttpCode, Module, Param, ParseUUIDPipe, Post, Query, UseGuards } from '@nestjs/common';
import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsDateString, IsIn, IsInt, IsObject, IsOptional, IsString, IsUUID, Length, Matches, Max, MaxLength, Min, ValidateNested } from 'class-validator';
import { Apps, CurrentUser } from '../../common/auth/decorators.js';
import { Idempotent } from '../../common/idempotency/idempotency.interceptor.js';
import type { AuthUser } from '../auth/auth.types.js';
import { AuthModule } from '../auth/auth.module.js';
import { PaymentsCoreModule } from '../payments/payments-core.module.js';
import { CurrentVendor, VendorPerm, type VendorContext } from '../vendors/vendor-access.js';
import { VendorContextGuard } from '../vendors/vendor-context.guard.js';
import { VendorsModule } from '../vendors/vendors.module.js';
import { RFQ_RULES, RfqsService } from './rfqs.service.js';

const uuid = new ParseUUIDPipe();

export class CreateRfqDto {
  @IsUUID() category_id!: string;
  @IsOptional() @IsUUID() event_id?: string;
  @IsString() @Length(20, 4000) brief!: string;
  @IsOptional() @IsInt() @Min(100) budget_minor?: number;
  @Matches(/^\d{4}-\d{2}-\d{2}$/) needed_on!: string;
  @IsOptional() @IsInt() @Min(1) @Max(20_000) guests?: number;
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(RFQ_RULES.maxVendors) @IsUUID('all', { each: true }) vendor_ids!: string[];
}

export class AcceptQuoteDto {
  @IsOptional() @IsString() @MaxLength(2000) customer_notes?: string;
  @IsOptional() @IsObject() service_address?: Record<string, unknown>;
}

export class QuoteLineDto {
  @IsString() @Length(1, 120) name!: string;
  @IsInt() @Min(1) @Max(100_000) qty!: number;
  @IsInt() @Min(0) @Max(1_000_000_000) unit_price_minor!: number;
}

export class SendQuoteDto {
  @IsUUID() service_id!: string;
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(RFQ_RULES.maxLines) @ValidateNested({ each: true }) @Type(() => QuoteLineDto) lines!: QuoteLineDto[];
  @IsDateString() starts_at!: string;
  @IsDateString() ends_at!: string;
  @IsDateString() valid_until!: string;
  @IsOptional() @IsString() @MaxLength(4000) terms?: string;
}

export class VendorRfqQuery {
  @IsOptional() @IsIn(['NEW', 'QUOTED', 'CLOSED']) status?: 'NEW' | 'QUOTED' | 'CLOSED';
}

export class DeclineRfqDto {
  @IsOptional() @IsString() @MaxLength(500) reason?: string;
}

/** docs/11 §16.4 customer RFQs. */
@Controller('rfqs')
@Apps('CUSTOMER')
export class CustomerRfqsController {
  constructor(private readonly rfqs: RfqsService) {}

  @Post()
  create(@CurrentUser() u: AuthUser, @Body() dto: CreateRfqDto) {
    return this.rfqs.create(u, dto);
  }

  @Get()
  async list(@CurrentUser() u: AuthUser) {
    return { data: await this.rfqs.listForCustomer(u) };
  }

  @Get(':id')
  detail(@CurrentUser() u: AuthUser, @Param('id', uuid) id: string) {
    return this.rfqs.detailForCustomer(u, id);
  }

  @Post(':id/cancel') @HttpCode(200)
  cancel(@CurrentUser() u: AuthUser, @Param('id', uuid) id: string) {
    return this.rfqs.cancel(u, id);
  }

  /** Creates the booking (AWAITING_PAYMENT, 24 h hold) — booking/money POST, so idempotent. */
  @Post(':id/quotes/:quoteId/accept') @Idempotent() @HttpCode(200)
  accept(@CurrentUser() u: AuthUser, @Param('id', uuid) id: string, @Param('quoteId', uuid) quoteId: string, @Body() dto: AcceptQuoteDto) {
    return this.rfqs.accept(u, id, quoteId, dto);
  }

  @Post(':id/quotes/:quoteId/decline') @HttpCode(200)
  declineQuote(@CurrentUser() u: AuthUser, @Param('id', uuid) id: string, @Param('quoteId', uuid) quoteId: string) {
    return this.rfqs.declineQuote(u, id, quoteId);
  }
}

/** docs/11 §16.9 vendor RFQs (V17). */
@Controller('vendor/rfqs')
@Apps('VENDOR')
@UseGuards(VendorContextGuard)
@VendorPerm('bookings:manage')
export class VendorRfqsController {
  constructor(private readonly rfqs: RfqsService) {}

  @Get()
  async list(@CurrentVendor() v: VendorContext, @Query() q: VendorRfqQuery) {
    return { data: await this.rfqs.listForVendor(v, q) };
  }

  @Get(':id')
  detail(@CurrentVendor() v: VendorContext, @Param('id', uuid) id: string) {
    return this.rfqs.detailForVendor(v, id);
  }

  @Post(':id/quotes')
  quote(@CurrentUser() u: AuthUser, @CurrentVendor() v: VendorContext, @Param('id', uuid) id: string, @Body() dto: SendQuoteDto) {
    return this.rfqs.sendQuote(u, v, id, dto);
  }

  @Post(':id/quotes/:quoteId/withdraw') @HttpCode(200)
  withdraw(@CurrentVendor() v: VendorContext, @Param('id', uuid) id: string, @Param('quoteId', uuid) quoteId: string) {
    return this.rfqs.withdrawQuote(v, id, quoteId);
  }

  @Post(':id/decline') @HttpCode(200)
  decline(@CurrentVendor() v: VendorContext, @Param('id', uuid) id: string, @Body() dto: DeclineRfqDto) {
    return this.rfqs.decline(v, id, dto.reason);
  }
}

@Module({
  imports: [AuthModule, PaymentsCoreModule, VendorsModule],
  controllers: [CustomerRfqsController, VendorRfqsController],
  providers: [RfqsService],
})
export class RfqsModule {}
