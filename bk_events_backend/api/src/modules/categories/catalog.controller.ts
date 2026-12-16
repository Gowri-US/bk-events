import { Controller, Get, Param, ParseUUIDPipe } from '@nestjs/common';
import { Public } from '../../common/auth/decorators.js';
import { Lang, type Locale } from '../../common/i18n.js';
import { CatalogService } from './catalog.service.js';

/** Public catalogue for both apps (docs/11 §16.3). Localized via Accept-Language: en | ml. */
@Public()
@Controller()
export class CatalogController {
  constructor(private readonly catalog: CatalogService) {}

  @Get('categories')
  async categories(@Lang() lang: Locale) {
    return { data: await this.catalog.tree(lang) };
  }

  @Get('categories/:idOrSlug/schema')
  schema(@Param('idOrSlug') idOrSlug: string, @Lang() lang: Locale) {
    return this.catalog.schema(idOrSlug, lang);
  }

  @Get('event-types')
  async eventTypes(@Lang() lang: Locale) {
    return { data: await this.catalog.eventTypes(lang) };
  }

  @Get('cities')
  async cities(@Lang() lang: Locale) {
    return { data: await this.catalog.cities(lang) };
  }

  @Get('cities/:id/localities')
  async localities(@Param('id', new ParseUUIDPipe()) id: string, @Lang() lang: Locale) {
    return { data: await this.catalog.localities(id, lang) };
  }
}
