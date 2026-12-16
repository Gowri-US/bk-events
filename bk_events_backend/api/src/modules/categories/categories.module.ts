import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { AdminCategoriesController } from './admin-categories.controller.js';
import { AdminCategoriesService } from './admin-categories.service.js';
import { CatalogController } from './catalog.controller.js';
import { CatalogService } from './catalog.service.js';
import { CategorySchemaService } from './category-schema.service.js';

@Module({
  imports: [AuthModule],
  controllers: [CatalogController, AdminCategoriesController],
  providers: [CatalogService, AdminCategoriesService, CategorySchemaService],
  /** ServicesModule etc. use CategorySchemaService.validate() for JSONB attribute values. */
  exports: [CategorySchemaService],
})
export class CategoriesModule {}
