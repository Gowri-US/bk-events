import { Body, Controller, Get, HttpCode, Injectable, Logger, Module, Param, ParseUUIDPipe, Post, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsBoolean, IsIn, IsInt, IsObject, IsOptional, IsString, IsUUID, Length, Matches, Max, Min, ValidateNested } from 'class-validator';
import { Apps, CurrentUser, RequirePermissions } from '../../common/auth/decorators.js';
import { AppError, type ErrorDetail } from '../../common/errors/app-error.js';
import { t } from '../../common/i18n.js';
import { PrismaService } from '../../infra/prisma/prisma.service.js';
import type { PriceModel } from '../../generated/prisma/enums.js';
import { AuthModule } from '../auth/auth.module.js';
import type { AuthUser } from '../auth/auth.types.js';
import { AvailabilityModule } from '../availability/availability.module.js';
import { ResourcesService } from '../availability/resources.service.js';
import { CAPACITY_MODE, MODEL_RESOURCES } from '../availability/slots.js';
import { clearHomeCache } from '../search/home-cache.js';
import { MediaModule } from '../media/media.controller.js';
import { MediaService } from '../media/media.service.js';
import type { VendorContext } from '../vendors/vendor-access.js';
import { AdminServicesService } from './admin-services.service.js';
import { ServiceDto } from './dto/services.dto.js';
import { PackagesService } from './packages.service.js';
import { ServicesModule } from './services.module.js';
import { VendorServicesService } from './vendor-services.service.js';

const uuid = new ParseUUIDPipe();
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

export class ListingSlotDto {
  @IsString() @Length(1, 40) name!: string;
  @Matches(TIME) start_time!: string;
  @Matches(TIME) end_time!: string;
}

/** A complete product in one form: listing, price, photos and what gets booked (hall, team, kitchen…). */
export class AdminListingDto extends ServiceDto {
  @IsString() @Length(1, 120) package_name!: string;
  @IsIn(['FLAT', 'PER_PERSON', 'PER_HOUR', 'PER_DAY', 'PER_KM', 'PER_NIGHT']) price_model!: PriceModel;
  @IsInt() @Min(100) @Max(1_000_000_000) price_minor!: number;
  @IsOptional() @IsObject() package_attributes?: Record<string, unknown>;
  @IsArray() @ArrayMaxSize(30) @IsUUID('all', { each: true }) media_ids!: string[];
  /** Existing hall/team/vehicle… of this vendor; left out, one is created with the listing's name. */
  @IsOptional() @IsUUID() resource_id?: string;
  /** Plates per day, rooms, or number of teams/vehicles (new resource only). */
  @IsOptional() @IsInt() @Min(1) @Max(20_000) capacity?: number;
  /** Halls only: bookable sessions, offered every day of the week. */
  @IsOptional() @IsArray() @ArrayMinSize(1) @ArrayMaxSize(6) @ValidateNested({ each: true }) @Type(() => ListingSlotDto) slots?: ListingSlotDto[];
  /** Publish straight away when nothing is missing. */
  @IsOptional() @IsBoolean() publish?: boolean;
}

export class ListingPhotosDto {
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(30) @IsUUID('all', { each: true }) media_ids!: string[];
}

/**
 * Admin adds products for a vendor (docs/05 C5). Uses the vendor's own listing services with that vendor's
 * context, so the same validation, ownership and publishing rules apply; the audit trail shows the admin.
 */
@Injectable()
export class AdminListingsService {
  private readonly logger = new Logger(AdminListingsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly services: VendorServicesService,
    private readonly packages: PackagesService,
    private readonly resources: ResourcesService,
    private readonly moderation: AdminServicesService,
  ) {}

  /** What the "add product" form needs for one vendor. */
  async options(vendorId: string) {
    const ctx = await this.context(vendorId);
    const v = await this.prisma.vendor.findUniqueOrThrow({
      where: { id: vendorId },
      select: {
        cityId: true,
        categories: { where: { status: 'APPROVED', category: { isActive: true, deletedAt: null } }, select: { category: { select: { id: true, name: true, bookingModel: true, allowedPriceModels: true } } } },
      },
    });
    const [policies, resources, [loc]] = await Promise.all([
      this.packages.listPolicies(ctx),
      this.resources.list(ctx),
      this.prisma.$queryRaw<Array<{ lat: number | null; lng: number | null }>>`SELECT ST_Y(location::geometry) AS lat, ST_X(location::geometry) AS lng FROM vendors WHERE id = ${vendorId}::uuid`,
    ]);
    return {
      city_id: v.cityId,
      lat: loc?.lat ?? null,
      lng: loc?.lng ?? null,
      categories: v.categories.map(({ category: c }) => {
        const type = MODEL_RESOURCES[c.bookingModel][0];
        return { id: c.id, name: t(c.name, 'en'), booking_model: c.bookingModel, price_models: c.allowedPriceModels, resource_type: c.bookingModel === 'QUOTE_ONLY' ? null : type, counts_units: CAPACITY_MODE[type] === 'QUANTITY' };
      }),
      policies,
      resources: resources.map((r) => ({ id: r.id, name: r.name, resource_type: r.resource_type })),
    };
  }

  async create(actor: AuthUser, vendorId: string, dto: AdminListingDto) {
    const ctx = await this.context(vendorId);
    const { package_name, package_attributes, price_model, price_minor, media_ids, resource_id, capacity, slots, publish, ...input } = dto;
    const category = await this.prisma.category.findUnique({ where: { id: input.category_id }, select: { bookingModel: true } });
    if (!category) throw AppError.rule('Unknown category', [{ field: 'category_id', issue: 'not_found' }]);

    const listing = await this.services.create(actor, ctx, input);
    let createdResource: string | undefined;
    try {
      await this.packages.createPackage(actor, ctx, listing.id, { name: { en: package_name.trim() }, price_model, price_minor, attributes: package_attributes });
      for (const [sort, media_id] of media_ids.entries()) await this.services.addMedia(actor, ctx, listing.id, { kind: 'IMAGE', media_id, sort });
      if (category.bookingModel !== 'QUOTE_ONLY') {
        const type = MODEL_RESOURCES[category.bookingModel][0];
        let id = resource_id;
        if (!id) {
          const r = await this.resources.create(actor, ctx, {
            resource_type: type,
            name: input.title.en.slice(0, 120),
            ...(CAPACITY_MODE[type] === 'QUANTITY' && { default_qty: capacity ?? 1 }),
            ...(type === 'HALL' && { seating_capacity: input.max_guests ?? null }),
          });
          id = createdResource = r.id;
          if (type === 'HALL' && slots?.length) {
            const week = [0, 1, 2, 3, 4, 5, 6];
            await this.resources.setRules(actor, ctx, r.id, week.flatMap((weekday) => slots.map((s) => ({ weekday, slot_name: { en: s.name.trim() }, start_time: s.start_time, end_time: s.end_time, crosses_midnight: s.end_time <= s.start_time }))));
          }
        }
        await this.resources.setServiceResources(actor, ctx, listing.id, [{ resource_id: id }]);
      }
    } catch (e) {
      // Nothing half-made stays behind: the admin fixes the form and saves again.
      await this.services.remove(actor, ctx, listing.id).catch((x: Error) => this.logger.warn(`cleanup of listing ${listing.id}: ${x.message}`));
      if (createdResource) await this.resources.remove(actor, ctx, createdResource).catch((x: Error) => this.logger.warn(`cleanup of resource: ${x.message}`));
      throw e;
    }
    return publish ? { id: listing.id, ...(await this.publish(actor, listing.id)) } : { id: listing.id, status: 'DRAFT', missing: [] };
  }

  async addPhotos(actor: AuthUser, id: string, mediaIds: string[]) {
    const ctx = await this.contextOf(id);
    for (const media_id of mediaIds) await this.services.addMedia(actor, ctx, id, { kind: 'IMAGE', media_id });
    return { missing: await this.services.submitIssues(ctx, id) };
  }

  /** Submit + approve in one step; when something is missing it stays a draft and says what. */
  async publish(actor: AuthUser, id: string): Promise<{ status: string; missing: ErrorDetail[] }> {
    const ctx = await this.contextOf(id);
    const s = await this.services.owned(ctx, id);
    if (s.status === 'DRAFT' || s.status === 'REJECTED') {
      const missing = await this.services.submitIssues(ctx, id);
      if (missing.length) return { status: s.status, missing };
      await this.services.submit(actor, ctx, id);
    }
    const { status } = await this.moderation.moderate(actor, id, 'APPROVE');
    clearHomeCache();
    return { status, missing: [] };
  }

  private async contextOf(serviceId: string): Promise<VendorContext> {
    const s = await this.prisma.service.findFirst({ where: { id: serviceId, deletedAt: null }, select: { vendorId: true } });
    if (!s) throw AppError.notFound('Service');
    return this.context(s.vendorId);
  }

  private async context(vendorId: string): Promise<VendorContext> {
    const v = await this.prisma.vendor.findFirst({ where: { id: vendorId, deletedAt: null }, select: { status: true } });
    if (!v) throw AppError.notFound('Vendor');
    if (v.status !== 'APPROVED' && v.status !== 'ACTIVE') throw AppError.rule('Products can be added to accepted vendors only', [{ field: 'vendor_id', issue: 'not_accepted' }]);
    return { vendorId, role: 'OWNER', status: v.status };
  }
}

@Controller('admin')
@Apps('ADMIN')
@RequirePermissions('service:moderate')
export class AdminListingsController {
  constructor(
    private readonly listings: AdminListingsService,
    private readonly media: MediaService,
  ) {}

  @Get('vendors/:id/listing-options')
  options(@Param('id', uuid) id: string) {
    return this.listings.options(id);
  }

  @Post('vendors/:id/services')
  create(@CurrentUser() u: AuthUser, @Param('id', uuid) id: string, @Body() dto: AdminListingDto) {
    return this.listings.create(u, id, dto);
  }

  @Post('services/:id/photos') @HttpCode(200)
  photos(@CurrentUser() u: AuthUser, @Param('id', uuid) id: string, @Body() dto: ListingPhotosDto) {
    return this.listings.addPhotos(u, id, dto.media_ids);
  }

  @Post('services/:id/publish') @HttpCode(200)
  publish(@CurrentUser() u: AuthUser, @Param('id', uuid) id: string) {
    return this.listings.publish(u, id);
  }

  @Post('media/service-image') @HttpCode(200)
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 10 * 1024 * 1024, files: 1 } }))
  image(@CurrentUser() u: AuthUser, @UploadedFile() file: { buffer: Buffer; mimetype: string } | undefined) {
    if (!file) throw AppError.rule('Choose an image file', [{ field: 'file', issue: 'required' }]);
    return this.media.storeDirect(u.userId, 'SERVICE_IMAGE', file.mimetype, file.buffer);
  }
}

@Module({
  imports: [AuthModule, ServicesModule, AvailabilityModule, MediaModule],
  controllers: [AdminListingsController],
  providers: [AdminListingsService],
})
export class AdminListingsModule {}
