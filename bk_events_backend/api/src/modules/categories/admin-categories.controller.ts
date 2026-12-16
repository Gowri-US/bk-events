import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post } from '@nestjs/common';
import { Apps, CurrentUser, RequirePermissions } from '../../common/auth/decorators.js';
import { RbacService } from '../../common/auth/rbac.service.js';
import { toSnake } from '../../common/serialize.js';
import type { AuthUser } from '../auth/auth.types.js';
import { AdminCategoriesService } from './admin-categories.service.js';
import { CategorySchemaService } from './category-schema.service.js';
import {
  AttributeDto, CapacityRangeDto, CategoryDto, DeprecateDto, EventTypeDto, UpdateAttributeDto, UpdateCapacityRangeDto,
  UpdateCategoryDto, UpdateEventTypeDto, ValidateAttributesDto,
} from './dto/categories.dto.js';

const uuid = new ParseUUIDPipe();

/** Admin catalogue management (docs/05 C4, docs/11 §16.10). Raw i18n objects in/out so translations can be edited. */
@Controller('admin')
@Apps('ADMIN')
@RequirePermissions('category:write')
export class AdminCategoriesController {
  constructor(
    private readonly svc: AdminCategoriesService,
    private readonly schemas: CategorySchemaService,
    private readonly rbac: RbacService,
  ) {}

  @Get('categories')
  async list() {
    return { data: toSnake(await this.svc.list()) };
  }

  @Post('categories')
  async create(@CurrentUser() u: AuthUser, @Body() dto: CategoryDto) {
    return toSnake(await this.svc.create(u, dto));
  }

  @Patch('categories/:id')
  async update(@CurrentUser() u: AuthUser, @Param('id', uuid) id: string, @Body() dto: UpdateCategoryDto) {
    const canChangeModel = await this.rbac.hasAll(u.roles, ['category:booking_model']);
    return toSnake(await this.svc.update(u, id, dto, canChangeModel));
  }

  @Delete('categories/:id') @HttpCode(204)
  async remove(@CurrentUser() u: AuthUser, @Param('id', uuid) id: string) {
    await this.svc.remove(u, id);
  }

  // ── Attributes ──
  @Get('categories/:id/attributes')
  async attributes(@Param('id', uuid) id: string) {
    return { data: toSnake(await this.schemas.effectiveAttributes(id)) };
  }

  @Post('categories/:id/attributes')
  async createAttribute(@CurrentUser() u: AuthUser, @Param('id', uuid) id: string, @Body() dto: AttributeDto) {
    return toSnake(await this.svc.createAttribute(u, id, dto));
  }

  @Patch('categories/:id/attributes/:attrId')
  async updateAttribute(
    @CurrentUser() u: AuthUser,
    @Param('id', uuid) id: string,
    @Param('attrId', uuid) attrId: string,
    @Body() dto: UpdateAttributeDto,
  ) {
    return toSnake(await this.svc.updateAttribute(u, id, attrId, dto));
  }

  /** "Delete" = deprecate. Send `{ "deprecated": false }` to restore. */
  @Post('categories/:id/attributes/:attrId/deprecate') @HttpCode(200)
  async deprecate(@CurrentUser() u: AuthUser, @Param('id', uuid) id: string, @Param('attrId', uuid) attrId: string, @Body() dto: DeprecateDto) {
    return toSnake(await this.svc.deprecateAttribute(u, id, attrId, dto.deprecated ?? true));
  }

  /** Preview of the vendor form: check sample values against the compiled schema. */
  @Post('categories/:id/validate-attributes') @HttpCode(200)
  async validate(@Param('id', uuid) id: string, @Body() dto: ValidateAttributesDto) {
    await this.schemas.validate(id, dto.target, dto.values);
    return { valid: true, json_schema: await this.schemas.jsonSchema(id, dto.target) };
  }

  // ── Capacity ranges ──
  @Post('categories/:id/capacity-ranges')
  async createRange(@CurrentUser() u: AuthUser, @Param('id', uuid) id: string, @Body() dto: CapacityRangeDto) {
    return toSnake(await this.svc.createRange(u, id, dto));
  }

  @Patch('categories/:id/capacity-ranges/:rangeId')
  async updateRange(
    @CurrentUser() u: AuthUser,
    @Param('id', uuid) id: string,
    @Param('rangeId', uuid) rangeId: string,
    @Body() dto: UpdateCapacityRangeDto,
  ) {
    return toSnake(await this.svc.updateRange(u, id, rangeId, dto));
  }

  @Delete('categories/:id/capacity-ranges/:rangeId') @HttpCode(204)
  async removeRange(@CurrentUser() u: AuthUser, @Param('id', uuid) id: string, @Param('rangeId', uuid) rangeId: string) {
    await this.svc.removeRange(u, id, rangeId);
  }

  // ── Event types ──
  @Get('event-types')
  async eventTypes() {
    return { data: toSnake(await this.svc.listEventTypes()) };
  }

  @Post('event-types')
  async createEventType(@CurrentUser() u: AuthUser, @Body() dto: EventTypeDto) {
    return toSnake(await this.svc.createEventType(u, dto));
  }

  @Patch('event-types/:id')
  async updateEventType(@CurrentUser() u: AuthUser, @Param('id', uuid) id: string, @Body() dto: UpdateEventTypeDto) {
    return toSnake(await this.svc.updateEventType(u, id, dto));
  }
}
