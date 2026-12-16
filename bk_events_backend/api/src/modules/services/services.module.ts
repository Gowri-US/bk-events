import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { CategoriesModule } from '../categories/categories.module.js';
import { MediaModule } from '../media/media.controller.js';
import { VendorsModule } from '../vendors/vendors.module.js';
import { AdminServicesService } from './admin-services.service.js';
import { PackagesService } from './packages.service.js';
import { PublicServicesService } from './public-services.service.js';
import { AdminServicesController, PublicServicesController, VendorServicesController } from './services.controllers.js';
import { VendorServicesService } from './vendor-services.service.js';

@Module({
  imports: [AuthModule, CategoriesModule, MediaModule, VendorsModule],
  controllers: [VendorServicesController, AdminServicesController, PublicServicesController],
  providers: [VendorServicesService, PackagesService, AdminServicesService, PublicServicesService],
  exports: [VendorServicesService, PackagesService, AdminServicesService],
})
export class ServicesModule {}
