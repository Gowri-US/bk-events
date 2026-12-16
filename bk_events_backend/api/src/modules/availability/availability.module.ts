import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { VendorsModule } from '../vendors/vendors.module.js';
import { PublicAvailabilityController, VendorAvailabilityController } from './availability.controllers.js';
import { AvailabilityService } from './availability.service.js';
import { ReservationService } from './reservation.service.js';
import { ResourcesService } from './resources.service.js';

@Module({
  imports: [AuthModule, VendorsModule],
  controllers: [VendorAvailabilityController, PublicAvailabilityController],
  providers: [ResourcesService, AvailabilityService, ReservationService],
  /** BookingEngineModule uses AvailabilityService.plan() + ReservationService.reserve/confirm/release. */
  exports: [AvailabilityService, ReservationService, ResourcesService],
})
export class AvailabilityModule {}
