import { Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { Prisma } from '../../generated/prisma/client.js';
import type { AccountType } from '../../generated/prisma/enums.js';

type Tx = Prisma.TransactionClient;

/** Chart of accounts (docs/13 §18.5). Vendor payables are one account per vendor. */
export const ACCOUNTS = {
  gatewayClearing: { key: 'gateway_clearing', type: 'ASSET' },
  platformFee: { key: 'platform_fee_revenue', type: 'REVENUE' },
  gstOutput: { key: 'gst_output', type: 'LIABILITY' },
  commission: { key: 'platform_commission', type: 'REVENUE' },
  couponExpense: { key: 'coupon_expense', type: 'EXPENSE' }, // platform-funded discounts
  gatewayFees: { key: 'gateway_fees', type: 'EXPENSE' }, // Razorpay MDR, net of GST
  gstInput: { key: 'gst_input_credit', type: 'ASSET' }, // GST charged by the gateway (input credit)
  cashCollected: { key: 'cash_collected', type: 'ASSET' }, // received outside the gateway (cash, bank transfer)
  subscriptionRevenue: { key: 'subscription_revenue', type: 'REVENUE' },
  penalty: { key: 'platform_penalty_revenue', type: 'REVENUE' },
  tcsPayable: { key: 'tcs_payable', type: 'LIABILITY' },
  tdsPayable: { key: 'tds_payable', type: 'LIABILITY' },
  vendorPayable: (vendorId: string) => ({ key: `vendor_payable:${vendorId}`, type: 'LIABILITY' as AccountType, vendorId }),
} as const;

export interface LedgerLine {
  account: { key: string; type: AccountType; vendorId?: string };
  direction: 'D' | 'C';
  amountMinor: bigint;
  memo: string;
}

export interface LedgerRefs {
  bookingId?: string;
  paymentId?: string;
  refundId?: string;
  payoutId?: string;
  eligibleAt?: Date | null;
}

/**
 * Double-entry ledger. Every post is one balanced transaction (Σ debits = Σ credits);
 * a deferred DB trigger re-checks at commit (prisma/sql/001_constraints.sql).
 */
@Injectable()
export class LedgerService {
  async post(tx: Tx, lines: LedgerLine[], refs: LedgerRefs, currency = 'INR'): Promise<string> {
    const nonZero = lines.filter((l) => l.amountMinor !== 0n);
    if (nonZero.some((l) => l.amountMinor < 0n)) throw new Error('Ledger amounts must be positive; flip the direction instead');
    const debit = nonZero.filter((l) => l.direction === 'D').reduce((n, l) => n + l.amountMinor, 0n);
    const credit = nonZero.filter((l) => l.direction === 'C').reduce((n, l) => n + l.amountMinor, 0n);
    if (debit !== credit) throw new Error(`Unbalanced ledger post: D ${debit} ≠ C ${credit}`);

    const txnId = randomUUID();
    for (const l of nonZero) {
      const account = await tx.ledgerAccount.upsert({
        where: { key: l.account.key },
        create: { key: l.account.key, type: l.account.type, vendorId: l.account.vendorId ?? null, currency },
        update: {},
        select: { id: true },
      });
      await tx.ledgerEntry.create({
        data: {
          txnId,
          accountId: account.id,
          bookingId: refs.bookingId ?? null,
          paymentId: refs.paymentId ?? null,
          refundId: refs.refundId ?? null,
          payoutId: refs.payoutId ?? null,
          direction: l.direction,
          amountMinor: l.amountMinor,
          currency,
          memo: l.memo.slice(0, 120),
          eligibleAt: refs.eligibleAt ?? null,
        },
      });
    }
    return txnId;
  }
}
