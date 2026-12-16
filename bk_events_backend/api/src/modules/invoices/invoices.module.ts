import { Body, Controller, Get, HttpCode, Module, Param, ParseUUIDPipe, Post, Query, UseGuards } from '@nestjs/common';
import { Type } from 'class-transformer';
import { IsIn, IsInt, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min } from 'class-validator';
import { Apps, CurrentUser, RequirePermissions } from '../../common/auth/decorators.js';
import { AuthModule } from '../auth/auth.module.js';
import type { AuthUser } from '../auth/auth.types.js';
import { PaymentsCoreModule } from '../payments/payments-core.module.js';
import { CurrentVendor, VendorPerm, type VendorContext } from '../vendors/vendor-access.js';
import { VendorContextGuard } from '../vendors/vendor-context.guard.js';
import { VendorsModule } from '../vendors/vendors.module.js';
import type { InvoiceKind } from '../../generated/prisma/enums.js';
import { InvoicesService } from './invoices.service.js';

const uuid = new ParseUUIDPipe();

export class AdminInvoiceQuery {
  @IsOptional() @IsUUID() booking_id?: string;
  @IsOptional() @IsUUID() vendor_id?: string;
  @IsOptional() @IsIn(['SERVICE_ON_BEHALF', 'PLATFORM_FEE', 'COMMISSION_TO_VENDOR', 'CREDIT_NOTE']) kind?: InvoiceKind;
  @IsOptional() @Matches(/^d{4}-d{2}$/) month?: string;
  @IsOptional() @IsString() @MaxLength(30) number?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) page = 1;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) page_size = 50;
}

export class MonthDto {
  @Matches(/^\d{4}-\d{2}$/) month!: string;
}

/** Customer: their booking invoices, credit notes and payment receipts. */
@Controller()
@Apps('CUSTOMER')
@RequirePermissions('booking:request')
export class CustomerInvoicesController {
  constructor(private readonly invoices: InvoicesService) {}

  @Get('bookings/:id/invoices')
  async list(@CurrentUser() u: AuthUser, @Param('id', uuid) id: string) {
    return { data: await this.invoices.list({ bookingId: id, customerId: u.userId }) };
  }

  @Get('invoices/:id/pdf')
  pdf(@CurrentUser() u: AuthUser, @Param('id', uuid) id: string) {
    return this.invoices.pdfUrl(id, { customerId: u.userId });
  }

  @Get('payments/:id/receipt')
  receipt(@CurrentUser() u: AuthUser, @Param('id', uuid) id: string) {
    return this.invoices.receiptUrl(id, u.userId);
  }
}

/** Vendor: invoices issued on their behalf + monthly commission invoices (docs/04 B7). */
@Controller('vendor/invoices')
@Apps('VENDOR')
@UseGuards(VendorContextGuard)
@VendorPerm('finance:read')
export class VendorInvoicesController {
  constructor(private readonly invoices: InvoicesService) {}

  @Get()
  async list(@CurrentVendor() v: VendorContext) {
    return { data: await this.invoices.list({ vendorId: v.vendorId }) };
  }

  @Get(':id/pdf')
  pdf(@CurrentVendor() v: VendorContext, @Param('id', uuid) id: string) {
    return this.invoices.pdfUrl(id, { vendorId: v.vendorId });
  }
}

@Controller('admin/invoices')
@Apps('ADMIN')
export class AdminInvoicesController {
  constructor(private readonly invoices: InvoicesService) {}

  @Get() @RequirePermissions('payment:read')
  async list(@Query() q: AdminInvoiceQuery) {
    return this.invoices.listForAdmin(q);
  }

  @Get(':id/pdf') @RequirePermissions('payment:read')
  pdf(@Param('id', uuid) id: string) {
    return this.invoices.pdfUrl(id, { admin: true });
  }

  /** Monthly commission invoices to vendors (idempotent per vendor-month). */
  @Post('commission') @RequirePermissions('commission:write') @HttpCode(200)
  commission(@Body() dto: MonthDto) {
    return this.invoices.issueCommissionInvoices(dto.month);
  }
}

@Module({
  imports: [AuthModule, PaymentsCoreModule, VendorsModule],
  controllers: [CustomerInvoicesController, VendorInvoicesController, AdminInvoicesController],
})
export class InvoicesModule {}
