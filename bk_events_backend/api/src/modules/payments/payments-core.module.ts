import { Module } from '@nestjs/common';
import { CommissionsService } from './commissions.service.js';
import { CouponsService } from './coupons.service.js';
import { InvoicesService } from '../invoices/invoices.service.js';
import { PaymentGateway, RazorpayGateway } from './gateway/payment-gateway.js';
import { LedgerService } from './ledger.service.js';
import { RefundsService } from './refunds.service.js';

/**
 * Money primitives with no dependency on bookings, so BookingsModule (cancellation refunds) and
 * PaymentsModule (capture → confirm) can both use them without an import cycle.
 */
@Module({
  providers: [LedgerService, RefundsService, CommissionsService, CouponsService, InvoicesService, { provide: PaymentGateway, useClass: RazorpayGateway }],
  exports: [LedgerService, RefundsService, CommissionsService, CouponsService, InvoicesService, PaymentGateway],
})
export class PaymentsCoreModule {}
