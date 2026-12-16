import { HttpStatus } from '@nestjs/common';
import { AppError } from '../../common/errors/app-error.js';
import type { BookingStatus } from '../../generated/prisma/enums.js';

/** Booking events → transitions (docs/06 §10.1 state diagram). Money lives in payment_status, not here. */
export type BookingEvent =
  | 'SUBMIT' // DRAFT → request
  | 'SUBMIT_INSTANT' // DRAFT → awaiting payment
  | 'SUBMIT_DIRECT' // instant booking with online payment switched off: DRAFT → confirmed
  | 'VENDOR_ACCEPT_DIRECT' // acceptance with online payment switched off: request → confirmed
  | 'VENDOR_CREATE' // vendor's own offline/walk-in booking: DRAFT → confirmed (slot reserved at once)
  | 'VENDOR_ACCEPT'
  | 'VENDOR_REJECT'
  | 'REQUEST_EXPIRED'
  | 'PAYMENT_WINDOW_EXPIRED'
  | 'PAYMENT_CAPTURED'
  | 'CUSTOMER_CANCEL'
  | 'VENDOR_CANCEL'
  | 'ADMIN_CANCEL'
  | 'SLOT_TAKEN' // another booking confirmed the same slot
  | 'START'
  | 'COMPLETE'
  | 'RAISE_DISPUTE'
  | 'RESOLVE_DISPUTE'
  | 'RESOLVE_DISPUTE_CANCEL'
  | 'LATE_PAYMENT_RECOVERED' // paid after the hold expired, slot still free
  | 'LATE_PAYMENT_CONFLICT'; // paid after the hold expired, slot taken → auto refund

const T: Record<BookingEvent, Partial<Record<BookingStatus, BookingStatus>>> = {
  SUBMIT: { DRAFT: 'PENDING_VENDOR_APPROVAL' },
  SUBMIT_INSTANT: { DRAFT: 'AWAITING_PAYMENT' },
  VENDOR_CREATE: { DRAFT: 'CONFIRMED' },
  SUBMIT_DIRECT: { DRAFT: 'CONFIRMED' },
  VENDOR_ACCEPT_DIRECT: { PENDING_VENDOR_APPROVAL: 'CONFIRMED' },
  VENDOR_ACCEPT: { PENDING_VENDOR_APPROVAL: 'AWAITING_PAYMENT' },
  VENDOR_REJECT: { PENDING_VENDOR_APPROVAL: 'REJECTED' },
  REQUEST_EXPIRED: { PENDING_VENDOR_APPROVAL: 'EXPIRED' },
  PAYMENT_WINDOW_EXPIRED: { AWAITING_PAYMENT: 'EXPIRED' },
  PAYMENT_CAPTURED: { AWAITING_PAYMENT: 'CONFIRMED' },
  CUSTOMER_CANCEL: { PENDING_VENDOR_APPROVAL: 'CANCELLED', AWAITING_PAYMENT: 'CANCELLED', CONFIRMED: 'CANCELLED' },
  VENDOR_CANCEL: { AWAITING_PAYMENT: 'CANCELLED', CONFIRMED: 'CANCELLED' },
  ADMIN_CANCEL: { PENDING_VENDOR_APPROVAL: 'CANCELLED', AWAITING_PAYMENT: 'CANCELLED', CONFIRMED: 'CANCELLED', IN_PROGRESS: 'CANCELLED', DISPUTED: 'CANCELLED' },
  SLOT_TAKEN: { PENDING_VENDOR_APPROVAL: 'REJECTED' },
  START: { CONFIRMED: 'IN_PROGRESS' },
  COMPLETE: { IN_PROGRESS: 'COMPLETED', CONFIRMED: 'COMPLETED' },
  RAISE_DISPUTE: { IN_PROGRESS: 'DISPUTED', COMPLETED: 'DISPUTED' },
  RESOLVE_DISPUTE: { DISPUTED: 'COMPLETED' },
  RESOLVE_DISPUTE_CANCEL: { DISPUTED: 'CANCELLED' },
  LATE_PAYMENT_RECOVERED: { EXPIRED: 'CONFIRMED' },
  LATE_PAYMENT_CONFLICT: { EXPIRED: 'CANCELLED' },
};

export function nextBookingStatus(from: BookingStatus, event: BookingEvent): BookingStatus {
  const to = T[event][from];
  if (!to) {
    throw new AppError('INVALID_STATE_TRANSITION', `Cannot ${event.toLowerCase().replace(/_/g, ' ')} a booking that is ${from.toLowerCase().replace(/_/g, ' ')}`, HttpStatus.CONFLICT);
  }
  return to;
}

export const OPEN_STATUSES: BookingStatus[] = ['PENDING_VENDOR_APPROVAL', 'AWAITING_PAYMENT', 'CONFIRMED', 'IN_PROGRESS', 'DISPUTED'];

/** Customer list tabs (docs/14 C18). */
export const STATUS_GROUPS: Record<'requests' | 'upcoming' | 'past' | 'cancelled', BookingStatus[]> = {
  requests: ['PENDING_VENDOR_APPROVAL', 'AWAITING_PAYMENT'],
  upcoming: ['CONFIRMED', 'IN_PROGRESS'],
  past: ['COMPLETED', 'DISPUTED'],
  cancelled: ['CANCELLED', 'REJECTED', 'EXPIRED'],
};
