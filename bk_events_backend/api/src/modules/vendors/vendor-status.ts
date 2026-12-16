import { HttpStatus } from '@nestjs/common';
import { AppError } from '../../common/errors/app-error.js';
import type { VendorStatus } from '../../generated/prisma/enums.js';

/**
 * Vendor verification state machine (docs/06 §10.3, docs/04 B1):
 * DRAFT → PENDING → UNDER_REVIEW → APPROVED → ACTIVE; REJECTED → RESUBMITTED → UNDER_REVIEW; SUSPENDED ↔ APPROVED/ACTIVE.
 */
export type VendorAction = 'SUBMIT' | 'START_REVIEW' | 'APPROVE' | 'REJECT' | 'SUSPEND' | 'REACTIVATE' | 'ACTIVATE' | 'DEACTIVATE';

const TRANSITIONS: Record<VendorAction, Partial<Record<VendorStatus, VendorStatus>>> = {
  SUBMIT: { DRAFT: 'PENDING', REJECTED: 'RESUBMITTED' },
  START_REVIEW: { PENDING: 'UNDER_REVIEW', RESUBMITTED: 'UNDER_REVIEW' },
  APPROVE: { UNDER_REVIEW: 'APPROVED' },
  REJECT: { UNDER_REVIEW: 'REJECTED' },
  SUSPEND: { APPROVED: 'SUSPENDED', ACTIVE: 'SUSPENDED' },
  REACTIVATE: { SUSPENDED: 'APPROVED' }, // ACTIVE again once activation conditions hold
  ACTIVATE: { APPROVED: 'ACTIVE' }, // system: first published service + verified bank
  DEACTIVATE: { DRAFT: 'DEACTIVATED', PENDING: 'DEACTIVATED', REJECTED: 'DEACTIVATED', APPROVED: 'DEACTIVATED', ACTIVE: 'DEACTIVATED' },
};

export function nextVendorStatus(from: VendorStatus, action: VendorAction): VendorStatus {
  const to = TRANSITIONS[action][from];
  if (!to) {
    throw new AppError('INVALID_STATE_TRANSITION', `Cannot ${action.toLowerCase().replace('_', ' ')} a vendor in status ${from}`, HttpStatus.CONFLICT);
  }
  return to;
}

/** Vendor may edit KYC data only before/while being asked to fix it. */
export const KYC_EDITABLE: VendorStatus[] = ['DRAFT', 'REJECTED'];

/** Customers can see/book only these vendors. */
export const LISTABLE: VendorStatus[] = ['ACTIVE'];
