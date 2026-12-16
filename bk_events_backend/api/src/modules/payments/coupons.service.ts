import { HttpStatus, Injectable } from '@nestjs/common';
import { money } from '../../common/business-defaults.js';
import { AppError } from '../../common/errors/app-error.js';
import { isUniqueViolation } from '../../common/errors/prisma-errors.js';
import { t, type Locale } from '../../common/i18n.js';
import { AuditService } from '../../infra/audit/audit.service.js';
import { PrismaService } from '../../infra/prisma/prisma.service.js';
import { Prisma } from '../../generated/prisma/client.js';
import type { Coupon, DiscType } from '../../generated/prisma/client.js';
import type { AuthUser } from '../auth/auth.types.js';
import { pct } from '../bookings/pricing.js';
import { ACCOUNTS, LedgerService } from './ledger.service.js';

type Tx = Prisma.TransactionClient;

/** `coupons.scope` JSON. Empty/absent lists mean "any". */
export interface CouponScope {
  categories?: string[]; // main or sub category ids
  cities?: string[];
  services?: string[];
  first_booking_only?: boolean;
}

export interface CouponContext {
  serviceId: string;
  categoryId: string;
  parentCategoryId: string | null;
  cityId: string;
  serviceTotalMinor: bigint; // subtotal + GST (what the customer pays the vendor)
}

export interface CouponInput {
  code: string;
  title: Record<string, string>;
  discount_type: DiscType;
  value: number; // percent (1–100) or paise
  max_discount_minor?: number | null;
  min_order_minor?: number;
  scope?: CouponScope;
  starts_at: string;
  ends_at: string;
  usage_limit?: number | null;
  per_user_limit?: number;
}

const ACTIVE_REDEMPTION = 'ACTIVE';

/** Pure discount maths: % with optional cap, or flat; never more than the service total. */
export function discountFor(c: Pick<Coupon, 'discountType' | 'value' | 'maxDiscountMinor'>, serviceTotalMinor: bigint): bigint {
  let d = c.discountType === 'PERCENT' ? pct(serviceTotalMinor, c.value * 100) : BigInt(c.value);
  if (c.maxDiscountMinor !== null && d > c.maxDiscountMinor) d = c.maxDiscountMinor;
  return d > serviceTotalMinor ? serviceTotalMinor : d;
}

/** Why a coupon doesn't apply (null = applies). Scope checks only; usage limits are checked at redemption. */
export function scopeProblem(c: Pick<Coupon, 'isActive' | 'startsAt' | 'endsAt' | 'minOrderMinor' | 'scope' | 'deletedAt'>, ctx: CouponContext, now = new Date()): string | null {
  if (!c.isActive || c.deletedAt) return 'This coupon is not active';
  if (c.startsAt > now) return 'This coupon is not active yet';
  if (c.endsAt <= now) return 'This coupon has expired';
  if (ctx.serviceTotalMinor < c.minOrderMinor) return `Valid on orders above ${money(c.minOrderMinor)!.formatted}`;
  const s = (c.scope ?? {}) as CouponScope;
  if (s.services?.length && !s.services.includes(ctx.serviceId)) return 'Not valid for this listing';
  if (s.categories?.length && !s.categories.includes(ctx.categoryId) && !(ctx.parentCategoryId && s.categories.includes(ctx.parentCategoryId))) return 'Not valid for this category';
  if (s.cities?.length && !s.cities.includes(ctx.cityId)) return 'Not valid in this city';
  return null;
}

/**
 * Platform-funded coupons (docs/02 FR-PAY-03, docs/13 §18.4). The vendor is paid on the full price; the
 * platform books the difference as `coupon_expense` when money is captured, and claws it back if the booking
 * is cancelled. Redemptions are reserved at booking time and released if the booking doesn't go ahead.
 */
@Injectable()
export class CouponsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly ledger: LedgerService,
    private readonly audit: AuditService,
  ) {}

  /** Validates for a customer + listing and returns the discount (throws COUPON_INVALID with a friendly reason). */
  async evaluate(code: string, customerId: string, ctx: CouponContext) {
    const c = await this.prisma.coupon.findFirst({ where: { code: { equals: code.trim(), mode: 'insensitive' } } });
    if (!c) throw invalid('Coupon code not found');
    const problem = scopeProblem(c, ctx);
    if (problem) throw invalid(problem);
    if (c.usageLimit !== null && c.usedCount >= c.usageLimit) throw invalid('This coupon has been fully used');
    const mine = await this.prisma.couponRedemption.count({ where: { couponId: c.id, userId: customerId, status: ACTIVE_REDEMPTION } });
    if (mine >= c.perUserLimit) throw invalid('You have already used this coupon');
    if ((c.scope as CouponScope | null)?.first_booking_only) {
      const prior = await this.prisma.booking.count({ where: { customerId, status: { in: ['CONFIRMED', 'IN_PROGRESS', 'COMPLETED'] } } });
      if (prior) throw invalid('Valid on your first booking only');
    }
    const discount = discountFor(c, ctx.serviceTotalMinor);
    if (discount <= 0n) throw invalid('Nothing to discount');
    return { coupon: c, discountMinor: discount, label: `Coupon ${c.code}` };
  }

  /** Atomic use: global limit via conditional increment; one redemption per booking (unique). */
  async redeemInTx(tx: Tx, couponId: string, userId: string, bookingId: string, amountMinor: bigint) {
    const rows = await tx.$queryRaw<Array<{ id: string }>>`
      UPDATE coupons SET used_count = used_count + 1, updated_at = now()
       WHERE id = ${couponId}::uuid AND is_active AND deleted_at IS NULL AND ends_at > now()
         AND (usage_limit IS NULL OR used_count < usage_limit)
      RETURNING id`;
    if (!rows.length) throw invalid('This coupon is no longer available');
    const c = await tx.coupon.findUniqueOrThrow({ where: { id: couponId }, select: { perUserLimit: true } });
    const mine = await tx.couponRedemption.count({ where: { couponId, userId, status: ACTIVE_REDEMPTION } });
    if (mine >= c.perUserLimit) throw invalid('You have already used this coupon');
    await tx.couponRedemption.create({ data: { couponId, userId, bookingId, amountMinor, status: ACTIVE_REDEMPTION } });
  }

  /** Booking won't happen (rejected/expired/cancelled): free the usage and reverse any funding already booked. */
  async releaseInTx(tx: Tx, bookingId: string) {
    const r = await tx.couponRedemption.findUnique({ where: { bookingId } });
    if (!r || r.status !== ACTIVE_REDEMPTION) return;
    await tx.couponRedemption.update({ where: { id: r.id }, data: { status: 'RELEASED' } });
    await tx.$executeRaw`UPDATE coupons SET used_count = GREATEST(used_count - 1, 0), updated_at = now() WHERE id = ${r.couponId}::uuid`;
    const funded = await this.fundedSoFar(tx, bookingId);
    if (funded > 0n) {
      const b = await tx.booking.findUniqueOrThrow({ where: { id: bookingId }, select: { vendorId: true, code: true } });
      await this.ledger.post(
        tx,
        [
          { account: ACCOUNTS.vendorPayable(b.vendorId), direction: 'D', amountMinor: funded, memo: `coupon funding reversed ${b.code}` },
          { account: ACCOUNTS.couponExpense, direction: 'C', amountMinor: funded, memo: `coupon funding reversed ${b.code}` },
        ],
        { bookingId },
      );
    }
  }

  /**
   * Coupon money the platform adds to this capture: ADVANCE gets its scheduled share,
   * FULL/BALANCE take whatever is left.
   */
  async fundingForCapture(tx: Tx, bookingId: string, kind: 'ADVANCE' | 'BALANCE' | 'FULL' | 'ADJUSTMENT'): Promise<bigint> {
    const b = await tx.booking.findUniqueOrThrow({ where: { id: bookingId }, select: { discountMinor: true, priceSnapshot: true } });
    if (b.discountMinor <= 0n) return 0n;
    const remaining = b.discountMinor - (await this.fundedSoFar(tx, bookingId));
    if (remaining <= 0n) return 0n;
    if (kind !== 'ADVANCE') return remaining;
    const schedule = ((b.priceSnapshot as { breakdown?: { schedule?: Array<{ kind: string; discount_minor?: number }> } }).breakdown?.schedule ?? []);
    const share = BigInt(schedule.find((s) => s.kind === 'ADVANCE')?.discount_minor ?? 0);
    return share < remaining ? share : remaining;
  }

  // ── Customer ──
  async available(customerId: string, serviceId: string, locale: Locale) {
    const s = await this.prisma.service.findUnique({ where: { id: serviceId }, select: { id: true, cityId: true, categoryId: true, category: { select: { parentId: true } } } });
    if (!s) throw AppError.notFound('Service');
    const now = new Date();
    const coupons = await this.prisma.coupon.findMany({
      where: { isActive: true, deletedAt: null, startsAt: { lte: now }, endsAt: { gt: now } },
      orderBy: { endsAt: 'asc' },
      take: 50,
    });
    const ctx: CouponContext = { serviceId: s.id, categoryId: s.categoryId, parentCategoryId: s.category.parentId, cityId: s.cityId, serviceTotalMinor: BigInt(Number.MAX_SAFE_INTEGER) };
    const used = await this.prisma.couponRedemption.groupBy({ by: ['couponId'], where: { userId: customerId, status: ACTIVE_REDEMPTION }, _count: { _all: true } });
    return coupons
      .filter((c) => !scopeProblem({ ...c, minOrderMinor: 0n }, ctx))
      .filter((c) => (c.usageLimit === null || c.usedCount < c.usageLimit) && (used.find((u) => u.couponId === c.id)?._count._all ?? 0) < c.perUserLimit)
      .map((c) => couponView(c, locale));
  }

  // ── Admin (docs/05 C8) ──
  async list(locale: Locale) {
    const rows = await this.prisma.coupon.findMany({ where: { deletedAt: null }, orderBy: { createdAt: 'desc' }, take: 200 });
    const spend = await this.prisma.$queryRaw<Array<{ coupon_id: string; funded: bigint }>>`
      SELECT r.coupon_id, COALESCE(sum(CASE WHEN e.direction = 'D' THEN e.amount_minor ELSE -e.amount_minor END), 0) AS funded
        FROM coupon_redemptions r
        JOIN ledger_entries e ON e.booking_id = r.booking_id
        JOIN ledger_accounts a ON a.id = e.account_id AND a.key = 'coupon_expense'
       GROUP BY r.coupon_id`;
    return rows.map((c) => ({ ...couponView(c, locale), id: c.id, title_i18n: c.title, starts_at: c.startsAt, per_user_limit: c.perUserLimit, is_active: c.isActive, used: c.usedCount, usage_limit: c.usageLimit, funded: money(spend.find((s) => s.coupon_id === c.id)?.funded ?? 0n), scope: c.scope }));
  }

  /** Created inactive: a finance approver activates platform-funded budgets (docs/06 §9.3 coupon:fund_approve). */
  async create(actor: AuthUser, input: CouponInput) {
    validateInput(input);
    try {
      const c = await this.prisma.coupon.create({
        data: {
          code: input.code.trim().toUpperCase(),
          title: input.title,
          discountType: input.discount_type,
          value: input.value,
          maxDiscountMinor: input.max_discount_minor == null ? null : BigInt(input.max_discount_minor),
          minOrderMinor: BigInt(input.min_order_minor ?? 0),
          fundedBy: 'PLATFORM',
          scope: (input.scope ?? {}) as Prisma.InputJsonValue,
          startsAt: new Date(input.starts_at),
          endsAt: new Date(input.ends_at),
          usageLimit: input.usage_limit ?? null,
          perUserLimit: input.per_user_limit ?? 1,
          isActive: false,
        },
      });
      await this.audit.record(actor, 'coupon.create', 'coupon', c.id, { after: input });
      return { id: c.id, code: c.code, is_active: false };
    } catch (e) {
      if (isUniqueViolation(e)) throw AppError.conflict('SLUG_TAKEN', 'This coupon code exists');
      throw e;
    }
  }

  /** Terms are frozen once someone has used the coupon; dates, limits and on/off stay editable. */
  async update(actor: AuthUser, id: string, input: Partial<CouponInput>) {
    const c = await this.prisma.coupon.findFirst({ where: { id, deletedAt: null } });
    if (!c) throw AppError.notFound('Coupon');
    const termsChanged = ['discount_type', 'value', 'max_discount_minor', 'min_order_minor', 'scope', 'code'].some((k) => (input as Record<string, unknown>)[k] !== undefined);
    if (termsChanged && c.usedCount > 0) throw AppError.rule('Discount terms are locked after first use; create a new coupon instead');
    validateInput({ ...toInput(c), ...input });
    await this.prisma.coupon.update({
      where: { id },
      data: {
        title: input.title,
        discountType: input.discount_type,
        value: input.value,
        maxDiscountMinor: input.max_discount_minor === undefined ? undefined : input.max_discount_minor === null ? null : BigInt(input.max_discount_minor),
        minOrderMinor: input.min_order_minor === undefined ? undefined : BigInt(input.min_order_minor),
        scope: input.scope as Prisma.InputJsonValue | undefined,
        startsAt: input.starts_at ? new Date(input.starts_at) : undefined,
        endsAt: input.ends_at ? new Date(input.ends_at) : undefined,
        usageLimit: input.usage_limit,
        perUserLimit: input.per_user_limit,
      },
    });
    await this.audit.record(actor, 'coupon.update', 'coupon', id, { after: input });
    return { id };
  }

  async setActive(actor: AuthUser, id: string, active: boolean) {
    const { count } = await this.prisma.coupon.updateMany({ where: { id, deletedAt: null }, data: { isActive: active } });
    if (!count) throw AppError.notFound('Coupon');
    await this.audit.record(actor, active ? 'coupon.activate' : 'coupon.deactivate', 'coupon', id);
    return { id, is_active: active };
  }

  private async fundedSoFar(tx: Tx, bookingId: string): Promise<bigint> {
    const [row] = await tx.$queryRaw<Array<{ funded: bigint | null }>>`
      SELECT COALESCE(sum(CASE WHEN e.direction = 'D' THEN e.amount_minor ELSE -e.amount_minor END), 0) AS funded
        FROM ledger_entries e JOIN ledger_accounts a ON a.id = e.account_id
       WHERE e.booking_id = ${bookingId}::uuid AND a.key = 'coupon_expense'`;
    return row?.funded ?? 0n;
  }
}

function invalid(message: string) {
  return new AppError('COUPON_INVALID', message, HttpStatus.UNPROCESSABLE_ENTITY);
}

function validateInput(i: Pick<CouponInput, 'discount_type' | 'value' | 'starts_at' | 'ends_at'>) {
  if (i.discount_type === 'PERCENT' && (i.value < 1 || i.value > 100)) throw AppError.rule('Percent must be 1–100', [{ field: 'value', issue: 'range' }]);
  if (i.discount_type === 'FLAT' && i.value < 100) throw AppError.rule('Flat discount is in paise (min ₹1)', [{ field: 'value', issue: 'range' }]);
  if (new Date(i.ends_at) <= new Date(i.starts_at)) throw AppError.rule('ends_at must be after starts_at', [{ field: 'ends_at', issue: 'before_start' }]);
}

function toInput(c: Coupon): CouponInput {
  return { code: c.code, title: c.title as Record<string, string>, discount_type: c.discountType, value: c.value, starts_at: c.startsAt.toISOString(), ends_at: c.endsAt.toISOString() };
}

function couponView(c: Coupon, locale: Locale) {
  return {
    code: c.code,
    title: t(c.title, locale),
    discount_type: c.discountType,
    value: c.discountType === 'PERCENT' ? c.value : Number(c.value),
    max_discount: money(c.maxDiscountMinor),
    min_order: money(c.minOrderMinor),
    ends_at: c.endsAt,
  };
}
