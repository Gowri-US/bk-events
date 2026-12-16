import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { ENV, type Env } from '../../../config/env.js';
import { AppError } from '../../../common/errors/app-error.js';

export interface GatewayOrder {
  id: string;
  amount: number;
  currency: string;
  status: string;
}

export interface GatewayPayment {
  id: string;
  order_id: string | null;
  amount: number;
  currency: string;
  status: 'created' | 'authorized' | 'captured' | 'refunded' | 'failed';
  method: string | null;
  error_description?: string | null;
}

export interface GatewayRefund {
  id: string;
  payment_id: string;
  amount: number;
  status: 'pending' | 'processed' | 'failed';
  receipt?: string | null;
  acquirer_data?: { arn?: string | null } | null;
}

/** One line of the gateway's settlement report: what was settled to our bank and what fee/GST it kept. */
export interface SettlementEntry {
  entity_id: string; // pay_… / rfnd_…
  type: string; // payment | refund | adjustment | …
  amount: number; // paise
  fee: number; // paise (incl. tax)
  tax: number; // GST part of fee, paise
  settlement_id: string | null;
  settled_at: number | null; // unix seconds
}

/** Port so the domain never depends on Razorpay directly (docs/08 AD-15: Stripe later). */
export abstract class PaymentGateway {
  abstract readonly name: string;
  abstract get publicKeyId(): string | null;
  abstract createOrder(amountMinor: number, currency: string, receipt: string, notes: Record<string, string>, expireBy?: Date): Promise<GatewayOrder>;
  abstract fetchPayment(paymentId: string): Promise<GatewayPayment>;
  abstract listRefunds(paymentId: string): Promise<GatewayRefund[]>;
  abstract refund(paymentId: string, amountMinor: number, receipt: string): Promise<GatewayRefund>;
  abstract fetchRefund(paymentId: string, refundId: string): Promise<GatewayRefund>;
  /** Payments created in [from, to). */
  abstract listPayments(from: Date, to: Date): Promise<GatewayPayment[]>;
  /** Settlement report for one calendar day (gateway time zone). */
  abstract settlementReport(year: number, month: number, day: number): Promise<SettlementEntry[]>;
  abstract verifyCheckoutSignature(orderId: string, paymentId: string, signature: string): boolean;
  abstract verifyWebhookSignature(rawBody: Buffer, signature: string): boolean;
}

/** Razorpay REST v1 over fetch (Basic auth). No SDK dependency. */
@Injectable()
export class RazorpayGateway extends PaymentGateway {
  readonly name = 'RAZORPAY';

  constructor(@Inject(ENV) private readonly env: Env) {
    super();
  }

  get publicKeyId(): string | null {
    return this.env.RAZORPAY_KEY_ID ?? null;
  }

  createOrder(amountMinor: number, currency: string, receipt: string, notes: Record<string, string>, expireBy?: Date) {
    return this.call<GatewayOrder>('POST', '/orders', {
      amount: amountMinor,
      currency,
      receipt,
      notes,
      partial_payment: false,
      // Close the order shortly after our hold ends so late payments are rare (docs/07 §11.4).
      ...(expireBy && { expire_by: Math.floor(expireBy.getTime() / 1000) }),
    });
  }

  fetchPayment(paymentId: string) {
    return this.call<GatewayPayment>('GET', `/payments/${encodeURIComponent(paymentId)}`);
  }

  async listRefunds(paymentId: string) {
    const res = await this.call<{ items: GatewayRefund[] }>('GET', `/payments/${encodeURIComponent(paymentId)}/refunds?count=100`);
    return res.items ?? [];
  }

  refund(paymentId: string, amountMinor: number, receipt: string) {
    return this.call<GatewayRefund>('POST', `/payments/${encodeURIComponent(paymentId)}/refund`, { amount: amountMinor, speed: 'normal', receipt });
  }

  fetchRefund(paymentId: string, refundId: string) {
    return this.call<GatewayRefund>('GET', `/payments/${encodeURIComponent(paymentId)}/refunds/${encodeURIComponent(refundId)}`);
  }

  async listPayments(from: Date, to: Date) {
    const out: GatewayPayment[] = [];
    for (let skip = 0; skip < 10_000; skip += 100) {
      const fromSec = Math.floor(from.getTime() / 1000);
      const toSec = Math.floor(to.getTime() / 1000) - 1;
      const page = await this.call<{ items: GatewayPayment[] }>('GET', `/payments?from=${fromSec}&to=${toSec}&count=100&skip=${skip}`);
      out.push(...(page.items ?? []));
      if ((page.items ?? []).length < 100) break;
    }
    return out;
  }

  async settlementReport(year: number, month: number, day: number) {
    const out: SettlementEntry[] = [];
    for (let skip = 0; skip < 50_000; skip += 1000) {
      const page = await this.call<{ items: SettlementEntry[] }>('GET', `/settlements/recon/combined?year=${year}&month=${month}&day=${day}&count=1000&skip=${skip}`);
      out.push(...(page.items ?? []));
      if ((page.items ?? []).length < 1000) break;
    }
    return out;
  }

  verifyCheckoutSignature(orderId: string, paymentId: string, signature: string): boolean {
    const secret = this.env.RAZORPAY_KEY_SECRET;
    if (!secret) return false;
    return safeEqualHex(createHmac('sha256', secret).update(`${orderId}|${paymentId}`).digest('hex'), signature);
  }

  verifyWebhookSignature(rawBody: Buffer, signature: string): boolean {
    const secret = this.env.RAZORPAY_WEBHOOK_SECRET;
    if (!secret) return false;
    return safeEqualHex(createHmac('sha256', secret).update(rawBody).digest('hex'), signature);
  }

  private async call<T>(method: 'GET' | 'POST', path: string, body?: unknown): Promise<T> {
    const { RAZORPAY_KEY_ID: id, RAZORPAY_KEY_SECRET: secret } = this.env;
    if (!id || !secret) throw new AppError('INTERNAL', 'Online payments are not configured', HttpStatus.SERVICE_UNAVAILABLE);
    const res = await fetch(`${this.env.RAZORPAY_API_BASE}${path}`, {
      method,
      headers: { Authorization: `Basic ${Buffer.from(`${id}:${secret}`).toString('base64')}`, 'Content-Type': 'application/json' },
      ...(method === 'POST' && body !== undefined && { body: JSON.stringify(body) }),
      signal: AbortSignal.timeout(15_000),
    });
    const json = (await res.json().catch(() => ({}))) as { error?: { description?: string } } & T;
    if (!res.ok) {
      throw new AppError('GATEWAY_ERROR', json.error?.description ?? `Payment gateway error (${res.status})`, HttpStatus.BAD_GATEWAY);
    }
    return json;
  }
}

function safeEqualHex(expected: string, given: string): boolean {
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(given ?? '', 'utf8');
  return a.length === b.length && timingSafeEqual(a, b);
}
