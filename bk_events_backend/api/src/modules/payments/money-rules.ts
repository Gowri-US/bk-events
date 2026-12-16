import type { PaymentStatus } from '../../generated/prisma/enums.js';

/** booking.payment_status from money facts (docs/06 §10.1: money is orthogonal to fulfilment status). */
export function derivePaymentStatus(totalMinor: bigint, paidMinor: bigint, refundedMinor: bigint, refundPending: boolean): PaymentStatus {
  if (refundPending) return 'REFUND_PENDING';
  const net = paidMinor - refundedMinor;
  if (refundedMinor > 0n) return net > 0n ? 'PARTIALLY_REFUNDED' : 'REFUNDED';
  if (paidMinor === 0n) return 'UNPAID';
  return net >= totalMinor ? 'PAID' : 'PARTIALLY_PAID';
}

/**
 * Splits a captured amount into vendor share and platform fee (incl. its GST).
 * The whole platform fee is collected with the first payment (docs/13 §18.3).
 */
export function splitCapture(amountMinor: bigint, feeMinor: bigint, feeTaxMinor: bigint, feeAlreadyCollected: boolean) {
  const fee = feeAlreadyCollected ? 0n : feeMinor < amountMinor ? feeMinor : amountMinor;
  const feeTax = fee === 0n ? 0n : (feeTaxMinor * fee) / feeMinor;
  return { vendorMinor: amountMinor - fee, feeNetMinor: fee - feeTax, feeTaxMinor: feeTax };
}

/**
 * Allocate a refund across captured online payments, newest first (Razorpay refunds are per payment).
 * `refundable` = captured − already refunded/pending for that payment.
 */
export function allocateRefund(amountMinor: bigint, payments: Array<{ id: string; refundable: bigint; capturedAt: Date }>) {
  const out: Array<{ paymentId: string; amountMinor: bigint }> = [];
  let left = amountMinor;
  for (const p of [...payments].sort((a, b) => b.capturedAt.getTime() - a.capturedAt.getTime())) {
    if (left <= 0n) break;
    const take = p.refundable < left ? p.refundable : left;
    if (take > 0n) {
      out.push({ paymentId: p.id, amountMinor: take });
      left -= take;
    }
  }
  if (left > 0n) throw new Error(`Refund exceeds refundable online payments by ${left}`);
  return out;
}
