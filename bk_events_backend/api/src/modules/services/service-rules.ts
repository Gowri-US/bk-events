import { HttpStatus } from '@nestjs/common';
import { AppError, type ErrorDetail } from '../../common/errors/app-error.js';
import type { ServiceStatus } from '../../generated/prisma/enums.js';

/**
 * Service listing lifecycle (docs/02 FR-SVC-03, docs/05 C5):
 * DRAFT/REJECTED → PENDING_REVIEW → PUBLISHED | REJECTED; PUBLISHED ↔ INACTIVE; admin REMOVE is terminal for the vendor.
 */
export type ServiceAction = 'SUBMIT' | 'WITHDRAW' | 'APPROVE' | 'REJECT' | 'DEACTIVATE' | 'ACTIVATE' | 'HIDE' | 'REMOVE';

const TRANSITIONS: Record<ServiceAction, Partial<Record<ServiceStatus, ServiceStatus>>> = {
  SUBMIT: { DRAFT: 'PENDING_REVIEW', REJECTED: 'PENDING_REVIEW' },
  WITHDRAW: { PENDING_REVIEW: 'DRAFT' },
  APPROVE: { PENDING_REVIEW: 'PUBLISHED' },
  REJECT: { PENDING_REVIEW: 'REJECTED' },
  DEACTIVATE: { PUBLISHED: 'INACTIVE' },
  ACTIVATE: { INACTIVE: 'PUBLISHED' }, // only for listings approved before (checked by caller via published_at)
  HIDE: { PUBLISHED: 'INACTIVE' },
  REMOVE: { DRAFT: 'REMOVED', PENDING_REVIEW: 'REMOVED', PUBLISHED: 'REMOVED', INACTIVE: 'REMOVED', REJECTED: 'REMOVED' },
};

export function nextServiceStatus(from: ServiceStatus, action: ServiceAction): ServiceStatus {
  const to = TRANSITIONS[action][from];
  if (!to) throw new AppError('INVALID_STATE_TRANSITION', `Cannot ${action.toLowerCase()} a listing in status ${from}`, HttpStatus.CONFLICT);
  return to;
}

/** Statuses where the vendor can't edit at all (under review / removed by admin). */
export const LOCKED_FOR_VENDOR: ServiceStatus[] = ['PENDING_REVIEW', 'REMOVED'];

// ── Cancellation policy tiers (docs/07 §11.10) ──
export interface PolicyTier {
  min_days: number;
  refund_pct: number;
}

/**
 * Tiers sorted by min_days descending, refund % never increasing as the event gets closer,
 * and a final 0-day tier so every cancellation date is covered.
 */
export function validateTiers(tiers: PolicyTier[]): PolicyTier[] {
  const issues: ErrorDetail[] = [];
  const sorted = [...tiers].sort((a, b) => b.min_days - a.min_days);
  if (new Set(sorted.map((t) => t.min_days)).size !== sorted.length) issues.push({ field: 'tiers', issue: 'duplicate min_days' });
  if (sorted.at(-1)?.min_days !== 0) issues.push({ field: 'tiers', issue: 'needs a tier with min_days 0' });
  for (let i = 1; i < sorted.length; i++) {
    if (sorted[i].refund_pct > sorted[i - 1].refund_pct) {
      issues.push({ field: `tiers[${i}]`, issue: 'refund % cannot increase closer to the event' });
    }
  }
  if (issues.length) throw AppError.rule('Invalid cancellation tiers', issues);
  return sorted;
}

/** Refund % for a cancellation `daysBefore` the event (used by the booking engine). */
export function refundPctFor(tiers: PolicyTier[], daysBefore: number): number {
  const tier = [...tiers].sort((a, b) => b.min_days - a.min_days).find((t) => daysBefore >= t.min_days);
  return tier?.refund_pct ?? 0;
}
