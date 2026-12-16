import { Module } from '@nestjs/common';
import { IdempotencyInterceptor } from '../../common/idempotency/idempotency.interceptor.js';
import { AuthModule } from '../auth/auth.module.js';
import { AvailabilityModule } from '../availability/availability.module.js';
import { PaymentsCoreModule } from '../payments/payments-core.module.js';
import { VendorsModule } from '../vendors/vendors.module.js';
import { BookingEngineService } from './booking-engine.service.js';
import { BookingExpiryService } from './booking-expiry.service.js';
import { BookingRemindersService } from './booking-reminders.service.js';
import { BookingQueriesService } from './booking-queries.service.js';
import { AdminBookingsController, CustomerBookingsController, VendorBookingsController } from './bookings.controllers.js';
import { QuotesService } from './quotes.service.js';

@Module({
  imports: [AuthModule, AvailabilityModule, VendorsModule, PaymentsCoreModule],
  controllers: [CustomerBookingsController, VendorBookingsController, AdminBookingsController],
  providers: [QuotesService, BookingEngineService, BookingQueriesService, BookingExpiryService, BookingRemindersService, IdempotencyInterceptor],
  /** PaymentsModule calls BookingEngineService.confirmInTx() inside its capture transaction. */
  exports: [BookingEngineService],
})
export class BookingsModule {}
