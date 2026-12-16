import { Body, Controller, Get, HttpCode, Module, Param, ParseUUIDPipe, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { PartialType, OmitType } from '@nestjs/mapped-types';
import { Transform, Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsBoolean, IsIn, IsInt, IsObject, IsOptional, IsString, IsUUID, Length, Max, MaxLength, Min } from 'class-validator';
import { Apps, CurrentUser, Public, RequirePermissions } from '../../common/auth/decorators.js';
import { AppError } from '../../common/errors/app-error.js';
import { Lang, type Locale } from '../../common/i18n.js';
import type { ReviewStatus } from '../../generated/prisma/enums.js';
import { AuthModule } from '../auth/auth.module.js';
import type { AuthUser } from '../auth/auth.types.js';
import { MediaModule } from '../media/media.controller.js';
import { CurrentVendor, VendorPerm, type VendorContext } from '../vendors/vendor-access.js';
import { VendorContextGuard } from '../vendors/vendor-context.guard.js';
import { VendorsModule } from '../vendors/vendors.module.js';
import { ReviewsService, SUB_RATINGS } from './reviews.service.js';

const uuid = new ParseUUIDPipe();

export class ReviewDto {
  @IsInt() @Min(1) @Max(5) rating!: number;
  @IsOptional() @IsObject() sub_ratings?: Record<string, number>;
  @IsOptional() @IsString() @MaxLength(120) title?: string;
  @IsOptional() @IsString() @MaxLength(2000) body?: string;
  @IsOptional() @IsArray() @ArrayMaxSize(5) @IsUUID('all', { each: true }) media_ids?: string[];
}

export class UpdateReviewDto extends PartialType(OmitType(ReviewDto, ['media_ids'] as const)) {}

export class ReviewListQuery {
  @IsOptional() @IsIn(['recent', 'highest', 'lowest']) sort: 'recent' | 'highest' | 'lowest' = 'recent';
  @IsOptional() @IsUUID() cursor?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(50) limit = 10;
}

export class VendorReviewQuery {
  @IsOptional() @Transform(({ value }) => value === 'true' || value === true) @IsBoolean() unreplied?: boolean;
  @IsOptional() @IsUUID() cursor?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(50) limit = 20;
}

export class ReplyDto {
  @IsString() @Length(2, 1000) reply!: string;
}

export class ReportDto {
  @IsIn(['SPAM', 'OFFENSIVE', 'FAKE', 'PERSONAL_INFO', 'OTHER']) reason!: string;
}

export class AdminReviewQuery {
  @IsOptional() @IsIn(['PUBLISHED', 'HIDDEN', 'REMOVED']) status?: ReviewStatus;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(5) max_rating?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) page = 1;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) page_size = 20;
}

export class ModerateReviewDto {
  @IsIn(['PUBLISHED', 'HIDDEN', 'REMOVED']) status!: ReviewStatus;
  @IsString() @Length(3, 500) reason!: string;
}

function checkSubRatings(sub?: Record<string, number>) {
  if (!sub) return;
  for (const [k, v] of Object.entries(sub)) {
    if (!(SUB_RATINGS as readonly string[]).includes(k) || !Number.isInteger(v) || v < 1 || v > 5) {
      throw AppError.rule('sub_ratings: quality, value, punctuality, communication — each 1 to 5', [{ field: `sub_ratings.${k.slice(0, 20)}`, issue: 'invalid' }]);
    }
  }
}

/** docs/11 §16.8 */
@Controller()
export class ReviewsController {
  constructor(private readonly reviews: ReviewsService) {}

  @Public() @Get('services/:id/reviews')
  forService(@Param('id', uuid) id: string, @Query() q: ReviewListQuery, @Lang() lang: Locale) {
    return this.reviews.forService(id, q, lang);
  }

  @Post('bookings/:id/review') @Apps('CUSTOMER') @RequirePermissions('review:write')
  create(@CurrentUser() u: AuthUser, @Param('id', uuid) id: string, @Body() dto: ReviewDto) {
    checkSubRatings(dto.sub_ratings);
    return this.reviews.create(u, id, dto);
  }

  @Patch('reviews/:id') @Apps('CUSTOMER') @RequirePermissions('review:write')
  update(@CurrentUser() u: AuthUser, @Param('id', uuid) id: string, @Body() dto: UpdateReviewDto) {
    checkSubRatings(dto.sub_ratings);
    return this.reviews.update(u, id, dto);
  }

  @Post('reviews/:id/report') @HttpCode(204)
  async report(@CurrentUser() u: AuthUser, @Param('id', uuid) id: string, @Body() dto: ReportDto) {
    await this.reviews.report(u, id, dto.reason);
  }
}

@Controller('vendor/reviews')
@Apps('VENDOR')
@UseGuards(VendorContextGuard)
@VendorPerm('bookings:manage')
export class VendorReviewsController {
  constructor(private readonly reviews: ReviewsService) {}

  @Get() @VendorPerm('vendor:read')
  list(@CurrentVendor() v: VendorContext, @Query() q: VendorReviewQuery) {
    return this.reviews.forVendor(v, q);
  }

  @Post(':id/reply') @HttpCode(200)
  reply(@CurrentUser() u: AuthUser, @CurrentVendor() v: VendorContext, @Param('id', uuid) id: string, @Body() dto: ReplyDto) {
    return this.reviews.reply(u, v, id, dto.reply);
  }
}

@Controller('admin/reviews')
@Apps('ADMIN')
@RequirePermissions('service:moderate')
export class AdminReviewsController {
  constructor(private readonly reviews: ReviewsService) {}

  @Get()
  list(@Query() q: AdminReviewQuery) {
    return this.reviews.listForAdmin(q);
  }

  @Post(':id/moderate') @HttpCode(200)
  moderate(@CurrentUser() u: AuthUser, @Param('id', uuid) id: string, @Body() dto: ModerateReviewDto) {
    return this.reviews.moderate(u, id, dto.status, dto.reason);
  }
}

@Module({
  imports: [AuthModule, MediaModule, VendorsModule],
  controllers: [ReviewsController, VendorReviewsController, AdminReviewsController],
  providers: [ReviewsService],
})
export class ReviewsModule {}
