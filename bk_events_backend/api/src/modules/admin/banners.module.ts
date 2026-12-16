import { Body, Controller, Delete, Get, HttpCode, Injectable, Module, Param, ParseUUIDPipe, Patch, Post, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ArrayMaxSize, IsArray, IsBoolean, IsDateString, IsIn, IsOptional, IsString, IsUUID, Length, MaxLength, ValidateIf } from 'class-validator';
import { Apps, CurrentUser, RequirePermissions } from '../../common/auth/decorators.js';
import { AppError } from '../../common/errors/app-error.js';
import { t } from '../../common/i18n.js';
import { AuditService } from '../../infra/audit/audit.service.js';
import { PrismaService } from '../../infra/prisma/prisma.service.js';
import { StorageService } from '../../infra/storage/storage.service.js';
import type { Banner } from '../../generated/prisma/client.js';
import type { AuthUser } from '../auth/auth.types.js';
import { MediaModule } from '../media/media.controller.js';
import { MediaService } from '../media/media.service.js';
import { clearHomeCache } from '../search/home-cache.js';

const uuid = new ParseUUIDPipe();
const nullable = (_: unknown, v: unknown) => v !== null;
/** Far-future end for "no end date" (column is NOT NULL). */
const OPEN_END = new Date('2100-01-01T00:00:00Z');
const withCity = { city: { select: { name: true } } } as const;
const PLACEMENTS = ['HOME'] as const;

export class CreateBannerDto {
  /** BANNER image uploaded with `POST /admin/media/banner-image`. */
  @IsUUID() image_media_id!: string;
  @IsOptional() @IsString() @Length(1, 120) title?: string;
  /** In-app route (`/service/<id>`, `/category/<slug>`) or https URL. */
  @IsOptional() @ValidateIf(nullable) @IsString() @MaxLength(500) deep_link?: string | null;
  @IsOptional() @IsIn(PLACEMENTS) placement?: (typeof PLACEMENTS)[number];
  @IsOptional() @ValidateIf(nullable) @IsUUID() city_id?: string | null;
  @IsOptional() @IsDateString() starts_at?: string;
  @IsOptional() @ValidateIf(nullable) @IsDateString() ends_at?: string | null;
  @IsOptional() @IsBoolean() is_active?: boolean;
}

export class UpdateBannerDto {
  /** Empty or null removes the title. */
  @IsOptional() @ValidateIf(nullable) @IsString() @MaxLength(120) title?: string | null;
  @IsOptional() @IsUUID() image_media_id?: string;
  @IsOptional() @ValidateIf(nullable) @IsString() @MaxLength(500) deep_link?: string | null;
  @IsOptional() @ValidateIf(nullable) @IsUUID() city_id?: string | null;
  @IsOptional() @IsDateString() starts_at?: string;
  @IsOptional() @ValidateIf(nullable) @IsDateString() ends_at?: string | null;
  @IsOptional() @IsBoolean() is_active?: boolean;
}

export class ReorderBannersDto {
  @IsArray() @ArrayMaxSize(100) @IsUUID('all', { each: true }) ids!: string[];
}

type UploadedImage = { buffer: Buffer; mimetype: string };

/** Validates a deep link: in-app path or https URL only (no javascript:, data: …). */
export function validDeepLink(link: string | null | undefined): boolean {
  if (link === undefined || link === null || link === '') return true;
  return /^\/[A-Za-z0-9/_\-?=&.%]*$/.test(link) || /^https:\/\/[^\s]+$/.test(link);
}

/** Promo banners (docs/05 C8 content): image + optional link, ordered, enable/disable, optional window/city. */
@Injectable()
export class BannersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly media: MediaService,
    private readonly audit: AuditService,
    private readonly storage: StorageService,
  ) {}

  async list() {
    const rows = await this.prisma.banner.findMany({ include: withCity, orderBy: [{ placement: 'asc' }, { sort: 'asc' }, { createdAt: 'asc' }] });
    return { items: rows.map((b) => this.view(b)) };
  }

  async create(actor: AuthUser, dto: CreateBannerDto) {
    if (!validDeepLink(dto.deep_link)) throw AppError.rule('Link must be an app path (/…) or an https URL', [{ field: 'deep_link', issue: 'invalid' }]);
    const url = await this.imageUrl(actor, dto.image_media_id);
    const placement = dto.placement ?? 'HOME';
    const last = await this.prisma.banner.aggregate({ where: { placement }, _max: { sort: true } });
    const b = await this.prisma.banner.create({
      include: withCity,
      data: {
        placement,
        imageUrl: { en: url, ...(dto.title && { title: dto.title }) },
        deepLink: dto.deep_link || null,
        cityId: dto.city_id ?? null,
        startsAt: dto.starts_at ? new Date(dto.starts_at) : new Date(),
        endsAt: dto.ends_at ? new Date(dto.ends_at) : OPEN_END,
        sort: (last._max.sort ?? -1) + 1,
        isActive: dto.is_active ?? true,
      },
    });
    clearHomeCache();
    await this.audit.record(actor, 'banner.create', 'banner', b.id, { after: this.view(b) });
    return this.view(b);
  }

  async update(actor: AuthUser, id: string, dto: UpdateBannerDto) {
    const before = await this.prisma.banner.findUnique({ where: { id } });
    if (!before) throw AppError.notFound('Banner');
    if (!validDeepLink(dto.deep_link)) throw AppError.rule('Link must be an app path (/…) or an https URL', [{ field: 'deep_link', issue: 'invalid' }]);
    const { title, ...image } = before.imageUrl as Record<string, string>;
    const newTitle = dto.title === undefined ? title : dto.title?.trim();
    if (dto.image_media_id) image.en = await this.imageUrl(actor, dto.image_media_id);
    const b = await this.prisma.banner.update({
      where: { id },
      include: withCity,
      data: {
        imageUrl: { ...image, ...(newTitle && { title: newTitle }) },
        ...(dto.deep_link !== undefined && { deepLink: dto.deep_link || null }),
        ...(dto.city_id !== undefined && { cityId: dto.city_id }),
        ...(dto.starts_at && { startsAt: new Date(dto.starts_at) }),
        ...(dto.ends_at !== undefined && { endsAt: dto.ends_at ? new Date(dto.ends_at) : OPEN_END }),
        ...(dto.is_active !== undefined && { isActive: dto.is_active }),
      },
    });
    clearHomeCache();
    await this.audit.record(actor, 'banner.update', 'banner', id, { before: this.view(before), after: this.view(b) });
    return this.view(b);
  }

  /** `ids` in display order; banners not listed keep their relative order after them. */
  async reorder(actor: AuthUser, ids: string[]) {
    const rows = await this.prisma.banner.findMany({ select: { id: true }, orderBy: [{ sort: 'asc' }, { createdAt: 'asc' }] });
    const known = new Set(rows.map((r) => r.id));
    const order = [...new Set(ids.filter((i) => known.has(i))), ...rows.map((r) => r.id).filter((i) => !ids.includes(i))];
    await this.prisma.$transaction(order.map((id, sort) => this.prisma.banner.update({ where: { id }, data: { sort } })));
    clearHomeCache();
    await this.audit.record(actor, 'banner.reorder', 'banner', null, { after: { ids: order } });
    return this.list();
  }

  async remove(actor: AuthUser, id: string) {
    const before = await this.prisma.banner.findUnique({ where: { id } });
    if (!before) throw AppError.notFound('Banner');
    await this.prisma.banner.delete({ where: { id } });
    clearHomeCache();
    await this.audit.record(actor, 'banner.delete', 'banner', id, { before: this.view(before) });
    return { deleted: true };
  }

  private async imageUrl(actor: AuthUser, mediaId: string) {
    const m = await this.media.requireReady(mediaId, actor.userId, 'BANNER');
    return this.media.publicUrl(m.storageKey);
  }

  private view(b: Banner & { city?: { name: unknown } | null }) {
    const now = Date.now();
    const img = b.imageUrl as Record<string, string>;
    return {
      id: b.id,
      placement: b.placement,
      image_url: this.storage.currentUrl(t(b.imageUrl, 'en')),
      title: img?.title ?? null,
      deep_link: b.deepLink,
      city_id: b.cityId,
      city_name: b.city ? t(b.city.name, 'en') : null,
      starts_at: b.startsAt,
      ends_at: b.endsAt.getTime() >= OPEN_END.getTime() ? null : b.endsAt,
      sort: b.sort,
      is_active: b.isActive,
      ended: b.endsAt.getTime() <= now,
      /** Shown in the customer app right now. */
      live: b.isActive && b.startsAt.getTime() <= now && b.endsAt.getTime() > now,
    };
  }
}

@Controller('admin/banners')
@Apps('ADMIN')
@RequirePermissions('content:write')
export class AdminBannersController {
  constructor(private readonly svc: BannersService) {}

  @Get()
  list() {
    return this.svc.list();
  }

  @Post()
  create(@CurrentUser() u: AuthUser, @Body() dto: CreateBannerDto) {
    return this.svc.create(u, dto);
  }

  @Post('reorder') @HttpCode(200)
  reorder(@CurrentUser() u: AuthUser, @Body() dto: ReorderBannersDto) {
    return this.svc.reorder(u, dto.ids);
  }

  @Patch(':id')
  update(@CurrentUser() u: AuthUser, @Param('id', uuid) id: string, @Body() dto: UpdateBannerDto) {
    return this.svc.update(u, id, dto);
  }

  @Delete(':id') @HttpCode(200)
  remove(@CurrentUser() u: AuthUser, @Param('id', uuid) id: string) {
    return this.svc.remove(u, id);
  }
}

/** Admin web image upload (multipart `file`): the API stores it, so the browser never talks to S3 directly. */
@Controller('admin/media')
@Apps('ADMIN')
export class AdminMediaController {
  constructor(private readonly media: MediaService) {}

  @Post('banner-image') @HttpCode(200) @RequirePermissions('content:write')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 5 * 1024 * 1024, files: 1 } }))
  banner(@CurrentUser() u: AuthUser, @UploadedFile() file: UploadedImage | undefined) {
    return this.store(u, 'BANNER', file);
  }

  @Post('vendor-logo') @HttpCode(200) @RequirePermissions('vendor:verify')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 5 * 1024 * 1024, files: 1 } }))
  logo(@CurrentUser() u: AuthUser, @UploadedFile() file: UploadedImage | undefined) {
    return this.store(u, 'AVATAR', file);
  }

  private store(u: AuthUser, purpose: 'AVATAR' | 'BANNER', file: UploadedImage | undefined) {
    if (!file) throw AppError.rule('Choose an image file', [{ field: 'file', issue: 'required' }]);
    return this.media.storeDirect(u.userId, purpose, file.mimetype, file.buffer);
  }
}

@Module({
  imports: [MediaModule],
  controllers: [AdminBannersController, AdminMediaController],
  providers: [BannersService],
})
export class BannersModule {}
