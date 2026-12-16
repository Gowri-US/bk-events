import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Put, Query, UseGuards } from '@nestjs/common';
import { Apps, CurrentUser, Public } from '../../common/auth/decorators.js';
import { AppError } from '../../common/errors/app-error.js';
import type { ResourceType } from '../../generated/prisma/enums.js';
import type { AuthUser } from '../auth/auth.types.js';
import { CurrentVendor, VendorPerm, type VendorContext } from '../vendors/vendor-access.js';
import { VendorContextGuard } from '../vendors/vendor-context.guard.js';
import { AvailabilityService } from './availability.service.js';
import { ResourcesService } from './resources.service.js';
import {
  AvailabilityCheckDto, BlockDto, CalendarQuery, DateRangeQuery, InventoryDto, MonthQuery, OverrideDto, ResourceDto, RulesDto,
  ServiceResourcesDto, UpdateResourceDto,
} from './dto/availability.dto.js';

const uuid = new ParseUUIDPipe();
const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** docs/11 §16.9: resources, schedules, blocks, inventory, calendar. */
@Controller('vendor')
@Apps('VENDOR')
@UseGuards(VendorContextGuard)
@VendorPerm('calendar:manage')
export class VendorAvailabilityController {
  constructor(
    private readonly resources: ResourcesService,
    private readonly availability: AvailabilityService,
  ) {}

  @Get('resources') @VendorPerm('vendor:read')
  async list(@CurrentVendor() v: VendorContext, @Query('type') type?: ResourceType) {
    return { data: await this.resources.list(v, type) };
  }

  @Post('resources') @VendorPerm('services:manage')
  create(@CurrentUser() u: AuthUser, @CurrentVendor() v: VendorContext, @Body() dto: ResourceDto) {
    return this.resources.create(u, v, dto);
  }

  @Patch('resources/:id') @VendorPerm('services:manage')
  update(@CurrentUser() u: AuthUser, @CurrentVendor() v: VendorContext, @Param('id', uuid) id: string, @Body() dto: UpdateResourceDto) {
    return this.resources.update(u, v, id, dto);
  }

  @Delete('resources/:id') @VendorPerm('services:manage') @HttpCode(204)
  async remove(@CurrentUser() u: AuthUser, @CurrentVendor() v: VendorContext, @Param('id', uuid) id: string) {
    await this.resources.remove(u, v, id);
  }

  @Put('services/:id/resources') @VendorPerm('services:manage')
  async link(@CurrentUser() u: AuthUser, @CurrentVendor() v: VendorContext, @Param('id', uuid) id: string, @Body() dto: ServiceResourcesDto) {
    return { data: await this.resources.setServiceResources(u, v, id, dto.resources) };
  }

  @Get('resources/:id/rules') @VendorPerm('vendor:read')
  async rules(@CurrentVendor() v: VendorContext, @Param('id', uuid) id: string) {
    return { data: await this.resources.getRules(v, id) };
  }

  @Put('resources/:id/rules')
  async setRules(@CurrentUser() u: AuthUser, @CurrentVendor() v: VendorContext, @Param('id', uuid) id: string, @Body() dto: RulesDto) {
    return { data: await this.resources.setRules(u, v, id, dto.rules) };
  }

  @Put('resources/:id/overrides/:date')
  setOverride(@CurrentUser() u: AuthUser, @CurrentVendor() v: VendorContext, @Param('id', uuid) id: string, @Param('date') date: string, @Body() dto: OverrideDto) {
    return this.resources.setOverride(u, v, id, date, dto);
  }

  @Delete('resources/:id/overrides/:date') @HttpCode(204)
  async removeOverride(@CurrentUser() u: AuthUser, @CurrentVendor() v: VendorContext, @Param('id', uuid) id: string, @Param('date') date: string) {
    if (!DATE.test(date)) throw AppError.rule('date must be YYYY-MM-DD');
    await this.resources.removeOverride(u, v, id, date);
  }

  @Put('resources/:id/inventory')
  inventory(@CurrentUser() u: AuthUser, @CurrentVendor() v: VendorContext, @Param('id', uuid) id: string, @Body() dto: InventoryDto) {
    return this.resources.setInventory(u, v, id, dto.from, dto.to, dto.total_qty);
  }

  @Post('blocks')
  block(@CurrentUser() u: AuthUser, @CurrentVendor() v: VendorContext, @Body() dto: BlockDto) {
    return this.resources.block(u, v, dto);
  }

  @Delete('blocks/:id') @HttpCode(204)
  async unblock(@CurrentUser() u: AuthUser, @CurrentVendor() v: VendorContext, @Param('id', uuid) id: string) {
    await this.resources.unblock(u, v, id);
  }

  @Delete('resources/:id/blocks') @HttpCode(204)
  async unblockQuantity(@CurrentUser() u: AuthUser, @CurrentVendor() v: VendorContext, @Param('id', uuid) id: string, @Query() q: DateRangeQuery) {
    await this.resources.unblockQuantity(u, v, id, q.from, q.to);
  }

  @Get('calendar') @VendorPerm('bookings:read_assigned')
  calendar(@CurrentVendor() v: VendorContext, @Query() q: CalendarQuery) {
    return this.availability.vendorCalendar(v, q.from, q.to, q.resource_ids);
  }
}

/** Public availability (docs/11 §16.3–16.4). Read-only hints; the booking engine re-validates under lock. */
@Public()
@Controller()
export class PublicAvailabilityController {
  constructor(private readonly availability: AvailabilityService) {}

  @Post('availability/check') @HttpCode(200)
  check(@Body() dto: AvailabilityCheckDto) {
    return this.availability.check(dto);
  }

  @Get('services/:id/calendar')
  calendar(@Param('id', uuid) id: string, @Query() q: MonthQuery) {
    return this.availability.monthCalendar(id, q.month);
  }
}
