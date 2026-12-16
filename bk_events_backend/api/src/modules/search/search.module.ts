import { Controller, Delete, Get, HttpCode, Module, Param, ParseUUIDPipe, Put, Query } from '@nestjs/common';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize, ArrayMinSize, IsBoolean, IsIn, IsInt, IsLatitude, IsLongitude, IsNumber, IsObject, IsOptional, IsString, IsUUID, Length,
  Matches, Max, Min, ValidateIf,
} from 'class-validator';
import { Apps, CurrentUser, Public, RequirePermissions } from '../../common/auth/decorators.js';
import { Lang, type Locale } from '../../common/i18n.js';
import { AuthModule } from '../auth/auth.module.js';
import type { AuthUser } from '../auth/auth.types.js';
import { AvailabilityModule } from '../availability/availability.module.js';
import type { SortKey } from './search-sql.js';
import { SearchService } from './search.service.js';

const toBool = ({ value }: { value: unknown }) => (value === 'true' || value === true ? true : value === 'false' || value === false ? false : value);
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const SLOT = /^([01]\d|2[0-3]):[0-5]\d-([01]\d|2[0-3]):[0-5]\d$/;

export class GeoQuery {
  @IsOptional() @Type(() => Number) @IsLatitude() lat?: number;
  @ValidateIf((o: GeoQuery) => o.lat !== undefined) @Type(() => Number) @IsLongitude() lng?: number;
}

export class SearchQueryDto extends GeoQuery {
  @IsOptional() @IsString() @Length(1, 100) q?: string;
  @IsOptional() @IsUUID() category_id?: string;
  @IsOptional() @IsUUID() city_id?: string;
  @IsOptional() @Type(() => Number) @IsNumber() @Min(1) @Max(200) radius_km?: number;
  @IsOptional() @Matches(DATE) date?: string;
  @IsOptional() @Matches(SLOT) slot?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(20_000) guests?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) price_min?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) price_max?: number;
  @IsOptional() @Type(() => Number) @IsNumber() @Min(0) @Max(5) rating_min?: number;
  @IsOptional() @Transform(toBool) @IsBoolean() verified?: boolean;
  @IsOptional() @Transform(toBool) @IsBoolean() available_only?: boolean;
  /** attrs[seating_capacity][gte]=300&attrs[ac]=true&attrs[cuisines][has]=kerala */
  @IsOptional() @IsObject() attrs?: Record<string, unknown>;
  @IsOptional() @IsIn(['relevance', 'distance', 'price_asc', 'price_desc', 'rating', 'popularity']) sort?: SortKey;
  @IsOptional() @IsString() @Length(1, 200) cursor?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(30) limit?: number;
}

export class SuggestQuery {
  @IsString() @Length(2, 60) q!: string;
  @IsOptional() @IsUUID() city_id?: string;
}

export class CompareQuery extends GeoQuery {
  @Transform(({ value }) => (typeof value === 'string' ? value.split(',').filter(Boolean) : value))
  @ArrayMinSize(2) @ArrayMaxSize(4) @IsUUID('all', { each: true })
  ids!: string[];
  @IsOptional() @Matches(DATE) date?: string;
  @IsOptional() @Matches(SLOT) slot?: string;
}

export class HomeQuery extends GeoQuery {
  @IsOptional() @IsUUID() city_id?: string;
}

/** docs/11 §16.3 discovery. Comparison lives at /search/compare (avoids clashing with /services/{slug}). */
@Public()
@Controller()
export class SearchController {
  constructor(private readonly search: SearchService) {}

  @Get('search')
  run(@Query() q: SearchQueryDto, @Lang() lang: Locale) {
    if (q.radius_km && (q.lat === undefined || q.lng === undefined)) q.radius_km = undefined; // radius without a point is meaningless
    if (q.lat !== undefined && q.lng !== undefined && !q.radius_km && !q.city_id) q.radius_km = 25;
    return this.search.search(q, lang);
  }

  @Get('search/suggest')
  suggest(@Query() q: SuggestQuery, @Lang() lang: Locale) {
    return this.search.suggest(q.q, lang, q.city_id);
  }

  @Get('search/compare')
  compare(@Query() q: CompareQuery, @Lang() lang: Locale) {
    return this.search.compare(q.ids, lang, q);
  }

  @Get('home')
  home(@Query() q: HomeQuery, @Lang() lang: Locale) {
    return this.search.home(lang, q.city_id, q.lat, q.lng);
  }
}

@Controller('me/favourites')
@Apps('CUSTOMER')
@RequirePermissions('profile:manage')
export class FavouritesController {
  constructor(private readonly search: SearchService) {}

  @Get()
  async list(@CurrentUser() u: AuthUser, @Lang() lang: Locale) {
    return { data: await this.search.favourites(u.userId, lang) };
  }

  @Put(':serviceId') @HttpCode(204)
  async add(@CurrentUser() u: AuthUser, @Param('serviceId', new ParseUUIDPipe()) id: string) {
    await this.search.addFavourite(u.userId, id);
  }

  @Delete(':serviceId') @HttpCode(204)
  async remove(@CurrentUser() u: AuthUser, @Param('serviceId', new ParseUUIDPipe()) id: string) {
    await this.search.removeFavourite(u.userId, id);
  }
}

@Module({
  imports: [AuthModule, AvailabilityModule],
  controllers: [SearchController, FavouritesController],
  providers: [SearchService],
})
export class SearchModule {}
