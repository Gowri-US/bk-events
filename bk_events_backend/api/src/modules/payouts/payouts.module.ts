import { Body, Controller, Get, HttpCode, Module, Param, ParseUUIDPipe, Post, Query, UseGuards } from '@nestjs/common';
import { Type } from 'class-transformer';
import { IsDateString, IsIn, IsInt, IsOptional, IsString, IsUUID, Length, Matches, Max, MaxLength, Min, ValidateIf } from 'class-validator';
import { BUSINESS_DEFAULTS, money } from '../../common/business-defaults.js';
import { t } from '../../common/i18n.js';
import { Apps, CurrentUser, RequirePermissions } from '../../common/auth/decorators.js';
import { AppError } from '../../common/errors/app-error.js';
import { Idempotent, IdempotencyInterceptor } from '../../common/idempotency/idempotency.interceptor.js';
import { AuditService } from '../../infra/audit/audit.service.js';
import { PrismaService } from '../../infra/prisma/prisma.service.js';
import type { CommScope, PayoutStatus } from '../../generated/prisma/enums.js';
import { AuthModule } from '../auth/auth.module.js';
import type { AuthUser } from '../auth/auth.types.js';
import { PaymentsCoreModule } from '../payments/payments-core.module.js';
import { CurrentVendor, VendorPerm, type VendorContext } from '../vendors/vendor-access.js';
import { VendorContextGuard } from '../vendors/vendor-context.guard.js';
import { VendorsModule } from '../vendors/vendors.module.js';
import { PayoutsService } from './payouts.service.js';

const uuid = new ParseUUIDPipe();
const nullable = (_: unknown, v: unknown) => v !== null;

export class PayoutRequestDto {
  @IsOptional() @IsInt() @Min(BUSINESS_DEFAULTS.payoutMinMinor) amount_minor?: number;
}

export class LedgerQuery {
  @IsOptional() @Matches(/^\d+$/) cursor?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) limit = 30;
}

export class MonthQuery {
  @Matches(/^\d{4}-\d{2}$/) month!: string;
}

export class AdminPayoutQuery {
  @IsOptional() @IsIn(['REQUESTED', 'APPROVED', 'PROCESSING', 'PAID', 'FAILED', 'CANCELLED']) status?: PayoutStatus;
  @IsOptional() @IsUUID() vendor_id?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) page = 1;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) page_size = 20;
}

export class MarkPaidDto {
  /** Bank UTR / reference of the transfer */
  @Matches(/^[A-Za-z0-9]{6,40}$/) utr!: string;
}

export class ReasonDto {
  @IsString() @Length(3, 500) reason!: string;
}

export class CommissionRuleDto {
  @IsIn(['PLATFORM', 'CATEGORY', 'PLAN', 'VENDOR']) scope!: CommScope;
  @ValidateIf((o: CommissionRuleDto) => o.scope !== 'PLATFORM') @IsUUID() scope_id?: string;
  @IsInt() @Min(0) @Max(3000) rate_bps!: number;
  @IsOptional() @ValidateIf(nullable) @IsInt() @Min(0) min_minor?: number | null;
  @IsOptional() @ValidateIf(nullable) @IsInt() @Min(0) max_minor?: number | null;
  @IsOptional() @IsDateString() valid_from?: string;
  @IsOptional() @MaxLength(200) @IsString() note?: string;
}

/** docs/11 §16.9 finance + payouts (vendor app). */
@Controller('vendor')
@Apps('VENDOR')
@UseGuards(VendorContextGuard)
@VendorPerm('finance:read')
export class VendorFinanceController {
  constructor(private readonly payouts: PayoutsService) {}

  @Get('finance/summary')
  summary(@CurrentVendor() v: VendorContext) {
    return this.payouts.summary(v);
  }

  @Get('finance/ledger')
  ledger(@CurrentVendor() v: VendorContext, @Query() q: LedgerQuery) {
    return this.payouts.ledgerEntries(v, q);
  }

  @Get('finance/statements')
  statement(@CurrentVendor() v: VendorContext, @Query() q: MonthQuery) {
    return this.payouts.statement(v, q.month);
  }

  @Get('payouts')
  async list(@CurrentVendor() v: VendorContext) {
    return { data: await this.payouts.listForVendor(v) };
  }

  @Post('payouts') @VendorPerm('payouts:request') @Idempotent()
  request(@CurrentUser() u: AuthUser, @CurrentVendor() v: VendorContext, @Body() dto: PayoutRequestDto) {
    return this.payouts.request(u, v, dto.amount_minor);
  }
}

/** docs/05 C7: payout batches, approval (payout:approve) and execution (payout:execute) are separate permissions. */
@Controller('admin/payouts')
@Apps('ADMIN')
export class AdminPayoutsController {
  constructor(private readonly payouts: PayoutsService) {}

  @Get() @RequirePermissions('payment:read')
  list(@Query() q: AdminPayoutQuery) {
    return this.payouts.listForAdmin(q);
  }

  @Post('generate') @RequirePermissions('payout:approve') @HttpCode(200)
  generate(@CurrentUser() u: AuthUser) {
    return this.payouts.generateBatch(u);
  }

  @Post(':id/approve') @RequirePermissions('payout:approve') @HttpCode(200)
  approve(@CurrentUser() u: AuthUser, @Param('id', uuid) id: string) {
    return this.payouts.approve(u, id);
  }

  @Post(':id/mark-paid') @RequirePermissions('payout:execute') @HttpCode(200)
  paid(@CurrentUser() u: AuthUser, @Param('id', uuid) id: string, @Body() dto: MarkPaidDto) {
    return this.payouts.markPaid(u, id, dto.utr);
  }

  @Post(':id/fail') @RequirePermissions('payout:execute') @HttpCode(200)
  fail(@CurrentUser() u: AuthUser, @Param('id', uuid) id: string, @Body() dto: ReasonDto) {
    return this.payouts.markFailed(u, id, dto.reason);
  }

  @Post(':id/cancel') @RequirePermissions('payout:approve') @HttpCode(200)
  cancel(@CurrentUser() u: AuthUser, @Param('id', uuid) id: string, @Body() dto: ReasonDto) {
    return this.payouts.cancel(u, id, dto.reason);
  }
}

/**
 * Commission rules (docs/13 §18.4). Rules are never edited: a new rule supersedes the old one from
 * `valid_from` (the previous rule for the same scope is closed), so history stays reproducible.
 */
@Controller('admin/commission-rules')
@Apps('ADMIN')
@RequirePermissions('commission:write')
export class AdminCommissionRulesController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  @Get()
  async list() {
    const rows = await this.prisma.commissionRule.findMany({ orderBy: [{ scope: 'asc' }, { validFrom: 'desc' }], take: 500 });
    const ids = (scope: string) => [...new Set(rows.filter((r) => r.scope === scope && r.scopeId).map((r) => r.scopeId!))];
    const [cats, vendors] = await Promise.all([
      this.prisma.category.findMany({ where: { id: { in: ids('CATEGORY') } }, select: { id: true, name: true } }),
      this.prisma.vendor.findMany({ where: { id: { in: ids('VENDOR') } }, select: { id: true, businessName: true } }),
    ]);
    const names = new Map<string, string | null>([...cats.map((c) => [c.id, t(c.name, 'en')] as const), ...vendors.map((v) => [v.id, v.businessName] as const)]);
    return {
      data: rows.map((r) => ({
        id: r.id, scope: r.scope, scope_id: r.scopeId, scope_name: r.scopeId ? (names.get(r.scopeId) ?? null) : null, rate_bps: r.rateBps, min: money(r.minMinor), max: money(r.maxMinor),
        valid_from: r.validFrom, valid_to: r.validTo, active: r.validFrom <= new Date() && (!r.validTo || r.validTo > new Date()),
      })),
    };
  }

  @Post()
  async create(@CurrentUser() u: AuthUser, @Body() dto: CommissionRuleDto) {
    if (dto.min_minor != null && dto.max_minor != null && dto.max_minor < dto.min_minor) throw AppError.rule('max must be ≥ min');
    const scopeId = dto.scope === 'PLATFORM' ? null : dto.scope_id!;
    const from = dto.valid_from ? new Date(dto.valid_from) : new Date();
    const rule = await this.prisma.$transaction(async (tx) => {
      await tx.commissionRule.updateMany({ where: { scope: dto.scope, scopeId, OR: [{ validTo: null }, { validTo: { gt: from } }], validFrom: { lt: from } }, data: { validTo: from } });
      const r = await tx.commissionRule.create({
        data: {
          scope: dto.scope,
          scopeId,
          rateBps: dto.rate_bps,
          minMinor: dto.min_minor == null ? null : BigInt(dto.min_minor),
          maxMinor: dto.max_minor == null ? null : BigInt(dto.max_minor),
          validFrom: from,
        },
      });
      await this.audit.record(u, 'commission_rule.create', 'commission_rule', r.id, { after: dto }, tx);
      return r;
    });
    return { id: rule.id, scope: rule.scope, scope_id: rule.scopeId, rate_bps: rule.rateBps, valid_from: rule.validFrom };
  }
}

@Module({
  imports: [AuthModule, PaymentsCoreModule, VendorsModule],
  controllers: [VendorFinanceController, AdminPayoutsController, AdminCommissionRulesController],
  providers: [PayoutsService, IdempotencyInterceptor],
})
export class PayoutsModule {}
