import { Body, Controller, Delete, Get, HttpCode, Module, Param, ParseUUIDPipe, Patch, Post, Put } from '@nestjs/common';
import { OmitType, PartialType } from '@nestjs/mapped-types';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize, IsArray, IsDateString, IsInt, IsLatitude, IsLongitude, IsObject, IsOptional, IsString, IsUUID, Length, Matches, Max,
  MaxLength, Min, ValidateIf, ValidateNested,
} from 'class-validator';
import { Apps, CurrentUser, RequirePermissions } from '../../common/auth/decorators.js';
import { Lang, type Locale } from '../../common/i18n.js';
import type { AuthUser } from '../auth/auth.types.js';
import { EventsService } from './events.service.js';

const nullable = (_: unknown, v: unknown) => v !== null;
const MAX_MINOR = 100_000_000_00; // ₹100 crore

export class EventDto {
  @IsString() @Length(1, 120) name!: string;
  @IsUUID() event_type_id!: string;
  @IsDateString() starts_at!: string;
  @IsDateString() ends_at!: string;
  @IsOptional() @IsString() @MaxLength(40) timezone?: string;
  @IsInt() @Min(1) @Max(10_000) guest_count!: number;
  @IsUUID() city_id!: string;
  @IsOptional() @ValidateIf(nullable) @IsObject() address?: Record<string, unknown> | null;
  @ValidateIf((o: EventDto) => o.lng !== undefined) @IsLatitude() lat?: number;
  @ValidateIf((o: EventDto) => o.lat !== undefined) @IsLongitude() lng?: number;
  @IsOptional() @ValidateIf(nullable) @IsInt() @Min(0) @Max(MAX_MINOR) budget_minor?: number | null;
  @IsOptional() @ValidateIf(nullable) @IsString() @MaxLength(2000) description?: string | null;
  @IsOptional() @ValidateIf(nullable) @IsString() @MaxLength(2000) special_requirements?: string | null;
}

export class UpdateEventDto extends PartialType(EventDto) {}

export class AllocationDto {
  @IsOptional() @ValidateIf(nullable) @IsUUID() category_id!: string | null;
  @IsString() @Length(1, 60) label!: string;
  @IsInt() @Min(0) @Max(MAX_MINOR) allocated_minor!: number;
}

export class BudgetDto {
  @IsOptional() @ValidateIf(nullable) @IsInt() @Min(0) @Max(MAX_MINOR) budget_minor?: number | null;
  @IsArray() @ArrayMaxSize(30) @ValidateNested({ each: true }) @Type(() => AllocationDto) allocations!: AllocationDto[];
}

export class ExpenseDto {
  @IsString() @Length(1, 120) title!: string;
  @IsOptional() @ValidateIf(nullable) @IsUUID() category_id?: string | null;
  @IsInt() @Min(0) @Max(MAX_MINOR) amount_minor!: number;
  @IsOptional() @IsInt() @Min(0) @Max(MAX_MINOR) paid_minor?: number;
  @IsOptional() @ValidateIf(nullable) @IsString() @MaxLength(120) vendor_name?: string | null;
  @IsOptional() @ValidateIf(nullable) @Matches(/^\d{4}-\d{2}-\d{2}$/) due_on?: string | null;
}

export class UpdateExpenseDto extends PartialType(OmitType(ExpenseDto, ['category_id'] as const)) {}

const uuid = new ParseUUIDPipe();

/** docs/11 §16.5. Customers only; every route is scoped to the caller's events. */
@Controller('events')
@Apps('CUSTOMER')
@RequirePermissions('event:manage')
export class EventsController {
  constructor(private readonly events: EventsService) {}

  @Get()
  async list(@CurrentUser() u: AuthUser, @Lang() lang: Locale) {
    return { data: await this.events.list(u.userId, lang) };
  }

  @Post()
  create(@CurrentUser() u: AuthUser, @Body() dto: EventDto) {
    return this.events.create(u.userId, dto);
  }

  @Get(':id')
  get(@CurrentUser() u: AuthUser, @Param('id', uuid) id: string) {
    return this.events.get(u.userId, id);
  }

  @Patch(':id')
  update(@CurrentUser() u: AuthUser, @Param('id', uuid) id: string, @Body() dto: UpdateEventDto) {
    return this.events.update(u.userId, id, dto);
  }

  @Delete(':id') @HttpCode(204)
  async remove(@CurrentUser() u: AuthUser, @Param('id', uuid) id: string) {
    await this.events.remove(u.userId, id);
  }

  @Get(':id/summary')
  summary(@CurrentUser() u: AuthUser, @Param('id', uuid) id: string, @Lang() lang: Locale) {
    return this.events.summary(u.userId, id, lang);
  }

  @Put(':id/budget')
  budget(@CurrentUser() u: AuthUser, @Param('id', uuid) id: string, @Body() dto: BudgetDto) {
    return this.events.setBudget(u.userId, id, dto.allocations, dto.budget_minor);
  }

  @Post(':id/expenses')
  addExpense(@CurrentUser() u: AuthUser, @Param('id', uuid) id: string, @Body() dto: ExpenseDto) {
    return this.events.addExpense(u.userId, id, dto);
  }

  @Patch(':id/expenses/:expenseId')
  updateExpense(@CurrentUser() u: AuthUser, @Param('id', uuid) id: string, @Param('expenseId', uuid) expenseId: string, @Body() dto: UpdateExpenseDto) {
    return this.events.updateExpense(u.userId, id, expenseId, dto);
  }

  @Delete(':id/expenses/:expenseId') @HttpCode(204)
  async removeExpense(@CurrentUser() u: AuthUser, @Param('id', uuid) id: string, @Param('expenseId', uuid) expenseId: string) {
    await this.events.removeExpense(u.userId, id, expenseId);
  }
}

@Module({ controllers: [EventsController], providers: [EventsService], exports: [EventsService] })
export class EventsModule {}
