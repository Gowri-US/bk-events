import { HttpStatus, Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { BUSINESS_DEFAULTS, money, istMonthRange } from '../../common/business-defaults.js';
import { AppError } from '../../common/errors/app-error.js';
import { AuditService } from '../../infra/audit/audit.service.js';
import { PrismaService } from '../../infra/prisma/prisma.service.js';
import type { Prisma } from '../../generated/prisma/client.js';
import type { PayoutStatus } from '../../generated/prisma/enums.js';
import type { AuthUser } from '../auth/auth.types.js';
import { ACCOUNTS, LedgerService } from '../payments/ledger.service.js';
import type { VendorContext } from '../vendors/vendor-access.js';

type Tx = Prisma.TransactionClient;

/** Per-booking position on the vendor's payable account. */
export interface BookingBalance {
  bookingId: string;
  status: string;
  eligibleCredits: bigint;
  pendingCredits: bigint;
  debits: bigint;
}

const OPEN: PayoutStatus[] = ['REQUESTED', 'APPROVED', 'PROCESSING'];
/** Money becomes payable only after delivery (or a final cancellation) and the dispute window (docs/01 R-12). */
const SETTLED_STATUSES = ['COMPLETED', 'CANCELLED'];

/**
 * What can be paid out now: positive balances of settled, undisputed bookings past their eligibility date,
 * minus anything the vendor owes on other bookings (e.g. commission on offline-collected balances), minus open payouts.
 */
export function availableForPayout(rows: BookingBalance[], openPayoutMinor: bigint) {
  const items: Array<{ bookingId: string; amountMinor: bigint }> = [];
  for (const r of rows) {
    const net = r.eligibleCredits + r.pendingCredits - r.debits;
    if (net < 0n) items.push({ bookingId: r.bookingId, amountMinor: net }); // vendor owes: always offsets
    else if (SETTLED_STATUSES.includes(r.status) && r.pendingCredits === 0n && net > 0n) items.push({ bookingId: r.bookingId, amountMinor: net });
  }
  const total = items.reduce((n, i) => n + i.amountMinor, 0n) - openPayoutMinor;
  return { items, availableMinor: total > 0n ? total : 0n };
}

/** Allocate a requested amount: all debts first, then positive bookings oldest first; last one may be partial. */
export function allocatePayout(items: Array<{ bookingId: string; amountMinor: bigint }>, amountMinor: bigint) {
  const debts = items.filter((i) => i.amountMinor < 0n);
  const credits = items.filter((i) => i.amountMinor > 0n);
  const out = [...debts];
  let need = amountMinor - debts.reduce((n, d) => n + d.amountMinor, 0n); // debts are negative → need grows
  for (const c of credits) {
    if (need <= 0n) break;
    const take = c.amountMinor < need ? c.amountMinor : need;
    out.push({ bookingId: c.bookingId, amountMinor: take });
    need -= take;
  }
  return out;
}

/** Vendor finance + payouts (docs/04 B7, docs/05 C7, docs/13 §18.7). Manual bank transfer in MVP; RazorpayX later. */
@Injectable()
export class PayoutsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly ledger: LedgerService,
    private readonly audit: AuditService,
  ) {}

  // ── Vendor finance views ──
  async summary(ctx: VendorContext) {
    const key = ACCOUNTS.vendorPayable(ctx.vendorId).key;
    const [byKind] = await this.prisma.$queryRaw<Array<Record<string, bigint | null>>>`
      SELECT
        SUM(CASE WHEN e.direction = 'C' THEN e.amount_minor END)::bigint AS earned,
        SUM(CASE WHEN e.direction = 'D' AND e.memo LIKE 'deductions%' THEN e.amount_minor END)::bigint AS deductions,
        SUM(CASE WHEN e.direction = 'D' AND e.refund_id IS NOT NULL THEN e.amount_minor END)::bigint AS refunds,
        SUM(CASE WHEN e.direction = 'D' AND e.memo LIKE 'cancellation penalty%' THEN e.amount_minor END)::bigint AS penalties,
        SUM(CASE WHEN e.payout_id IS NOT NULL THEN CASE WHEN e.direction = 'D' THEN e.amount_minor ELSE -e.amount_minor END END)::bigint AS paid_out,
        SUM(CASE WHEN e.direction = 'C' THEN e.amount_minor ELSE -e.amount_minor END)::bigint AS balance
      FROM ledger_entries e JOIN ledger_accounts a ON a.id = e.account_id
      WHERE a.key = ${key}`;
    const { availableMinor } = await this.available(this.prisma, ctx.vendorId);
    const rows = await this.balances(this.prisma, ctx.vendorId);
    const pending = rows.reduce((n, r) => n + r.pendingCredits, 0n);
    const open = await this.openPayoutTotal(this.prisma, ctx.vendorId);
    const bank = await this.prisma.vendorBankAccount.findFirst({ where: { vendorId: ctx.vendorId, isPrimary: true, deletedAt: null } });
    const n = (k: string) => BigInt(byKind?.[k] ?? 0); // BigInt(): never string-concatenate driver values
    return {
      earned: money(n('earned')),
      deductions: money(n('deductions')), // commission + GST on commission + TCS + TDS
      refunds: money(n('refunds')),
      penalties: money(n('penalties')),
      paid_out: money(n('paid_out')),
      balance: money(n('balance')),
      available_now: money(availableMinor),
      pending_release: money(pending),
      in_payout: money(open),
      min_payout: money(BUSINESS_DEFAULTS.payoutMinMinor),
      bank: bank && { account_last4: bank.accountLast4, status: bank.status, cooling_until: bank.coolingUntil },
    };
  }

  async ledgerEntries(ctx: VendorContext, q: { cursor?: string; limit: number }) {
    const key = ACCOUNTS.vendorPayable(ctx.vendorId).key;
    const cursor = q.cursor ? BigInt(q.cursor) : null;
    const rows = await this.prisma.$queryRaw<Array<{ id: bigint; direction: string; amount_minor: bigint; memo: string | null; created_at: Date; eligible_at: Date | null; code: string | null; refund_id: string | null; payout_id: string | null }>>`
      SELECT e.id, e.direction, e.amount_minor, e.memo, e.created_at, e.eligible_at, b.code, e.refund_id, e.payout_id
        FROM ledger_entries e JOIN ledger_accounts a ON a.id = e.account_id LEFT JOIN bookings b ON b.id = e.booking_id
       WHERE a.key = ${key} AND (${cursor}::bigint IS NULL OR e.id < ${cursor}::bigint)
       ORDER BY e.id DESC LIMIT ${q.limit + 1}`;
    const more = rows.length > q.limit;
    const data = rows.slice(0, q.limit).map((r) => ({
      id: r.id.toString(),
      type: r.payout_id ? 'payout' : r.refund_id ? 'refund' : r.direction === 'C' ? 'earning' : (r.memo ?? '').startsWith('deductions') ? 'deduction' : (r.memo ?? '').startsWith('cancellation penalty') ? 'penalty' : 'adjustment',
      amount: money(r.direction === 'C' ? r.amount_minor : -r.amount_minor),
      booking_code: r.code,
      memo: r.memo,
      releases_at: r.eligible_at,
      at: r.created_at,
    }));
    return { data, page: { next_cursor: more ? data.at(-1)!.id : null, has_more: more } };
  }

  /** Monthly statement (docs/04 B7): settled bookings with deductions + payouts. PDF rendering comes later. */
  async statement(ctx: VendorContext, month: string) {
    if (!/^\d{4}-\d{2}$/.test(month)) throw AppError.rule('month must be YYYY-MM');
    const { from, to } = istMonthRange(month);
    const bookings = await this.prisma.booking.findMany({
      where: { vendorId: ctx.vendorId, OR: [{ completedAt: { gte: from, lt: to } }, { cancelledAt: { gte: from, lt: to }, paidMinor: { gt: 0n } }] },
      select: { code: true, status: true, startsAt: true, totalMinor: true, paidMinor: true, refundedMinor: true, commissionSnapshot: true },
      orderBy: { startsAt: 'asc' },
    });
    const payouts = await this.prisma.payout.findMany({ where: { vendorId: ctx.vendorId, status: 'PAID', paidAt: { gte: from, lt: to } }, orderBy: { paidAt: 'asc' } });
    const lines = bookings.map((b) => {
      const s = (b.commissionSnapshot ?? {}) as Record<string, number | string | undefined>;
      return {
        code: b.code,
        status: b.status,
        event_date: b.startsAt,
        gross: money(BigInt(Number(s.gross_minor ?? 0))),
        commission_rate_pct: Number(s.rate_bps ?? 0) / 100,
        commission: money(BigInt(Number(s.commission_minor ?? 0))),
        gst_on_commission: money(BigInt(Number(s.commission_gst_minor ?? 0))),
        tcs: money(BigInt(Number(s.tcs_minor ?? 0))),
        tds: money(BigInt(Number(s.tds_minor ?? 0))),
        refunded: money(b.refundedMinor),
      };
    });
    const sum = (k: string) => bookings.reduce((n, b) => n + BigInt(Number((b.commissionSnapshot as Record<string, unknown> | null)?.[k] ?? 0)), 0n);
    return {
      month,
      bookings: lines,
      totals: {
        gross: money(sum('gross_minor')),
        commission: money(sum('commission_minor')),
        gst_on_commission: money(sum('commission_gst_minor')),
        tcs: money(sum('tcs_minor')),
        tds: money(sum('tds_minor')),
        paid_out: money(payouts.reduce((n, p) => n + p.amountMinor, 0n)),
      },
      payouts: payouts.map((p) => ({ id: p.id, amount: money(p.amountMinor), utr: p.utr, paid_at: p.paidAt })),
    };
  }

  // ── Payout requests ──
  async listForVendor(ctx: VendorContext) {
    const rows = await this.prisma.payout.findMany({ where: { vendorId: ctx.vendorId }, orderBy: { createdAt: 'desc' }, take: 100 });
    return rows.map(payoutView);
  }

  async request(user: AuthUser, ctx: VendorContext, amountMinor?: number) {
    return this.prisma.$transaction((tx) => this.createPayout(tx, ctx.vendorId, user, amountMinor === undefined ? undefined : BigInt(amountMinor), null));
  }

  // ── Admin ──
  async listForAdmin(q: { status?: PayoutStatus; vendor_id?: string; page: number; page_size: number }) {
    const where: Prisma.PayoutWhereInput = { ...(q.status && { status: q.status }), ...(q.vendor_id && { vendorId: q.vendor_id }) };
    const [total, rows] = await Promise.all([
      this.prisma.payout.count({ where }),
      this.prisma.payout.findMany({
        where,
        orderBy: { createdAt: q.status === 'REQUESTED' ? 'asc' : 'desc' },
        skip: (q.page - 1) * q.page_size,
        take: q.page_size,
        include: { vendor: { select: { businessName: true } }, bankAccount: { select: { accountLast4: true, ifsc: true, holderName: true, status: true } }, _count: { select: { items: true } } },
      }),
    ]);
    return {
      data: rows.map((p) => ({ ...payoutView(p), vendor: { id: p.vendorId, name: p.vendor.businessName }, bank: p.bankAccount, items: p._count.items })),
      page: { page: q.page, page_size: q.page_size, total },
    };
  }

  /** Daily batch (docs/13 §18.7): one payout per vendor with enough eligible balance and a usable bank account. */
  async generateBatch(actor: AuthUser) {
    const vendors = await this.prisma.ledgerAccount.findMany({ where: { key: { startsWith: 'vendor_payable:' }, vendorId: { not: null } }, select: { vendorId: true } });
    const batchId = randomUUID();
    const created: string[] = [];
    const skipped: Array<{ vendor_id: string; reason: string }> = [];
    for (const { vendorId } of vendors) {
      try {
        const p = await this.prisma.$transaction((tx) => this.createPayout(tx, vendorId!, actor, undefined, batchId));
        created.push(p.id);
      } catch (e) {
        skipped.push({ vendor_id: vendorId!, reason: (e as Error).message });
      }
    }
    await this.audit.record(actor, 'payout.batch', 'payout_batch', batchId, { after: { created: created.length, skipped: skipped.length } });
    return { batch_id: batchId, created: created.length, payout_ids: created, skipped };
  }

  async approve(actor: AuthUser, id: string) {
    return this.transition(actor, id, ['REQUESTED'], 'APPROVED', 'payout.approve', { approvedBy: actor.userId });
  }

  /**
   * Finance confirms the bank transfer (UTR). Only now does money leave the vendor payable.
   * Four-eyes rule: large payouts can't be approved and marked paid by the same admin.
   */
  async markPaid(actor: AuthUser, id: string, utr: string) {
    return this.prisma.$transaction(async (tx) => {
      const p = await this.lockPayout(tx, id);
      if (p.status !== 'APPROVED' && p.status !== 'PROCESSING') throw AppError.conflict('INVALID_STATE_TRANSITION', `Payout is ${p.status}`);
      if (p.amount_minor > BigInt(BUSINESS_DEFAULTS.payoutDualApprovalMinor) && p.approved_by === actor.userId) {
        throw new AppError('FORBIDDEN', 'A different finance admin must execute payouts above ₹5,00,000', HttpStatus.FORBIDDEN);
      }
      const items = await tx.payoutItem.findMany({ where: { payoutId: id } });
      for (const it of items) {
        const pos = it.amountMinor > 0n;
        const amt = pos ? it.amountMinor : -it.amountMinor;
        await this.ledger.post(
          tx,
          [
            { account: ACCOUNTS.vendorPayable(p.vendor_id), direction: pos ? 'D' : 'C', amountMinor: amt, memo: pos ? `payout ${utr}` : `debt recovered in payout ${utr}` },
            { account: ACCOUNTS.gatewayClearing, direction: pos ? 'C' : 'D', amountMinor: amt, memo: `payout ${utr}` },
          ],
          { bookingId: it.bookingId, payoutId: id },
        );
      }
      await tx.payout.update({ where: { id }, data: { status: 'PAID', utr, paidAt: new Date() } });
      await tx.outboxEvent.create({ data: { aggregate: 'vendor', aggregateId: p.vendor_id, eventType: 'payout.paid', payload: { payout_id: id, amount_minor: Number(p.amount_minor), utr } } });
      await this.audit.record(actor, 'payout.paid', 'payout', id, { before: { status: p.status }, after: { status: 'PAID', utr } }, tx);
      return { id, status: 'PAID' as const, utr };
    });
  }

  async markFailed(actor: AuthUser, id: string, reason: string) {
    return this.transition(actor, id, ['APPROVED', 'PROCESSING'], 'FAILED', 'payout.failed', { failureReason: reason });
  }

  async cancel(actor: AuthUser, id: string, reason: string) {
    return this.transition(actor, id, ['REQUESTED', 'APPROVED'], 'CANCELLED', 'payout.cancel', { failureReason: reason });
  }

  // ── internals ──
  private async createPayout(tx: Tx, vendorId: string, actor: AuthUser, amountMinor: bigint | undefined, batchId: string | null) {
    // Serialise payout creation per vendor so two requests can't both spend the same balance.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`payout:${vendorId}`}))`;
    const vendor = await tx.vendor.findUniqueOrThrow({ where: { id: vendorId }, select: { status: true } });
    if (vendor.status !== 'ACTIVE' && vendor.status !== 'APPROVED') throw AppError.rule(`Payouts are paused for vendors in status ${vendor.status}`);
    const bank = await tx.vendorBankAccount.findFirst({ where: { vendorId, isPrimary: true, deletedAt: null } });
    if (!bank || bank.status !== 'VERIFIED') throw AppError.rule('Add and verify a bank account first', [{ field: 'bank_account', issue: 'not_verified' }]);
    if (bank.coolingUntil && bank.coolingUntil > new Date()) throw AppError.rule(`Bank account recently changed; payouts resume after ${bank.coolingUntil.toISOString()}`);
    if ((await tx.payout.count({ where: { vendorId, status: { in: OPEN } } })) > 0) throw AppError.conflict('IN_USE', 'A payout is already in progress');

    const { items, availableMinor } = await this.available(tx, vendorId);
    const amount = amountMinor ?? availableMinor;
    if (amount < BigInt(BUSINESS_DEFAULTS.payoutMinMinor)) throw AppError.rule(`Minimum payout is ${money(BUSINESS_DEFAULTS.payoutMinMinor)!.formatted}; available ${money(availableMinor)!.formatted}`);
    if (amount > availableMinor) throw AppError.rule(`Only ${money(availableMinor)!.formatted} is available`, [{ field: 'amount_minor', issue: 'gt_available' }]);

    const allocation = allocatePayout(items, amount);
    const p = await tx.payout.create({
      data: {
        vendorId,
        batchId,
        amountMinor: amount,
        bankAccountId: bank.id,
        requestedBy: actor.userId,
        items: { create: allocation.map((a) => ({ bookingId: a.bookingId, amountMinor: a.amountMinor })) },
      },
    });
    await tx.outboxEvent.create({ data: { aggregate: 'vendor', aggregateId: vendorId, eventType: 'payout.requested', payload: { payout_id: p.id, amount_minor: Number(amount) } } });
    await this.audit.record(actor, 'payout.request', 'payout', p.id, { after: { amount_minor: Number(amount), items: allocation.length } }, tx);
    return payoutView(p);
  }

  private async available(db: Tx | PrismaService, vendorId: string) {
    const rows = await this.balances(db, vendorId);
    // Amounts already in open payouts are reserved, per booking.
    const reserved = await db.payoutItem.groupBy({ by: ['bookingId'], where: { payout: { vendorId, status: { in: OPEN } } }, _sum: { amountMinor: true } });
    const adjusted = rows.map((r) => {
      const res = reserved.find((x) => x.bookingId === r.bookingId)?._sum.amountMinor ?? 0n;
      return { ...r, debits: r.debits + res };
    });
    return availableForPayout(adjusted, 0n);
  }

  private async balances(db: Tx | PrismaService, vendorId: string): Promise<BookingBalance[]> {
    const rows = await db.$queryRaw<Array<{ booking_id: string; status: string; eligible: bigint | null; pending: bigint | null; debits: bigint | null }>>`
      SELECT e.booking_id, b.status,
             SUM(CASE WHEN e.direction = 'C' AND (e.eligible_at IS NULL OR e.eligible_at <= now()) THEN e.amount_minor ELSE 0 END)::bigint AS eligible,
             SUM(CASE WHEN e.direction = 'C' AND e.eligible_at > now() THEN e.amount_minor ELSE 0 END)::bigint AS pending,
             SUM(CASE WHEN e.direction = 'D' THEN e.amount_minor ELSE 0 END)::bigint AS debits
        FROM ledger_entries e
        JOIN ledger_accounts a ON a.id = e.account_id
        JOIN bookings b ON b.id = e.booking_id
       WHERE a.key = ${ACCOUNTS.vendorPayable(vendorId).key}
       GROUP BY e.booking_id, b.status, b.created_at
       ORDER BY b.created_at`;
    return rows.map((r) => ({ bookingId: r.booking_id, status: r.status, eligibleCredits: BigInt(r.eligible ?? 0), pendingCredits: BigInt(r.pending ?? 0), debits: BigInt(r.debits ?? 0) }));
  }

  private async openPayoutTotal(db: Tx | PrismaService, vendorId: string) {
    const agg = await db.payout.aggregate({ where: { vendorId, status: { in: OPEN } }, _sum: { amountMinor: true } });
    return agg._sum.amountMinor ?? 0n;
  }

  private async lockPayout(tx: Tx, id: string) {
    const [p] = await tx.$queryRaw<Array<{ id: string; status: PayoutStatus; vendor_id: string; amount_minor: bigint; approved_by: string | null }>>`
      SELECT id, status, vendor_id, amount_minor, approved_by FROM payouts WHERE id = ${id}::uuid FOR UPDATE`;
    if (!p) throw AppError.notFound('Payout');
    return p;
  }

  private async transition(actor: AuthUser, id: string, from: PayoutStatus[], to: PayoutStatus, action: string, extra: Prisma.PayoutUpdateInput) {
    return this.prisma.$transaction(async (tx) => {
      const p = await this.lockPayout(tx, id);
      if (!from.includes(p.status)) throw AppError.conflict('INVALID_STATE_TRANSITION', `Payout is ${p.status}`);
      await tx.payout.update({ where: { id }, data: { status: to, ...extra } });
      await tx.outboxEvent.create({ data: { aggregate: 'vendor', aggregateId: p.vendor_id, eventType: action, payload: { payout_id: id, from: p.status, to } } });
      await this.audit.record(actor, action, 'payout', id, { before: { status: p.status }, after: { status: to } }, tx);
      return { id, status: to };
    });
  }
}

function payoutView(p: { id: string; amountMinor: bigint; status: PayoutStatus; utr: string | null; createdAt: Date; paidAt: Date | null; failureReason: string | null; batchId: string | null }) {
  return { id: p.id, amount: money(p.amountMinor), status: p.status, utr: p.utr, batch_id: p.batchId, requested_at: p.createdAt, paid_at: p.paidAt, note: p.failureReason };
}
