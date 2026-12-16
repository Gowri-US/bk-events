import { Body, Controller, Get, Header, HttpCode, Module, Param, ParseUUIDPipe, Post, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import { Transform, Type } from 'class-transformer';
import { IsBoolean, IsDateString, IsEmail, IsIn, IsInt, IsOptional, IsString, IsUUID, Length, Matches, Max, MaxLength, Min, ValidateIf } from 'class-validator';
import { Apps, CurrentUser, RequirePermissions } from '../../common/auth/decorators.js';
import type { UserStatus } from '../../generated/prisma/enums.js';
import { AuthModule } from '../auth/auth.module.js';
import type { AuthUser } from '../auth/auth.types.js';
import { AdminCustomersService } from './admin-customers.service.js';
import { DashboardService, parsePeriod } from './dashboard.service.js';
import { ReportsService } from './reports.service.js';

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const uuid = new ParseUUIDPipe();

export class PeriodQuery {
  @IsOptional() @Matches(DATE) from?: string;
  @IsOptional() @Matches(DATE) to?: string;
  @IsOptional() @IsUUID() city_id?: string;
}

export class CustomerListQuery {
  @IsOptional() @IsString() @MaxLength(100) q?: string;
  @IsOptional() @IsIn(['ACTIVE', 'SUSPENDED', 'DELETED']) status?: UserStatus;
  @IsOptional() @IsUUID() city_id?: string;
  @IsOptional() @Transform(({ value }) => (value === 'true' ? true : value === 'false' ? false : value)) @IsBoolean() has_bookings?: boolean;
  @IsOptional() @Matches(DATE) joined_from?: string;
  @IsOptional() @Matches(DATE) joined_to?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) page = 1;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) page_size = 20;
}

/** Admin "Add customer". Password only matters when email is given (email sign-in); otherwise they sign in with phone OTP. */
export class CreateCustomerDto {
  @IsString() @Length(2, 120) full_name!: string;
  @Matches(/^\+[1-9]\d{7,14}$/, { message: 'phone must be in E.164 format, e.g. +919876543210' }) phone!: string;
  @IsOptional() @IsEmail() @MaxLength(254) email?: string;
  @ValidateIf((o: CreateCustomerDto) => !!o.email && o.password !== undefined) @IsString() @Length(10, 128) password?: string;
  @IsOptional() @IsUUID() city_id?: string;
}

export class ActivityQuery {
  @IsOptional() @IsDateString() since?: string;
}

export class StatusReasonDto {
  @IsString() @Length(3, 500) reason!: string;
}

export class MonthQuery {
  @Matches(/^\d{4}-\d{2}$/) month!: string;
  @IsOptional() @IsIn(['json', 'csv']) format: 'json' | 'csv' = 'json';
}

/** docs/05 C1 dashboard + C7 reports. */
@Controller('admin')
@Apps('ADMIN')
export class AdminDashboardController {
  constructor(
    private readonly dashboard: DashboardService,
    private readonly reports: ReportsService,
  ) {}

  @Get('dashboard') @RequirePermissions('dashboard:read')
  get(@Query() q: PeriodQuery) {
    return this.dashboard.dashboard(parsePeriod(q.from, q.to), q.city_id);
  }

  /** New vendors, customers and bookings since `since` (admin notification bell; polled). */
  @Get('activity') @RequirePermissions('dashboard:read')
  activity(@Query() q: ActivityQuery) {
    return this.dashboard.activity(q.since ? new Date(q.since) : undefined);
  }

  @Get('reports/tax') @RequirePermissions('report:read')
  async tax(@Query() q: MonthQuery, @Res({ passthrough: true }) res: Response) {
    const report = await this.reports.taxSummary(q.month);
    if (q.format !== 'csv') return report;
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="bk-tax-${q.month}.csv"`);
    return this.reports.taxSummaryCsv(report);
  }

  @Get('reports/bookings.csv') @RequirePermissions('report:read') @Header('Content-Type', 'text/csv; charset=utf-8')
  async bookings(@Query() q: PeriodQuery, @Res({ passthrough: true }) res: Response) {
    const p = parsePeriod(q.from, q.to);
    res.setHeader('Content-Disposition', `attachment; filename="bk-bookings-${p.from.toISOString().slice(0, 10)}.csv"`);
    return this.reports.bookingsCsv(p, q.city_id);
  }
}

/** docs/05 C2 */
@Controller('admin/customers')
@Apps('ADMIN')
export class AdminCustomersController {
  constructor(private readonly customers: AdminCustomersService) {}

  @Get() @RequirePermissions('customer:read')
  list(@Query() q: CustomerListQuery) {
    return this.customers.list(q);
  }

  @Post() @RequirePermissions('customer:write')
  create(@CurrentUser() u: AuthUser, @Body() dto: CreateCustomerDto) {
    return this.customers.create(u, dto);
  }

  @Get(':id') @RequirePermissions('customer:read')
  detail(@Param('id', uuid) id: string) {
    return this.customers.detail(id);
  }

  @Post(':id/suspend') @RequirePermissions('customer:write') @HttpCode(200)
  suspend(@CurrentUser() u: AuthUser, @Param('id', uuid) id: string, @Body() dto: StatusReasonDto) {
    return this.customers.setStatus(u, id, 'SUSPENDED', dto.reason);
  }

  @Post(':id/reactivate') @RequirePermissions('customer:write') @HttpCode(200)
  reactivate(@CurrentUser() u: AuthUser, @Param('id', uuid) id: string, @Body() dto: StatusReasonDto) {
    return this.customers.setStatus(u, id, 'ACTIVE', dto.reason);
  }

  /** DPDP erasure request. Irreversible. */
  @Post(':id/anonymize') @RequirePermissions('customer:write') @HttpCode(200)
  anonymize(@CurrentUser() u: AuthUser, @Param('id', uuid) id: string, @Body() dto: StatusReasonDto) {
    return this.customers.anonymize(u, id, dto.reason);
  }
}

@Module({
  imports: [AuthModule],
  controllers: [AdminDashboardController, AdminCustomersController],
  providers: [DashboardService, AdminCustomersService, ReportsService],
})
export class AdminOpsModule {}
