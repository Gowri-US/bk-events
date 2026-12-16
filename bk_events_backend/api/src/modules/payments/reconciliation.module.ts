import { Body, Controller, Get, HttpCode, Module, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { Type } from 'class-transformer';
import { IsBoolean, IsIn, IsInt, IsOptional, IsString, Length, Matches, Max, Min } from 'class-validator';
import { Apps, CurrentUser, RequirePermissions } from '../../common/auth/decorators.js';
import type { ReconStatus } from '../../generated/prisma/enums.js';
import { AuthModule } from '../auth/auth.module.js';
import type { AuthUser } from '../auth/auth.types.js';
import { PaymentsCoreModule } from './payments-core.module.js';
import { PaymentsModule } from './payments.module.js';
import { ReconciliationService } from './reconciliation.service.js';

const DATE = /^\d{4}-\d{2}-\d{2}$/;

export class RunDto {
  @Matches(DATE) date!: string;
  /** Re-run a day that already completed (safe: matching is idempotent, fees post once). */
  @IsOptional() @IsBoolean() force?: boolean;
}

export class ItemsQuery {
  @IsOptional() @IsIn(['MATCHED', 'REPAIRED', 'MISMATCH', 'RESOLVED', 'IGNORED', 'ALL']) status?: ReconStatus | 'ALL';
  @IsOptional() @Matches(DATE) date?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) page = 1;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) page_size = 50;
}

export class ResolveDto {
  @IsString() @Length(5, 1000) note!: string;
}

/** docs/05 C7 reconciliation. Runs daily at ~06:00 IST for the previous day; finance can re-run a day. */
@Controller('admin/reconciliation')
@Apps('ADMIN')
export class ReconciliationController {
  constructor(private readonly recon: ReconciliationService) {}

  @Get('runs') @RequirePermissions('payment:read')
  async runs() {
    return { data: await this.recon.runs() };
  }

  @Get('items') @RequirePermissions('payment:read')
  items(@Query() q: ItemsQuery) {
    return this.recon.items(q);
  }

  @Post('run') @RequirePermissions('refund:approve') @HttpCode(200)
  run(@Body() dto: RunDto) {
    return this.recon.run(dto.date, dto.force ?? false);
  }

  @Post('items/:id/resolve') @RequirePermissions('refund:approve') @HttpCode(200)
  resolve(@CurrentUser() u: AuthUser, @Param('id', new ParseUUIDPipe()) id: string, @Body() dto: ResolveDto) {
    return this.recon.resolve(u, id, dto.note);
  }
}

@Module({
  imports: [AuthModule, PaymentsCoreModule, PaymentsModule],
  controllers: [ReconciliationController],
  providers: [ReconciliationService],
})
export class ReconciliationModule {}
