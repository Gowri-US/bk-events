import type { NotifChannel } from '../../generated/prisma/enums.js';
import type { NotifTopic } from '../users/notification-preferences.service.js';

/** Who receives an event. `vendor` = owner + active MANAGER/COORDINATOR staff. */
export type Audience = 'customer' | 'vendor' | 'vendor_owner' | 'finance_admins' | 'vendor_support_admins' | 'ops_admins' | 'ticket_opener';

export interface NotificationRule {
  audience: Audience;
  topic: NotifTopic;
  channels: NotifChannel[]; // IN_APP is always stored as the inbox entry
  template: string;
  /** false = don't store an inbox entry (chat: the conversation itself is the record). */
  inbox?: boolean;
}

const C = (template: string, channels: NotifChannel[], topic: NotifTopic = 'BOOKINGS'): NotificationRule => ({ audience: 'customer', topic, channels, template });
const V = (template: string, channels: NotifChannel[], topic: NotifTopic = 'BOOKINGS'): NotificationRule => ({ audience: 'vendor', topic, channels, template });
const VO = (template: string, channels: NotifChannel[], topic: NotifTopic = 'BOOKINGS'): NotificationRule => ({ audience: 'vendor_owner', topic, channels, template });
const FIN = (template: string): NotificationRule => ({ audience: 'finance_admins', topic: 'PAYMENTS', channels: ['IN_APP', 'EMAIL'], template });

/**
 * Outbox event → notifications (docs/06 §10, docs/14 C22). SMS only where a missed message costs money or a
 * booking (DLT templates are paid per message); promotions never come from here.
 */
export const RULES: Record<string, NotificationRule[]> = {
  // Requests & acceptance
  'booking.submit': [V('booking.request.vendor', ['IN_APP', 'PUSH', 'SMS']), C('booking.request.customer', ['IN_APP'])],
  'booking.submit_instant': [C('booking.instant.customer', ['IN_APP', 'PUSH'])],
  'booking.vendor_accept': [C('booking.accepted.customer', ['IN_APP', 'PUSH', 'SMS'])],
  // Online payment switched off: accepted = confirmed, the customer pays the vendor directly.
  'booking.vendor_accept_direct': [C('booking.confirmed_direct.customer', ['IN_APP', 'PUSH', 'SMS', 'EMAIL'])],
  'booking.submit_direct': [C('booking.confirmed_direct.customer', ['IN_APP', 'PUSH', 'SMS', 'EMAIL']), V('booking.confirmed_direct.vendor', ['IN_APP', 'PUSH', 'SMS'])],
  'booking.vendor_reject': [C('booking.rejected.customer', ['IN_APP', 'PUSH', 'EMAIL'])],
  // Quote requests (RFQ, docs/06 §10.4)
  'rfq.sent': [V('rfq.new.vendor', ['IN_APP', 'PUSH'])],
  'rfq.quoted': [C('rfq.quoted.customer', ['IN_APP', 'PUSH'])],
  'rfq.vendor_declined': [C('rfq.declined.customer', ['IN_APP'])],
  'rfq.quote_accepted': [V('rfq.accepted.vendor', ['IN_APP', 'PUSH', 'SMS'])],
  'booking.slot_taken': [C('booking.slot_taken.customer', ['IN_APP', 'PUSH'])],
  'booking.request_expired': [C('booking.request_expired.customer', ['IN_APP', 'PUSH']), V('booking.request_expired.vendor', ['IN_APP'])],
  'booking.payment_window_expired': [C('booking.payment_expired.customer', ['IN_APP', 'PUSH']), V('booking.payment_expired.vendor', ['IN_APP'])],
  // Confirmation
  'booking.payment_captured': [C('booking.confirmed.customer', ['IN_APP', 'PUSH', 'SMS', 'EMAIL']), V('booking.confirmed.vendor', ['IN_APP', 'PUSH', 'SMS'])],
  'booking.late_payment_recovered': [C('booking.confirmed.customer', ['IN_APP', 'PUSH', 'SMS', 'EMAIL']), V('booking.confirmed.vendor', ['IN_APP', 'PUSH', 'SMS'])],
  'booking.late_payment_conflict': [C('booking.late_conflict.customer', ['IN_APP', 'PUSH', 'SMS', 'EMAIL'])],
  // Cancellation & completion
  'booking.customer_cancel': [V('booking.cancelled_by_customer.vendor', ['IN_APP', 'PUSH']), C('booking.cancelled.customer', ['IN_APP', 'EMAIL'])],
  'booking.vendor_cancel': [C('booking.cancelled_by_vendor.customer', ['IN_APP', 'PUSH', 'SMS', 'EMAIL'])],
  'booking.admin_cancel': [C('booking.cancelled_by_admin.customer', ['IN_APP', 'PUSH', 'EMAIL']), V('booking.cancelled_by_admin.vendor', ['IN_APP', 'PUSH', 'EMAIL'])],
  // Vendor's own walk-in booking (confirmed at creation) and the D-2/D-1/day-of reminders (BookingRemindersService).
  'booking.vendor_create': [C('booking.vendor_created.customer', ['IN_APP', 'PUSH']), V('booking.vendor_created.vendor', ['IN_APP'])],
  'booking.reminder': [V('booking.reminder.vendor', ['IN_APP', 'PUSH'])],
  'booking.complete': [C('booking.completed.customer', ['IN_APP', 'PUSH'], 'REMINDERS')],
  // Money
  'payment.captured': [C('payment.received.customer', ['IN_APP', 'EMAIL'], 'PAYMENTS'), V('payment.received.vendor', ['IN_APP'], 'PAYMENTS')],
  'payment.offline_recorded': [C('payment.offline.customer', ['IN_APP', 'PUSH'], 'PAYMENTS')],
  'refund.processed': [C('refund.processed.customer', ['IN_APP', 'PUSH', 'EMAIL'], 'PAYMENTS')],
  'payment.amount_mismatch': [FIN('alert.amount_mismatch')],
  'refund.failed': [FIN('alert.refund_failed')],
  'reconciliation.mismatch': [FIN('alert.reconciliation_mismatch')],
  // Vendor subscription (docs/13 §18.10)
  'subscription.activated': [VO('subscription.activated.vendor', ['IN_APP', 'PUSH'], 'PAYMENTS')],
  'subscription.expiring': [VO('subscription.expiring.vendor', ['IN_APP', 'PUSH', 'SMS'], 'PAYMENTS')],
  'subscription.expired': [VO('subscription.expired.vendor', ['IN_APP', 'PUSH', 'SMS'], 'PAYMENTS')],
  // Vendor lifecycle
  'vendor.submitted': [VO('vendor.submitted.vendor', ['IN_APP'], 'BOOKINGS'), { audience: 'vendor_support_admins', topic: 'BOOKINGS', channels: ['IN_APP'], template: 'alert.vendor_submitted' }],
  'vendor.status_changed': [VO('vendor.status.vendor', ['IN_APP', 'PUSH', 'SMS', 'EMAIL'])],
  'service.approve': [VO('service.approved.vendor', ['IN_APP', 'PUSH'])],
  'service.reject': [VO('service.rejected.vendor', ['IN_APP', 'PUSH', 'EMAIL'])],
  'service.hide': [VO('service.hidden.vendor', ['IN_APP', 'PUSH', 'EMAIL'])],
  'service.remove': [VO('service.removed.vendor', ['IN_APP', 'PUSH', 'EMAIL'])],
  // Payouts
  'payout.paid': [VO('payout.paid.vendor', ['IN_APP', 'PUSH', 'SMS'], 'PAYMENTS')],
  'payout.failed': [VO('payout.failed.vendor', ['IN_APP', 'PUSH', 'EMAIL'], 'PAYMENTS')],
  'payout.requested': [FIN('alert.payout_requested')],
  // Support & disputes
  'dispute.raised': [V('dispute.raised.vendor', ['IN_APP', 'PUSH', 'EMAIL']), C('dispute.raised.customer', ['IN_APP', 'EMAIL']), { audience: 'ops_admins', topic: 'BOOKINGS', channels: ['IN_APP', 'EMAIL'], template: 'alert.dispute_raised' }],
  'dispute.resolved': [C('dispute.resolved.customer', ['IN_APP', 'PUSH', 'EMAIL']), V('dispute.resolved.vendor', ['IN_APP', 'PUSH', 'EMAIL'])],
  'ticket.replied': [{ audience: 'ticket_opener', topic: 'BOOKINGS', channels: ['IN_APP', 'PUSH', 'EMAIL'], template: 'ticket.replied' }],
  'ticket.resolved': [{ audience: 'ticket_opener', topic: 'BOOKINGS', channels: ['IN_APP', 'PUSH'], template: 'ticket.resolved' }],
  // Reviews & chat
  'review.created': [V('review.created.vendor', ['IN_APP', 'PUSH'])],
  'review.reported': [{ audience: 'vendor_support_admins', topic: 'BOOKINGS', channels: ['IN_APP'], template: 'alert.review_reported' }],
  'chat.message_to_vendor': [{ ...V('chat.message.vendor', ['PUSH'], 'CHAT'), inbox: false }],
  'chat.message_to_customer': [{ ...C('chat.message.customer', ['PUSH'], 'CHAT'), inbox: false }],
};

