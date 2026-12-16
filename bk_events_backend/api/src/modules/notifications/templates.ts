import type { Locale } from '../../common/i18n.js';

export interface MessageText {
  title: string;
  body: string;
}

/**
 * Built-in templates (en + ml for customer-facing ones). Admins can override any template per channel/locale in
 * `notification_templates` (docs/05 C8); SMS additionally needs a DLT `provider_template_id`.
 * Variables: {{code}} {{service}} {{vendor}} {{customer}} {{date}} {{amount}} {{reason}} {{status}} {{pay_by}}.
 */
export const DEFAULT_TEMPLATES: Record<string, Partial<Record<Locale, MessageText>> & { en: MessageText }> = {
  'booking.request.vendor': { en: { title: 'New booking request', body: '{{customer}} requested {{service}} on {{date}} ({{code}}). Respond by {{respond_by}}.' } },
  'booking.request.customer': {
    en: { title: 'Request sent', body: 'Your request for {{service}} on {{date}} was sent to {{vendor}}. They usually reply within 48 hours.' },
    ml: { title: 'അഭ്യർത്ഥന അയച്ചു', body: '{{date}}-ലെ {{service}} ബുക്കിംഗ് അഭ്യർത്ഥന {{vendor}}-ന് അയച്ചു.' },
  },
  'booking.instant.customer': {
    en: { title: 'Complete your payment', body: '{{service}} on {{date}} is held for you until {{pay_by}}. Pay the advance to confirm.' },
    ml: { title: 'പേയ്‌മെന്റ് പൂർത്തിയാക്കുക', body: '{{date}}-ലെ {{service}} {{pay_by}} വരെ നിങ്ങൾക്കായി മാറ്റിവച്ചിരിക്കുന്നു.' },
  },
  'booking.accepted.customer': {
    en: { title: 'Request accepted — pay to confirm', body: '{{vendor}} accepted {{code}}. Pay {{amount}} by {{pay_by}} to confirm {{service}} on {{date}}.' },
    ml: { title: 'അഭ്യർത്ഥന സ്വീകരിച്ചു', body: '{{vendor}} {{code}} സ്വീകരിച്ചു. സ്ഥിരീകരിക്കാൻ {{pay_by}}-നകം {{amount}} അടയ്ക്കുക.' },
  },
  'booking.confirmed_direct.customer': {
    en: { title: 'Booking confirmed', body: '{{vendor}} confirmed {{service}} on {{date}} ({{code}}). Pay the vendor directly.' },
    ml: { title: 'ബുക്കിംഗ് സ്ഥിരീകരിച്ചു', body: '{{date}}-ലെ {{service}} {{vendor}} സ്ഥിരീകരിച്ചു ({{code}}). പണം നേരിട്ട് വെണ്ടർക്ക് നൽകുക.' },
  },
  'booking.confirmed_direct.vendor': { en: { title: 'New confirmed booking', body: '{{customer}} booked {{service}} on {{date}} ({{code}}). Collect the payment directly.' } },
  'subscription.activated.vendor': { en: { title: 'Subscription active', body: 'Your {{plan}} plan is active until {{date}}. Customers can see your listings.' } },
  'subscription.expiring.vendor': { en: { title: 'Subscription ends soon', body: 'Your {{plan}} plan ends on {{date}}. Renew to keep your listings visible.' } },
  'subscription.expired.vendor': { en: { title: 'Subscription expired', body: 'Your {{plan}} plan ended on {{date}}. Customers cannot see your listings until you renew.' } },
  'booking.rejected.customer': {
    en: { title: 'Request not accepted', body: '{{vendor}} can’t take {{code}} ({{reason}}). Explore similar options for {{date}}.' },
    ml: { title: 'അഭ്യർത്ഥന സ്വീകരിച്ചില്ല', body: '{{vendor}}-ന് {{code}} സ്വീകരിക്കാൻ കഴിയില്ല. {{date}}-ന് മറ്റ് ഓപ്ഷനുകൾ നോക്കൂ.' },
  },
  'rfq.new.vendor': { en: { title: 'New quote request', body: '{{customer}} wants a quote for {{category}} on {{date}}. Reply with your quote in the app.' } },
  'rfq.quoted.customer': {
    en: { title: 'You have a quote', body: '{{vendor}} quoted {{amount}} (before GST and fees) for {{category}} on {{date}}.' },
    ml: { title: 'നിങ്ങൾക്ക് ഒരു ക്വോട്ട് ലഭിച്ചു', body: '{{date}}-ലെ {{category}}-ന് {{vendor}} {{amount}} ക്വോട്ട് ചെയ്തു.' },
  },
  'rfq.declined.customer': { en: { title: 'Vendor declined your request', body: '{{vendor}} can’t quote for {{category}} on {{date}}.' } },
  'rfq.accepted.vendor': { en: { title: 'Quote accepted', body: '{{customer}} accepted your quote for {{date}}. The booking confirms once they pay the advance.' } },
  'booking.slot_taken.customer': {
    en: { title: 'Slot no longer available', body: '{{service}} on {{date}} was booked by someone else. Your request {{code}} was closed.' },
    ml: { title: 'സ്ലോട്ട് ലഭ്യമല്ല', body: '{{date}}-ലെ {{service}} മറ്റൊരാൾ ബുക്ക് ചെയ്തു.' },
  },
  'booking.request_expired.customer': { en: { title: 'Request expired', body: '{{vendor}} didn’t respond to {{code}} in time. Try another vendor for {{date}}.' } },
  'booking.request_expired.vendor': { en: { title: 'Request expired', body: 'You missed request {{code}} for {{date}}. Faster replies improve your ranking.' } },
  'booking.payment_expired.customer': { en: { title: 'Payment window closed', body: 'The hold on {{service}} for {{date}} ended ({{code}}). Request again if it’s still free.' } },
  'booking.payment_expired.vendor': { en: { title: 'Customer didn’t pay', body: '{{code}} for {{date}} was released after the payment window.' } },
  'booking.confirmed.customer': {
    en: { title: 'Booking confirmed 🎉', body: '{{service}} on {{date}} is confirmed ({{code}}). {{vendor}}’s contact details are in the app.' },
    ml: { title: 'ബുക്കിംഗ് സ്ഥിരീകരിച്ചു 🎉', body: '{{date}}-ലെ {{service}} സ്ഥിരീകരിച്ചു ({{code}}).' },
  },
  'booking.vendor_created.customer': {
    en: { title: 'Booking confirmed', body: '{{vendor}} booked {{service}} for you on {{date}} ({{code}}).' },
    ml: { title: 'ബുക്കിംഗ് സ്ഥിരീകരിച്ചു', body: '{{date}}-ന് {{vendor}} നിങ്ങൾക്കായി {{service}} ബുക്ക് ചെയ്തു ({{code}}).' },
  },
  'booking.vendor_created.vendor': { en: { title: 'Booking added', body: '{{code}}: {{service}} for {{customer}} on {{date}} is confirmed.' } },
  'booking.reminder.vendor': { en: { title: 'Upcoming booking {{when}}', body: '{{code}}: {{service}} for {{customer}} on {{date}}.' } },
  'booking.confirmed.vendor': { en: { title: 'Booking confirmed', body: '{{code}}: {{customer}} paid for {{service}} on {{date}}.' } },
  'booking.late_conflict.customer': {
    en: { title: 'Payment refunded', body: 'Your payment for {{code}} arrived after the slot was taken. {{amount}} will be refunded in full.' },
    ml: { title: 'പണം തിരികെ നൽകും', body: '{{code}}-ന്റെ പേയ്‌മെന്റ് വൈകി. {{amount}} പൂർണ്ണമായി തിരികെ നൽകും.' },
  },
  'booking.cancelled_by_customer.vendor': { en: { title: 'Booking cancelled', body: '{{customer}} cancelled {{code}} for {{date}}. The slot is free again.' } },
  'booking.cancelled.customer': {
    en: { title: 'Booking cancelled', body: '{{code}} for {{date}} is cancelled. Any refund due will reach you in 5–7 working days.' },
    ml: { title: 'ബുക്കിംഗ് റദ്ദാക്കി', body: '{{code}} റദ്ദാക്കി. റീഫണ്ട് 5–7 പ്രവൃത്തി ദിവസത്തിനകം ലഭിക്കും.' },
  },
  'booking.cancelled_by_vendor.customer': {
    en: { title: 'Vendor cancelled your booking', body: '{{vendor}} cancelled {{code}} for {{date}}. You’ll get a full refund. Our team will help you find an alternative.' },
    ml: { title: 'വെണ്ടർ ബുക്കിംഗ് റദ്ദാക്കി', body: '{{vendor}} {{code}} റദ്ദാക്കി. മുഴുവൻ തുകയും തിരികെ ലഭിക്കും.' },
  },
  'booking.cancelled_by_admin.customer': { en: { title: 'Booking cancelled', body: '{{code}} was cancelled by BK Events support: {{reason}}.' } },
  'booking.cancelled_by_admin.vendor': { en: { title: 'Booking cancelled', body: '{{code}} was cancelled by BK Events support: {{reason}}.' } },
  'booking.completed.customer': {
    en: { title: 'How was {{vendor}}?', body: 'Rate {{service}} and help other families plan their events.' },
    ml: { title: '{{vendor}} എങ്ങനെ ഉണ്ടായിരുന്നു?', body: '{{service}} റേറ്റ് ചെയ്യൂ.' },
  },
  'payment.received.customer': {
    en: { title: 'Payment received', body: 'We received {{amount}} for {{code}}. Receipt is in the app.' },
    ml: { title: 'പേയ്‌മെന്റ് ലഭിച്ചു', body: '{{code}}-ന് {{amount}} ലഭിച്ചു.' },
  },
  'payment.received.vendor': { en: { title: 'Payment received', body: '{{customer}} paid {{amount}} for {{code}}.' } },
  'payment.offline.customer': { en: { title: 'Payment recorded', body: '{{vendor}} recorded {{amount}} paid directly for {{code}}.' } },
  'refund.processed.customer': {
    en: { title: 'Refund processed', body: '{{amount}} for {{code}} has been refunded. It may take 5–7 working days to show in your account.' },
    ml: { title: 'റീഫണ്ട് പൂർത്തിയായി', body: '{{code}}-ന്റെ {{amount}} തിരികെ നൽകി.' },
  },
  'alert.amount_mismatch': { en: { title: 'Payment amount mismatch', body: 'Captured amount differs from the order on {{code}}. Investigate before confirming.' } },
  'alert.reconciliation_mismatch': { en: { title: 'Reconciliation mismatches', body: 'The daily Razorpay reconciliation found payments that don’t match. Review them in Finance → Reconciliation.' } },
  'alert.refund_failed': { en: { title: 'Refund failed', body: 'Refund on {{code}} failed at the gateway. Arrange a manual transfer.' } },
  'alert.payout_requested': { en: { title: 'Payout requested', body: '{{vendor}} requested a payout of {{amount}}.' } },
  'alert.vendor_submitted': { en: { title: 'Vendor awaiting verification', body: '{{vendor}} submitted KYC for review.' } },
  'vendor.submitted.vendor': { en: { title: 'Submitted for verification', body: 'Thanks! We’ll review {{vendor}} within 2 working days.' } },
  'vendor.status.vendor': { en: { title: 'Account update', body: '{{vendor}} is now {{status}}. {{reason}}' } },
  'service.approved.vendor': { en: { title: 'Listing approved', body: '{{service}} is now live on BK Events.' } },
  'service.rejected.vendor': { en: { title: 'Listing needs changes', body: '{{service}} was not approved: {{reason}}' } },
  'service.hidden.vendor': { en: { title: 'Listing hidden', body: '{{service}} was hidden: {{reason}}' } },
  'service.removed.vendor': { en: { title: 'Listing removed', body: '{{service}} was removed: {{reason}}' } },
  'dispute.raised.vendor': { en: { title: 'Dispute raised on {{code}}', body: 'An issue was raised on {{code}} ({{reason}}). Payout for this booking is on hold while our team reviews it.' } },
  'dispute.raised.customer': { en: { title: 'We’re looking into it', body: 'Your issue with {{code}} is with our support team. We’ll reply within 24 hours.' }, ml: { title: 'ഞങ്ങൾ പരിശോധിക്കുന്നു', body: '{{code}}-നെക്കുറിച്ചുള്ള പരാതി സപ്പോർട്ട് ടീം പരിശോധിക്കുന്നു. 24 മണിക്കൂറിനകം മറുപടി നൽകും.' } },
  'alert.dispute_raised': { en: { title: 'New dispute: {{code}}', body: '{{reason}} — {{vendor}} / {{customer}}. First response due within 24 h.' } },
  'dispute.resolved.customer': { en: { title: 'Your issue is resolved', body: '{{code}}: {{reason}} {{amount}}' }, ml: { title: 'പരാതി പരിഹരിച്ചു', body: '{{code}}: {{reason}} {{amount}}' } },
  'dispute.resolved.vendor': { en: { title: 'Dispute resolved', body: '{{code}}: {{reason}}' } },
  'ticket.replied': { en: { title: 'Support replied ({{code}})', body: '{{subject}}: we’ve replied to your request.' }, ml: { title: 'സപ്പോർട്ട് മറുപടി നൽകി ({{code}})', body: '{{subject}}' } },
  'ticket.resolved': { en: { title: 'Request resolved ({{code}})', body: '{{subject}} is marked resolved. Reply within 7 days if you still need help.' } },
  'review.created.vendor': { en: { title: 'New {{rating}}★ review', body: '{{customer}} reviewed {{service}}. Reply to thank them or address concerns.' } },
  'alert.review_reported': { en: { title: 'Review reported', body: 'A review on {{service}} was reported: {{reason}}' } },
  'chat.message.vendor': { en: { title: '{{customer}}', body: '{{preview}}' } },
  'chat.message.customer': { en: { title: '{{vendor}}', body: '{{preview}}' }, ml: { title: '{{vendor}}', body: '{{preview}}' } },
  'payout.paid.vendor': { en: { title: 'Payout sent', body: '{{amount}} was transferred to your bank (UTR {{utr}}).' } },
  'payout.failed.vendor': { en: { title: 'Payout failed', body: 'Your payout of {{amount}} failed: {{reason}}. Please check your bank details.' } },
};

/** `{{var}}` substitution; unknown variables render empty and stray whitespace is tidied. */
export function render(text: string, vars: Record<string, string | undefined>): string {
  return text
    .replace(/\{\{\s*([a-z_]+)\s*\}\}/g, (_, k: string) => vars[k] ?? '')
    .replace(/\(\s*\)/g, '')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
}

export function defaultText(key: string, locale: Locale): MessageText | null {
  const t = DEFAULT_TEMPLATES[key];
  return t ? (t[locale] ?? t.en) : null;
}
