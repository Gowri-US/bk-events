import { Module } from '@nestjs/common';
import { IdempotencyInterceptor } from '../../common/idempotency/idempotency.interceptor.js';
import { AuthModule } from '../auth/auth.module.js';
import { MediaModule } from '../media/media.controller.js';
import { AdminVendorsController } from './admin-vendors.controller.js';
import { AdminVendorsService } from './admin-vendors.service.js';
import { VendorContextGuard } from './vendor-context.guard.js';
import { VendorController, VendorOnboardingController } from './vendor.controller.js';
import { VendorsService } from './vendors.service.js';

@Module({
  imports: [AuthModule, MediaModule],
  controllers: [VendorOnboardingController, VendorController, AdminVendorsController],
  providers: [VendorsService, AdminVendorsService, VendorContextGuard, IdempotencyInterceptor],
  /** VendorContextGuard is reused by every /vendor/* module (services, calendar, bookings, finance). */
  exports: [VendorsService, AdminVendorsService, VendorContextGuard],
})
export class VendorsModule {}
