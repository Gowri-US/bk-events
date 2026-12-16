import { Inject, Injectable } from '@nestjs/common';
import { ENV, type Env } from '../../config/env.js';
import { money, istMonthRange } from '../../common/business-defaults.js';
import { AppError } from '../../common/errors/app-error.js';
import { t } from '../../common/i18n.js';
import { PrismaService } from '../../infra/prisma/prisma.service.js';
import { StorageService } from '../../infra/storage/storage.service.js';
import type { Prisma } from '../../generated/prisma/client.js';
import type { InvoiceKind } from '../../generated/prisma/enums.js';
import { financialYear, formatNumber, splitGst, stateCode, stateOfGstin } from './gst.js';
import { renderInvoicePdf, renderReceiptPdf } from './pdf.js';

type Tx = Prisma.TransactionClient;

export interface Party {
  name: string;
  gstin?: string | null;
  address?: string | null;
  state_code?: string | null;
}

export interface InvoiceLine {
  description: string;
  sac: string | null;
  qty: number;
  taxable_minor: number;
  rate_bps: number;
  cgst_minor: number;
  sgst_minor: number;
  igst_minor: number;
  total_minor: number;
}

/** Stored in `invoices.totals`; also the input for PDF rendering. */
export interface InvoiceDoc {
  title: string; // "Tax Invoice" | "Bill of Supply" | "Credit Note"
  seller: Party;
  buyer: Party;
  place_of_supply: string;
  booking_code?: string;
  references?: string[];
  month?: string;
  lines: InvoiceLine[];
  taxable_minor: number;
  cgst_minor: number;
  sgst_minor: number;
  igst_minor: number;
  total_minor: number;
  notes?: string[];
  issued_on_behalf?: boolean;
}

/** Builds a line with the right CGST/SGST vs IGST split. */
export function line(description: string, sac: string | null, qty: number, taxable: bigint, rateBps: number, tax: bigint, supplierState: string, pos: string): InvoiceLine {
  const g = splitGst(tax, supplierState, pos);
  return {
    description, sac, qty, taxable_minor: Number(taxable), rate_bps: rateBps,
    cgst_minor: Number(g.cgst), sgst_minor: Number(g.sgst), igst_minor: Number(g.igst), total_minor: Number(taxable + tax),
  };
}

export function summarise(doc: Omit<InvoiceDoc, 'taxable_minor' | 'cgst_minor' | 'sgst_minor' | 'igst_minor' | 'total_minor'>): InvoiceDoc {
  const sum = (k: keyof InvoiceLine) => doc.lines.reduce((n, l) => n + (l[k] as number), 0);
  return { ...doc, taxable_minor: sum('taxable_minor'), cgst_minor: sum('cgst_minor'), sgst_minor: sum('sgst_minor'), igst_minor: sum('igst_minor'), total_minor: sum('total_minor') };
}

/**
 * Tax documents (docs/13 §18.8):
 *  - PLATFORM_FEE: platform → customer, at the first captured payment;
 *  - SERVICE_ON_BEHALF: vendor → customer, issued by the platform on the vendor's behalf at completion (time of supply)
 *    — "Bill of Supply" when the vendor isn't GST-registered;
 *  - COMMISSION_TO_VENDOR: platform → vendor, monthly;
 *  - CREDIT_NOTE: against any of the above when money is returned.
 * Rows (numbers, totals) are created inside the business transaction; PDFs render lazily on first download.
 */
@Injectable()
export class InvoicesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  private get platform(): Party {
    return { name: this.env.PLATFORM_LEGAL_NAME, gstin: this.env.PLATFORM_GSTIN ?? null, address: this.env.PLATFORM_ADDRESS, state_code: this.env.PLATFORM_STATE_CODE };
  }

  /** Gapless per series: the row lock on invoice_sequences is held until the surrounding transaction commits. */
  async nextNumber(tx: Tx, issuer: string, prefix: string, at: Date): Promise<string> {
    const fy = financialYear(at);
    const [row] = await tx.$queryRaw<Array<{ last: bigint }>>`
      INSERT INTO invoice_sequences (series, last) VALUES (${`${issuer}:${prefix}:${fy}`}, 1)
      ON CONFLICT (series) DO UPDATE SET last = invoice_sequences.last + 1
      RETURNING last`;
    return formatNumber(prefix, fy, row.last);
  }

  async issuePlatformFeeInTx(tx: Tx, bookingId: string) {
    if (await this.exists(tx, bookingId, 'PLATFORM_FEE')) return null;
    const b = await this.bookingParties(tx, bookingId);
    const fee = await tx.bookingItem.findFirst({ where: { bookingId, itemType: 'FEE' } });
    if (!fee || fee.amountMinor <= 0n) return null;
    const doc = summarise({
      title: 'Tax Invoice',
      seller: this.platform,
      buyer: b.customer,
      place_of_supply: b.pos,
      booking_code: b.code,
      lines: [line('Convenience fee — event booking platform', fee.sacCode ?? '998599', 1, fee.amountMinor, fee.taxRateBps, fee.taxMinor, this.env.PLATFORM_STATE_CODE, b.pos)],
    });
    return this.create(tx, 'PLATFORM', 'F', 'PLATFORM_FEE', doc, { bookingId, customerId: b.customerId });
  }

  async issueServiceInTx(tx: Tx, bookingId: string) {
    if (await this.exists(tx, bookingId, 'SERVICE_ON_BEHALF')) return null;
    const b = await this.bookingParties(tx, bookingId);
    const items = await tx.bookingItem.findMany({ where: { bookingId, itemType: { in: ['PACKAGE', 'ADDON', 'ADJUSTMENT'] } }, orderBy: { createdAt: 'asc' } });
    const registered = !!b.vendor.gstin;
    const supplierState = b.vendor.state_code ?? this.env.PLATFORM_STATE_CODE;
    const doc = summarise({
      title: registered ? 'Tax Invoice' : 'Bill of Supply',
      seller: b.vendor,
      buyer: b.customer,
      place_of_supply: b.pos,
      booking_code: b.code,
      issued_on_behalf: true,
      lines: items.map((i) => line(i.name, i.sacCode, Number(i.qty), i.amountMinor, registered ? i.taxRateBps : 0, registered ? i.taxMinor : 0n, supplierState, b.pos)),
      notes: [
        `Issued by ${this.env.PLATFORM_LEGAL_NAME} on behalf of ${b.vendor.name} (electronic commerce operator).`,
        ...(b.discountMinor > 0n ? [`Promotional discount of ${money(b.discountMinor)!.formatted} was funded by ${this.env.PLATFORM_LEGAL_NAME}; the supplier's value is unchanged.`] : []),
        ...(registered ? [] : ['Supplier not registered under GST; no tax charged.']),
      ],
    });
    return this.create(tx, b.vendorId, 'S', 'SERVICE_ON_BEHALF', doc, { bookingId, customerId: b.customerId, vendorId: b.vendorId });
  }

  /** Credit note for `amountMinor` (tax-inclusive) against an invoice of this booking; tax reversed pro-rata. */
  async creditNoteInTx(tx: Tx, bookingId: string, kind: 'PLATFORM_FEE' | 'SERVICE_ON_BEHALF', amountMinor: bigint, reason: string) {
    const original = await tx.invoice.findFirst({ where: { bookingId, kind } });
    if (!original || amountMinor <= 0n) return null;
    const o = original.totals as unknown as InvoiceDoc;
    const total = BigInt(o.total_minor);
    const amount = amountMinor > total ? total : amountMinor;
    const ratio = (x: number) => (BigInt(x) * amount) / total;
    const taxable = ratio(o.taxable_minor);
    const tax = amount - taxable;
    const supplierState = o.seller.state_code ?? this.env.PLATFORM_STATE_CODE;
    const doc = summarise({
      title: 'Credit Note',
      seller: o.seller,
      buyer: o.buyer,
      place_of_supply: o.place_of_supply,
      booking_code: o.booking_code,
      references: [`Against invoice ${original.number} dated ${original.issuedAt.toISOString().slice(0, 10)}`],
      issued_on_behalf: o.issued_on_behalf,
      lines: [line(`Refund — ${reason}`, o.lines[0]?.sac ?? null, 1, taxable, o.lines[0]?.rate_bps ?? 0, tax, supplierState, o.place_of_supply)],
    });
    return this.create(tx, original.issuer, 'CN', 'CREDIT_NOTE', doc, { bookingId, customerId: original.customerId, vendorId: original.vendorId, originalId: original.id });
  }

  /** Monthly commission invoices to vendors from settled snapshots (idempotent per vendor-month). */
  async issueCommissionInvoices(month: string) {
    if (!/^\d{4}-\d{2}$/.test(month)) throw AppError.rule('month must be YYYY-MM');
    const { from, to } = istMonthRange(month);
    if (to > new Date()) throw AppError.rule('Commission invoices are issued after the month ends');
    const rows = await this.prisma.$queryRaw<Array<{ vendor_id: string; commission: bigint | null; gst: bigint | null; bookings: bigint }>>`
      SELECT b.vendor_id, sum((b.commission_snapshot ->> 'commission_minor')::bigint) AS commission,
             sum((b.commission_snapshot ->> 'commission_gst_minor')::bigint) AS gst, count(*) AS bookings
        FROM bookings b
       WHERE b.commission_snapshot ? 'settled_at' AND NOT (b.commission_snapshot ? 'reversed_at')
         AND (b.commission_snapshot ->> 'settled_at')::timestamptz >= ${from} AND (b.commission_snapshot ->> 'settled_at')::timestamptz < ${to}
       GROUP BY b.vendor_id`;
    let issued = 0;
    for (const r of rows) {
      const commission = r.commission ?? 0n;
      if (commission <= 0n) continue;
      const done = await this.prisma.invoice.findFirst({ where: { kind: 'COMMISSION_TO_VENDOR', vendorId: r.vendor_id, totals: { path: ['month'], equals: month } } });
      if (done) continue;
      const v = await this.prisma.vendor.findUniqueOrThrow({ where: { id: r.vendor_id }, select: { businessName: true, gstin: true, address: true, city: { select: { state: true } } } });
      const pos = stateOfGstin(v.gstin) ?? stateCode(v.city?.state, this.env.PLATFORM_STATE_CODE);
      await this.prisma.$transaction(async (tx) => {
        const doc = summarise({
          title: 'Tax Invoice',
          seller: this.platform,
          buyer: { name: v.businessName, gstin: v.gstin, address: addressText(v.address), state_code: pos },
          place_of_supply: pos,
          month,
          lines: [line(`Marketplace commission — ${Number(r.bookings)} booking(s), ${month}`, '998599', 1, commission, 1800, r.gst ?? 0n, this.env.PLATFORM_STATE_CODE, pos)],
          notes: ['Already deducted from your payouts; no payment due.'],
        });
        await this.create(tx, 'PLATFORM', 'C', 'COMMISSION_TO_VENDOR', doc, { vendorId: r.vendor_id });
      });
      issued++;
    }
    return { month, vendors: rows.length, issued };
  }

  // ── Read / download ──
  async list(scope: { bookingId?: string; customerId?: string; vendorId?: string }) {
    const rows = await this.prisma.invoice.findMany({
      where: {
        ...(scope.bookingId && { bookingId: scope.bookingId }),
        ...(scope.customerId && { customerId: scope.customerId }),
        ...(scope.vendorId && { vendorId: scope.vendorId }),
        // vendors don't see platform-fee invoices (customer ↔ platform)
        ...(scope.vendorId && !scope.customerId && { kind: { not: 'PLATFORM_FEE' as InvoiceKind } }),
      },
      orderBy: { issuedAt: 'desc' },
      take: 200,
    });
    return rows.map((i) => {
      const d = i.totals as unknown as InvoiceDoc;
      return { id: i.id, number: i.number, kind: i.kind, title: d.title, issued_at: i.issuedAt, total: money(d.total_minor), booking_id: i.bookingId, month: d.month ?? null };
    });
  }

  /** Short-lived link; renders + stores the PDF on first request. Scope enforces who may read it. */

  /** Admin register: filter by kind, IST month, number/booking/vendor; paged, newest first; seller/buyer/tax split from the frozen doc. */
  async listForAdmin(q: { kind?: InvoiceKind; month?: string; number?: string; booking_id?: string; vendor_id?: string; page: number; page_size: number }) {
    let issuedAt: Prisma.DateTimeFilter | undefined;
    if (q.month) {
      const { from, to } = istMonthRange(q.month);
      issuedAt = { gte: from, lt: to };
    }
    const where: Prisma.InvoiceWhereInput = {
      ...(q.kind && { kind: q.kind }),
      ...(issuedAt && { issuedAt }),
      ...(q.number && { number: { contains: q.number.trim().toUpperCase() } }),
      ...(q.booking_id && { bookingId: q.booking_id }),
      ...(q.vendor_id && { vendorId: q.vendor_id }),
    };
    const [total, rows] = await Promise.all([
      this.prisma.invoice.count({ where }),
      this.prisma.invoice.findMany({ where, orderBy: { issuedAt: 'desc' }, skip: (q.page - 1) * q.page_size, take: q.page_size }),
    ]);
    return {
      data: rows.map((i) => {
        const d = i.totals as unknown as InvoiceDoc;
        return {
          id: i.id, number: i.number, kind: i.kind, title: d.title, issuer: i.issuer, issued_at: i.issuedAt,
          seller: d.seller?.name ?? null, buyer: d.buyer?.name ?? null, booking_id: i.bookingId, booking_code: d.booking_code ?? null, vendor_id: i.vendorId, month: d.month ?? null,
          taxable: money(d.taxable_minor), tax: money(d.cgst_minor + d.sgst_minor + d.igst_minor), total: money(d.total_minor), original_id: i.originalId,
        };
      }),
      page: { page: q.page, page_size: q.page_size, total },
    };
  }
  async pdfUrl(id: string, scope: { customerId?: string; vendorId?: string; admin?: boolean }) {
    const inv = await this.prisma.invoice.findUnique({ where: { id } });
    const allowed = inv && (scope.admin || (scope.customerId && inv.customerId === scope.customerId && inv.kind !== 'COMMISSION_TO_VENDOR') || (scope.vendorId && inv.vendorId === scope.vendorId && inv.kind !== 'PLATFORM_FEE'));
    if (!allowed) throw AppError.notFound('Invoice');
    let key = inv.pdfKey;
    if (!key) {
      key = `invoices/${inv.issuer === 'PLATFORM' ? 'platform' : inv.issuer}/${inv.number.replace(/\//g, '-')}.pdf`;
      const pdf = await renderInvoicePdf(inv.number, inv.issuedAt, inv.totals as unknown as InvoiceDoc);
      await this.storage.putObject('PRIVATE', key, pdf, 'application/pdf');
      await this.prisma.invoice.update({ where: { id }, data: { pdfKey: key } });
    }
    return { url: await this.storage.presignGet('PRIVATE', key, 300, `${inv.number.replace(/\//g, '-')}.pdf`), expires_in: 300 };
  }

  /** Payment receipt (not a tax document) — generated on demand. */
  async receiptUrl(paymentId: string, customerId: string) {
    const p = await this.prisma.payment.findFirst({
      where: { id: paymentId, status: 'CAPTURED', booking: { customerId } },
      include: { booking: { select: { code: true, service: { select: { title: true } }, vendor: { select: { businessName: true } }, customer: { select: { fullName: true } } } } },
    });
    if (!p) throw AppError.notFound('Payment');
    const key = `receipts/${p.id}.pdf`;
    const pdf = await renderReceiptPdf({
      receiptNo: `R-${p.id.slice(0, 8).toUpperCase()}`,
      date: p.capturedAt ?? p.createdAt,
      payer: p.booking.customer.fullName ?? 'Customer',
      bookingCode: p.booking.code,
      description: `${p.kind.toLowerCase()} payment — ${t(p.booking.service.title, 'en')} by ${p.booking.vendor.businessName}`,
      amountMinor: Number(p.amountMinor),
      method: `${p.methodType === 'OFFLINE' ? 'Paid to vendor' : 'Online'}${p.gatewayMethod ? ` (${p.gatewayMethod})` : ''}`,
      reference: p.gatewayPaymentId ?? p.id,
      issuer: this.env.PLATFORM_LEGAL_NAME,
    });
    await this.storage.putObject('PRIVATE', key, pdf, 'application/pdf');
    return { url: await this.storage.presignGet('PRIVATE', key, 300, `receipt-${p.booking.code}.pdf`), expires_in: 300 };
  }

  // ── internals ──
  private async create(tx: Tx, issuer: string, prefix: string, kind: InvoiceKind, doc: InvoiceDoc, refs: { bookingId?: string; customerId?: string | null; vendorId?: string | null; originalId?: string }) {
    const issuedAt = new Date();
    const number = await this.nextNumber(tx, issuer, prefix, issuedAt);
    return tx.invoice.create({
      data: { issuer, number, kind, issuedAt, totals: doc as unknown as Prisma.InputJsonValue, bookingId: refs.bookingId ?? null, customerId: refs.customerId ?? null, vendorId: refs.vendorId ?? null, originalId: refs.originalId ?? null },
    });
  }

  private async exists(tx: Tx, bookingId: string, kind: InvoiceKind) {
    return (await tx.invoice.count({ where: { bookingId, kind } })) > 0;
  }

  private async bookingParties(tx: Tx, bookingId: string) {
    const b = await tx.booking.findUniqueOrThrow({
      where: { id: bookingId },
      select: {
        code: true, customerId: true, vendorId: true, discountMinor: true, serviceAddress: true,
        customer: { select: { fullName: true } },
        vendor: { select: { businessName: true, gstin: true, address: true, city: { select: { state: true } } } },
        service: { select: { city: { select: { state: true } } } },
      },
    });
    const pos = stateCode(b.service.city.state, this.env.PLATFORM_STATE_CODE); // event location decides place of supply
    return {
      code: b.code,
      customerId: b.customerId,
      vendorId: b.vendorId,
      discountMinor: b.discountMinor,
      pos,
      customer: { name: b.customer.fullName ?? 'Customer', address: addressText(b.serviceAddress) } as Party,
      vendor: {
        name: b.vendor.businessName,
        gstin: b.vendor.gstin,
        address: addressText(b.vendor.address),
        state_code: stateOfGstin(b.vendor.gstin) ?? stateCode(b.vendor.city?.state, this.env.PLATFORM_STATE_CODE),
      } as Party,
    };
  }
}

function addressText(a: unknown): string | null {
  if (!a || typeof a !== 'object') return null;
  const o = a as Record<string, unknown>;
  return ['line1', 'line2', 'locality', 'city', 'postal_code'].map((k) => o[k]).filter((x) => typeof x === 'string' && x).join(', ') || null;
}
