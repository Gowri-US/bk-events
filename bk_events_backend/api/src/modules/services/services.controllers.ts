import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Put, Query, UseGuards } from '@nestjs/common';
import { Apps, CurrentUser, Public, RequirePermissions } from '../../common/auth/decorators.js';
import { Lang, type Locale } from '../../common/i18n.js';
import type { AuthUser } from '../auth/auth.types.js';
import { CurrentVendor, VendorPerm, type VendorContext } from '../vendors/vendor-access.js';
import { VendorContextGuard } from '../vendors/vendor-context.guard.js';
import { AdminServicesService } from './admin-services.service.js';
import { PackagesService } from './packages.service.js';
import { PublicServicesService } from './public-services.service.js';
import { VendorServicesService } from './vendor-services.service.js';
import {
  AddonDto, AdminServiceListQuery, FeatureDto, MediaDto, MenuItemDto, ModerateDto, PackageDto, PolicyDto, ReorderMediaDto,
  ServiceDto, UpdateAddonDto, UpdateMenuItemDto, UpdatePackageDto, UpdatePolicyDto, UpdateServiceDto,
} from './dto/services.dto.js';

const uuid = new ParseUUIDPipe();

/** Vendor listing management (docs/11 §16.9). Reads need vendor:read; writes services:manage. */
@Controller('vendor')
@Apps('VENDOR')
@UseGuards(VendorContextGuard)
@VendorPerm('services:manage')
export class VendorServicesController {
  constructor(
    private readonly services: VendorServicesService,
    private readonly packages: PackagesService,
  ) {}

  @Get('services') @VendorPerm('vendor:read')
  async list(@CurrentVendor() v: VendorContext) {
    return { data: await this.services.list(v) };
  }

  @Post('services')
  create(@CurrentUser() u: AuthUser, @CurrentVendor() v: VendorContext, @Body() dto: ServiceDto) {
    return this.services.create(u, v, dto);
  }

  @Get('services/:id') @VendorPerm('vendor:read')
  get(@CurrentVendor() v: VendorContext, @Param('id', uuid) id: string) {
    return this.services.get(v, id);
  }

  @Patch('services/:id')
  update(@CurrentUser() u: AuthUser, @CurrentVendor() v: VendorContext, @Param('id', uuid) id: string, @Body() dto: UpdateServiceDto) {
    return this.services.update(u, v, id, dto);
  }

  @Delete('services/:id') @HttpCode(204)
  async remove(@CurrentUser() u: AuthUser, @CurrentVendor() v: VendorContext, @Param('id', uuid) id: string) {
    await this.services.remove(u, v, id);
  }

  /** Pre-flight for the editor's "Submit" button: what's still missing. */
  @Get('services/:id/readiness') @VendorPerm('vendor:read')
  async readiness(@CurrentVendor() v: VendorContext, @Param('id', uuid) id: string) {
    await this.services.owned(v, id);
    const missing = await this.services.submitIssues(v, id);
    return { ready: missing.length === 0, missing };
  }

  @Post('services/:id/submit') @HttpCode(200)
  submit(@CurrentUser() u: AuthUser, @CurrentVendor() v: VendorContext, @Param('id', uuid) id: string) {
    return this.services.submit(u, v, id);
  }

  @Post('services/:id/withdraw') @HttpCode(200)
  withdraw(@CurrentUser() u: AuthUser, @CurrentVendor() v: VendorContext, @Param('id', uuid) id: string) {
    return this.services.withdraw(u, v, id);
  }

  @Post('services/:id/deactivate') @HttpCode(200)
  deactivate(@CurrentUser() u: AuthUser, @CurrentVendor() v: VendorContext, @Param('id', uuid) id: string) {
    return this.services.setActive(u, v, id, false);
  }

  @Post('services/:id/activate') @HttpCode(200)
  activate(@CurrentUser() u: AuthUser, @CurrentVendor() v: VendorContext, @Param('id', uuid) id: string) {
    return this.services.setActive(u, v, id, true);
  }

  // ── Media ──
  @Post('services/:id/media')
  addMedia(@CurrentUser() u: AuthUser, @CurrentVendor() v: VendorContext, @Param('id', uuid) id: string, @Body() dto: MediaDto) {
    return this.services.addMedia(u, v, id, dto);
  }

  @Put('services/:id/media/order') @HttpCode(204)
  async reorder(@CurrentVendor() v: VendorContext, @Param('id', uuid) id: string, @Body() dto: ReorderMediaDto) {
    await this.services.reorderMedia(v, id, dto.media_ids);
  }

  @Delete('services/:id/media/:mediaId') @HttpCode(204)
  async removeMedia(@CurrentUser() u: AuthUser, @CurrentVendor() v: VendorContext, @Param('id', uuid) id: string, @Param('mediaId', uuid) mediaId: string) {
    await this.services.removeMedia(u, v, id, mediaId);
  }

  // ── Packages ──
  @Post('services/:id/packages')
  createPackage(@CurrentUser() u: AuthUser, @CurrentVendor() v: VendorContext, @Param('id', uuid) id: string, @Body() dto: PackageDto) {
    return this.packages.createPackage(u, v, id, dto);
  }

  @Patch('services/:id/packages/:pkgId')
  updatePackage(
    @CurrentUser() u: AuthUser,
    @CurrentVendor() v: VendorContext,
    @Param('id', uuid) id: string,
    @Param('pkgId', uuid) pkgId: string,
    @Body() dto: UpdatePackageDto,
  ) {
    return this.packages.updatePackage(u, v, id, pkgId, dto);
  }

  @Delete('services/:id/packages/:pkgId') @HttpCode(204)
  async removePackage(@CurrentUser() u: AuthUser, @CurrentVendor() v: VendorContext, @Param('id', uuid) id: string, @Param('pkgId', uuid) pkgId: string) {
    await this.packages.removePackage(u, v, id, pkgId);
  }

  // ── Add-ons ──
  @Post('services/:id/addons')
  createAddon(@CurrentUser() u: AuthUser, @CurrentVendor() v: VendorContext, @Param('id', uuid) id: string, @Body() dto: AddonDto) {
    return this.packages.createAddon(u, v, id, dto);
  }

  @Patch('services/:id/addons/:addonId')
  updateAddon(
    @CurrentUser() u: AuthUser,
    @CurrentVendor() v: VendorContext,
    @Param('id', uuid) id: string,
    @Param('addonId', uuid) addonId: string,
    @Body() dto: UpdateAddonDto,
  ) {
    return this.packages.updateAddon(u, v, id, addonId, dto);
  }

  @Delete('services/:id/addons/:addonId') @HttpCode(204)
  async removeAddon(@CurrentUser() u: AuthUser, @CurrentVendor() v: VendorContext, @Param('id', uuid) id: string, @Param('addonId', uuid) addonId: string) {
    await this.packages.removeAddon(u, v, id, addonId);
  }

  // ── Menu catalogue ──
  @Get('menu-items') @VendorPerm('vendor:read')
  async menu(@CurrentVendor() v: VendorContext) {
    return { data: await this.packages.listMenu(v) };
  }

  @Post('menu-items')
  createMenuItem(@CurrentVendor() v: VendorContext, @Body() dto: MenuItemDto) {
    return this.packages.createMenuItem(v, dto);
  }

  @Patch('menu-items/:id')
  updateMenuItem(@CurrentVendor() v: VendorContext, @Param('id', uuid) id: string, @Body() dto: UpdateMenuItemDto) {
    return this.packages.updateMenuItem(v, id, dto);
  }

  @Delete('menu-items/:id') @HttpCode(204)
  async removeMenuItem(@CurrentVendor() v: VendorContext, @Param('id', uuid) id: string) {
    await this.packages.removeMenuItem(v, id);
  }

  // ── Cancellation policies ──
  @Get('cancellation-policies') @VendorPerm('vendor:read')
  async policies(@CurrentVendor() v: VendorContext) {
    return { data: await this.packages.listPolicies(v) };
  }

  @Post('cancellation-policies')
  createPolicy(@CurrentUser() u: AuthUser, @CurrentVendor() v: VendorContext, @Body() dto: PolicyDto) {
    return this.packages.createPolicy(u, v, dto);
  }

  @Patch('cancellation-policies/:id')
  updatePolicy(@CurrentUser() u: AuthUser, @CurrentVendor() v: VendorContext, @Param('id', uuid) id: string, @Body() dto: UpdatePolicyDto) {
    return this.packages.updatePolicy(u, v, id, dto);
  }
}

/** docs/05 C5. */
@Controller('admin/services')
@Apps('ADMIN')
@RequirePermissions('service:moderate')
export class AdminServicesController {
  constructor(private readonly svc: AdminServicesService) {}

  @Get()
  list(@Query() q: AdminServiceListQuery) {
    return this.svc.list(q);
  }

  @Get(':id')
  detail(@Param('id', uuid) id: string) {
    return this.svc.detail(id);
  }

  @Post(':id/moderate') @HttpCode(200)
  moderate(@CurrentUser() u: AuthUser, @Param('id', uuid) id: string, @Body() dto: ModerateDto) {
    return this.svc.moderate(u, id, dto.action, dto.reason);
  }

  /** `{ "until": null }` removes the featured flag. */
  @Post(':id/feature') @HttpCode(200)
  feature(@CurrentUser() u: AuthUser, @Param('id', uuid) id: string, @Body() dto: FeatureDto) {
    return this.svc.feature(u, id, dto.until ? new Date(dto.until) : null);
  }
}

/** Customer-facing listing detail. */
@Public()
@Controller('services')
export class PublicServicesController {
  constructor(private readonly svc: PublicServicesService) {}

  @Get(':idOrSlug')
  detail(@Param('idOrSlug') idOrSlug: string, @Lang() lang: Locale) {
    return this.svc.detail(idOrSlug, lang);
  }
}
