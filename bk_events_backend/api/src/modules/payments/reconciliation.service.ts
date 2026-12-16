import { Inject, Injectable, Logger, OnApplicationBootstrap, OnApplicationShutdown } from '@nestjs/common';
import { ENV, type Env } from '../../config/env.js';
import { money } from '../../common/business-defaults.js';
import { AppError } from '../../common/errors/app-error.js';
import { isUniqueViolation } from '../../common/errors/prisma-errors.js';
import { AuditService } from '../../infra/audit/audit.service.js';
import { PrismaService } from '../../infra/prisma/prisma.service.js';
import type { Prisma } from '../../generated/prisma/client.js';
import type { ReconStatus } from '../../generated/prisma/enums.js';
import type { AuthUser } from '../auth/auth.types.js';
import { PaymentGateway, type GatewayPayment } from './gateway/payment-gateway.js';
import { ACCOUNTS, LedgerService } from './ledger.service.js';
import { PaymentsService } from './payments.service.js';
import { RefundsService } from './refunds.service.js';

const IST_OFFSET_MS = 5.5 * 3_600_000;
const RUN_HOUR_IST = 6; // the gateway's settlement report for D is complete by the next morning

export interface ReconOutcome {
  kind: 'PAYMENT' | 'REFUND';
  gatewayEntityId: string;
  localId: string | null;
  status: ReconStatus;
  detail: Record<string, unknown>;
}

/**
 * Pure comparison of one gateway payment against our record (docs/13 §18.9).
 * `needsRepair` = captured at the gateway but our webhook never landed → re-run the idempotent capture.
 */
export function comparePayment(
  gw: Pick<GatewayPayment, 'id' | 'order_id' | 'amount' | 'status'> & { notes?: Record<string, string> | null },
  local: { id: string; status: string; amountMinor: bigint } | null,
): { status: ReconStatus; reason: string; needsRepair: boolean } | null {
  const capturedAtGateway = gw.status === 'captured' || gw.status === 'refunded';
  if (!local) {
    // Orders created by other integrations on the same Razorpay account aren't ours to reconcile.
    if (!gw.notes?.booking_code) return null;
    return { status: 'MISMATCH', reason: 'unknown_order', needsRepair: false };
  }
  if (capturedAtGateway && BigInt(gw.amount) !== local.amountMinor) return { status: 'MISMATCH', reason: 'amount_mismatch', needsRepair: false };
  if (capturedAtGateway && local.status !== 'CAPTURED') return { status: 'REPAIRED', reason: 'missed_capture', needsRepair: true };
  if (!capturedAtGateway && local.status === 'CAPTURED') return { status: 'MISMATCH', reason: 'captured_locally_not_at_gateway', needsRepair: false };
  if (capturedAtGateway) return { status: 'MATCHED', reason: 'ok', needsRepair: false };
  return null; // failed/created on both sides: nothing to reconcile
}

/** IST calendar day → UTC window. */
export function istDay(date: string): { from: Date; to: Date } {
  const from = new Date(`${date}T00:00:00+05:30`);
  return { from, to: new Date(from.getTime() + 86_400_000) };
}

export function istYesterday(now = new Date()): string {
  return new Date(now.getTime() + IST_OFFSET_MS - 86_400_000).toISOString().slice(0, 10);
}

/**
 * Daily gateway reconciliation (docs/13 §18.9, docs/05 C7):
 *  1. every gateway payment of the day vs our payments — repairs missed webhooks, flags mismatches;
 *  2. our captured payments missing at the gateway;
 *  3. refunds stuck in PROCESSING — re-fetched and finalised;
 *  4. settlement report — gateway fees + GST posted to the ledger once per entity.
 */
@Injectable()
export class ReconciliationService implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger(ReconciliationService.name);
  private timer?: NodeJS.Timeout;

  constructor(
    private readonly prisma: PrismaService,
    private readonly gateway: PaymentGateway,
    private readonly payments: PaymentsService,
    private readonly refunds: RefundsService,
    private readonly ledger: LedgerService,
    private readonly audit: AuditService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  onApplicationBootstrap(): void {
    if (this.env.NODE_ENV === 'test' || process.env.SWEEPER_ENABLED === 'false' || !this.env.RAZORPAY_KEY_ID) return;
    this.timer = setInterval(() => void this.tick(), 15 * 60_000);
    this.timer.unref();
  }

  onApplicationShutdown(): void {
    if (this.timer) clearInterval(this.timer);
  }

  /** Runs yesterday's reconciliation once, after 06:00 IST. */
  async tick(now = new Date()) {
    const istHour = new Date(now.getTime() + IST_OFFSET_MS).getUTCHours();
    if (istHour < RUN_HOUR_IST) return;
    const date = istYesterday(now);
    const done = await this.prisma.gatewayReconRun.findUnique({ where: { gateway_runDate: { gateway: this.gateway.name, runDate: new Date(`${date}T00:00:00Z`) } } });
    if (done?.status === 'DONE' || done?.status === 'RUNNING') return;
    await this.run(date).catch((e: Error) => this.logger.error(`reconciliation ${date} failed: ${e.message}`));
  }

  async run(date: string, force = false) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw AppError.rule('date must be YYYY-MM-DD');
    const runDate = new Date(`${date}T00:00:00Z`);
    const key = { gateway_runDate: { gateway: this.gateway.name, runDate } };
    const existing = await this.prisma.gatewayReconRun.findUnique({ where: key });
    if (existing?.status === 'RUNNING' && Date.now() - existing.startedAt.getTime() < 30 * 60_000) throw AppError.conflict('IN_USE', 'Reconciliation for this day is already running');
    if (existing?.status === 'DONE' && !force) return { date, status: 'DONE', summary: existing.summary };
    const run = await this.prisma.gatewayReconRun.upsert({
      where: key,
      create: { gateway: this.gateway.name, runDate, status: 'RUNNING' },
      update: { status: 'RUNNING', startedAt: new Date(), finishedAt: null, error: null },
    });

    try {
      const { from, to } = istDay(date);
      const summary: Record<string, number> = { MATCHED: 0, REPAIRED: 0, MISMATCH: 0, fees_posted: 0, fees_minor: 0 };
      const count = (s: string, n = 1) => (summary[s] = (summary[s] ?? 0) + n);

      // 1. Gateway payments of the day vs ours
      const gw = await this.gateway.listPayments(from, to);
      const orderIds = gw.map((p) => p.order_id).filter((x): x is string => !!x);
      const locals = await this.prisma.payment.findMany({ where: { gatewayOrderId: { in: orderIds } }, select: { id: true, status: true, amountMinor: true, gatewayOrderId: true } });
      for (const p of gw) {
        const local = locals.find((l) => l.gatewayOrderId === p.order_id) ?? null;
        const cmp = comparePayment(p as GatewayPayment & { notes?: Record<string, string> }, local);
        if (!cmp) continue;
        let status = cmp.status;
        const detail: Record<string, unknown> = { reason: cmp.reason, gateway_status: p.status, gateway_amount: p.amount, local_status: local?.status ?? null };
        if (cmp.needsRepair && local) {
          try {
            await this.payments.markCaptured(local.id, p);
          } catch (e) {
            status = 'MISMATCH';
            detail.repair_error = (e as Error).message;
          }
        }
        await this.record(runDate, { kind: 'PAYMENT', gatewayEntityId: p.id, localId: local?.id ?? null, status, detail });
        count(status);
      }

      // 2. Ours captured that day but unknown to the gateway
      const gwIds = new Set(gw.map((p) => p.id));
      const ours = await this.prisma.payment.findMany({ where: { methodType: 'ONLINE', status: 'CAPTURED', capturedAt: { gte: from, lt: to } }, select: { id: true, gatewayPaymentId: true } });
      for (const o of ours.filter((x) => x.gatewayPaymentId && !gwIds.has(x.gatewayPaymentId))) {
        // Captured late in the day for an order created the day before is normal; confirm directly.
        const g = await this.gateway.fetchPayment(o.gatewayPaymentId!).catch(() => null);
        const ok = g && (g.status === 'captured' || g.status === 'refunded');
        await this.record(runDate, { kind: 'PAYMENT', gatewayEntityId: o.gatewayPaymentId!, localId: o.id, status: ok ? 'MATCHED' : 'MISMATCH', detail: { reason: ok ? 'ok_prior_day_order' : 'missing_at_gateway', gateway_status: g?.status ?? null } });
        count(ok ? 'MATCHED' : 'MISMATCH');
      }

      // 3. Refunds stuck in PROCESSING
      const stuck = await this.prisma.refund.findMany({
        where: { status: 'PROCESSING', gatewayRefundId: { not: null }, createdAt: { lt: to } },
        select: { id: true, gatewayRefundId: true, payment: { select: { gatewayPaymentId: true } } },
      });
      for (const r of stuck) {
        if (!r.payment.gatewayPaymentId) continue;
        const g = await this.gateway.fetchRefund(r.payment.gatewayPaymentId, r.gatewayRefundId!).catch(() => null);
        if (!g || g.status === 'pending') continue;
        if (g.status === 'processed') await this.refunds.markProcessed({ refundId: r.id }, g.acquirer_data?.arn ?? null);
        else await this.refunds.markFailed({ refundId: r.id }, 'gateway reported failure (reconciliation)');
        await this.record(runDate, { kind: 'REFUND', gatewayEntityId: g.id, localId: r.id, status: 'REPAIRED', detail: { reason: `refund_${g.status}` } });
        count('REPAIRED');
      }

      // 4. Settlement fees → ledger (once per gateway entity)
      const [y, m, d] = date.split('-').map(Number);
      for (const e of await this.gateway.settlementReport(y, m, d)) {
        if (!e.fee || (e.type !== 'payment' && e.type !== 'refund')) continue;
        if (await this.postFee(runDate, e.entity_id, e.type, BigInt(e.fee), BigInt(e.tax ?? 0), e.settlement_id)) {
          count('fees_posted');
          count('fees_minor', e.fee);
        }
      }

      await this.prisma.gatewayReconRun.update({ where: { id: run.id }, data: { status: 'DONE', summary, finishedAt: new Date() } });
      if (summary.MISMATCH > 0) {
        await this.prisma.outboxEvent.create({ data: { aggregate: 'payment', aggregateId: run.id, eventType: 'reconciliation.mismatch', payload: { date, mismatches: summary.MISMATCH } } });
      }
      return { date, status: 'DONE', summary };
    } catch (e) {
      await this.prisma.gatewayReconRun.update({ where: { id: run.id }, data: { status: 'FAILED', error: (e as Error).message.slice(0, 1000), finishedAt: new Date() } });
      throw e;
    }
  }

  // ── Admin views ──
  async runs() {
    const rows = await this.prisma.gatewayReconRun.findMany({ orderBy: { runDate: 'desc' }, take: 60 });
    return rows.map((r) => ({ date: r.runDate.toISOString().slice(0, 10), status: r.status, summary: r.summary, error: r.error, started_at: r.startedAt, finished_at: r.finishedAt }));
  }

  async items(q: { status?: ReconStatus | 'ALL'; date?: string; page: number; page_size: number }) {
    const where: Prisma.GatewayReconItemWhereInput = {
      ...(q.status === 'ALL' ? {} : q.status ? { status: q.status } : { status: 'MISMATCH' }),
      ...(q.date && { runDate: new Date(`${q.date}T00:00:00Z`) }),
    };
    const [total, rows] = await Promise.all([
      this.prisma.gatewayReconItem.count({ where }),
      this.prisma.gatewayReconItem.findMany({ where, orderBy: { createdAt: 'desc' }, skip: (q.page - 1) * q.page_size, take: q.page_size }),
    ]);
    return {
      data: rows.map((i) => ({
        id: i.id, date: i.runDate.toISOString().slice(0, 10), kind: i.kind, gateway_entity_id: i.gatewayEntityId, local_id: i.localId,
        status: i.status, detail: i.detail, fee: money(i.feeMinor), resolved_at: i.resolvedAt,
      })),
      page: { page: q.page, page_size: q.page_size, total },
    };
  }

  async resolve(actor: AuthUser, id: string, note: string) {
    const item = await this.prisma.gatewayReconItem.findFirst({ where: { id, status: 'MISMATCH' }, select: { detail: true } });
    if (!item) throw AppError.notFound('Open mismatch');
    // Note kept on the item (shown in the admin list) as well as in the audit log.
    const detail = { ...(item.detail as Record<string, unknown> | null), resolution_note: note.trim() };
    const { count } = await this.prisma.gatewayReconItem.updateMany({
      where: { id, status: 'MISMATCH' },
      data: { status: 'RESOLVED', resolvedBy: actor.userId, resolvedAt: new Date(), detail: detail as Prisma.InputJsonValue },
    });
    if (!count) throw AppError.notFound('Open mismatch');
    await this.audit.record(actor, 'reconciliation.resolve', 'gateway_recon_item', id, { after: { note } });
    return { id, status: 'RESOLVED' };
  }

  // ── internals ──
  private async record(runDate: Date, o: ReconOutcome) {
    await this.prisma.gatewayReconItem.upsert({
      where: { kind_gatewayEntityId: { kind: o.kind, gatewayEntityId: o.gatewayEntityId } },
      create: { runDate, kind: o.kind, gatewayEntityId: o.gatewayEntityId, localId: o.localId, status: o.status, detail: o.detail as Prisma.InputJsonValue },
      // A resolved mismatch stays resolved unless something new is found.
      update: { runDate, localId: o.localId, detail: o.detail as Prisma.InputJsonValue, ...(o.status !== 'MATCHED' && { status: o.status }) },
    });
  }

  /** Inserting the SETTLEMENT_FEE item and posting the ledger in one transaction makes fees post exactly once. */
  private async postFee(runDate: Date, entityId: string, type: string, fee: bigint, tax: bigint, settlementId: string | null): Promise<boolean> {
    const local =
      type === 'payment'
        ? await this.prisma.payment.findUnique({ where: { gatewayPaymentId: entityId }, select: { id: true, bookingId: true } })
        : await this.prisma.refund.findUnique({ where: { gatewayRefundId: entityId }, select: { id: true, bookingId: true } });
    try {
      await this.prisma.$transaction(async (tx) => {
        await tx.gatewayReconItem.create({
          data: { runDate, kind: 'SETTLEMENT_FEE', gatewayEntityId: entityId, localId: local?.id ?? null, status: local ? 'MATCHED' : 'MISMATCH', feeMinor: fee, taxMinor: tax, settlementId, detail: { type } },
        });
        await this.ledger.post(
          tx,
          [
            { account: ACCOUNTS.gatewayFees, direction: 'D', amountMinor: fee - tax, memo: `gateway fee ${entityId}` },
            { account: ACCOUNTS.gstInput, direction: 'D', amountMinor: tax, memo: `GST on gateway fee ${entityId}` },
            { account: ACCOUNTS.gatewayClearing, direction: 'C', amountMinor: fee, memo: `gateway fee ${entityId}` },
          ],
          { bookingId: local?.bookingId, ...(type === 'payment' ? { paymentId: local?.id } : { refundId: local?.id }) },
        );
      });
      return true;
    } catch (e) {
      if (isUniqueViolation(e)) return false; // already posted on an earlier run
      throw e;
    }
  }
}
