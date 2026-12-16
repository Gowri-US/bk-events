# 13 – Payment, Commission, Refund & Payout Architecture

> §19 item 18, §18 decisions 7–11. Numbers in INR; storage in paise. **Tax treatment must be validated by a CA [D].**

## 18.1 Model
- **Marketplace collect model** (recommended): platform collects 100% from customer via Razorpay, holds vendor share as liability, settles after service. Platform is an e-commerce operator ⇒ collects **TCS under GST §52** (1%) and deducts **TDS u/s 194-O** (0.1% from 1-Oct-2024 **[A]**).
- Alternative (vendor collects directly, platform invoices commission) rejected: no booking guarantee, can't enforce refunds, revenue leakage.

## 18.2 Payment flow (Razorpay Orders)
1. `POST /bookings/{id}/payments` → create `payments` row (PENDING) → Razorpay `orders.create({amount, currency, receipt: payment.id, notes:{booking_code}, partial_payment:false})` → store `gateway_order_id`.
2. App opens checkout; on success returns `razorpay_payment_id, order_id, signature`.
3. `POST /payments/{id}/verify` → verify `HMAC_SHA256(order_id|payment_id, key_secret)`; fetch payment from Razorpay API to confirm `captured` (auto-capture enabled) → `markCaptured`.
4. Webhook `payment.captured` → same `markCaptured` (idempotent).
5. `markCaptured(paymentId)` TX: lock payment `FOR UPDATE`; if already CAPTURED return; set CAPTURED; update booking `paid_minor`, `payment_status`; if booking AWAITING_PAYMENT and kind ADVANCE/FULL → convert HARD hold to CONFIRMED allocations → booking CONFIRMED; post ledger; outbox `booking.confirmed`, `payment.captured`.
6. Failed payment → `payment.failed` → payment FAILED; booking remains AWAITING_PAYMENT until hold expiry (user may retry; new order each retry).

Webhook processing: persist raw event in `payment_events` (unique `gateway_event_id`) → 200 immediately → worker processes; failures retried with backoff; dead-letter alert.

## 18.3 Partial payments (decision #8)
| Option | Behaviour |
|---|---|
| Advance | `advance_pct` of total (rounded up to ₹1) + full convenience fee; balance row with `due_at` |
| Full | single FULL payment |
| Balance | payable anytime after confirmation; reminders D-14…D-3 |
| Offline balance | Vendor records; `method_type=OFFLINE`; commission recovered from vendor payable |
`payment_status` derived after every capture/refund: `paid_minor = Σ captured − Σ refunded`.

## 18.4 Commission (decision #10)
Resolution: `vendor override → subscription plan discount → category default → platform default`, latest `valid_from ≤ booking.created_at`. Snapshot stored in `bookings.commission_snapshot = {rate_bps, base: "TAXABLE_SERVICE_VALUE", rule_id}`.

```
taxable_value = Σ booking_items(PACKAGE, ADDON, ADJUSTMENT) − vendor-funded discounts
commission    = round(taxable_value × rate_bps / 10000)          // platform-funded coupons do NOT reduce commission base
gst_on_comm   = commission × 18%
tcs           = taxable_value × 1%   (only GST-registered vendors)
tds_194O      = gross_amount × 0.1%
vendor_net    = gross_received_for_vendor − commission − gst_on_comm − tcs − tds
```
Commission is recognised **on completion** (revenue) and accrued at confirmation (receivable). On cancellation, commission is recalculated on the vendor-retained amount.

### Example A – Catering, Kochi, 500 guests, Premium ₹650/plate
| Item | ₹ |
|---|---|
| Food 500 × 650 | 3,25,000 |
| GST 5% | 16,250 |
| Customer total | 3,41,250 |
| Advance 30% | 1,02,375 |
| Commission 5% × 3,25,000 | 16,250 |
| GST on commission | 2,925 |
| TCS 1% | 3,250 |
| TDS 0.1% × 3,41,250 | 341 |
| **Vendor net** | **3,18,484** |

### Example B – Photography (vendor not GST-registered) ₹85,000, coupon ₹5,000 platform-funded
Customer pays ₹80,000 (+fee). Vendor gross ₹85,000 (platform funds coupon). Commission 10% = ₹8,500 + GST ₹1,530. TCS n/a. TDS 0.1% = ₹85. Vendor net = ₹74,885. Platform: 8,500 − 5,000 coupon − gateway ≈ ₹1,900 margin.

## 18.5 Ledger (double entry)
Accounts: `gateway_clearing` (asset), `vendor_payable:{id}` (liability), `platform_commission` (revenue), `gst_output` (liability), `tcs_payable`, `tds_payable` (liability), `platform_fee_revenue`, `gateway_fees` (expense), `coupon_expense`, `refunds_clearing`.

Capture of auditorium advance ₹35,635 (₹35,400 + fee ₹235):
| Dr/Cr | Account | ₹ |
|---|---|---|
| Dr | gateway_clearing | 35,635 |
| Cr | vendor_payable:lotus | 35,400 |
| Cr | platform_fee_revenue | 199 |
| Cr | gst_output | 36 |
At completion (commission on full ₹1,20,000):
| Dr | vendor_payable:lotus | 9,838 |
| Cr | platform_commission | 7,200 |
| Cr | gst_output | 1,296 |
| Cr | tcs_payable | 1,200 |
| Cr | tds_payable | 142 |
Payout: Dr vendor_payable / Cr gateway_clearing (or bank). Gateway settlement fees: Dr gateway_fees / Cr gateway_clearing (from settlement report). Nightly invariant: Σ per txn balanced; vendor_payable never negative without an `vendor_receivable` flag.

## 18.6 Refunds (decision #9)
1. Compute: `refundable_base = paid_minor − non_refundable_fee`; `refund = floor(base × tier_pct)` for customer cancel; 100% for vendor/platform fault; admin override bounded.
2. Allocate across captured payments newest-first (Razorpay refunds are per payment, partial allowed, within 180 days).
3. `refunds` rows PENDING → worker calls Razorpay `payments.refund(paymentId, {amount, speed:'normal', receipt: refund.id})` with `X-Razorpay-Idempotency`/receipt → PROCESSING → webhook `refund.processed` → PROCESSED (+ARN) → booking `payment_status` updated.
4. Ledger reversal: Dr vendor_payable (vendor share of refund) / Dr gst_output (tax portion) / Cr gateway_clearing; commission recomputed on retained amount.
5. Refund > ₹50,000 manual override requires FINANCE_ADMIN approval.
6. Offline-paid amounts: refund handled by vendor; platform records and may enforce via vendor payable.

Example: auditorium advance ₹35,400 paid, cancel 45 days before (75% tier) → refund ₹26,550; retained ₹8,850 (taxable ₹7,500 + GST ₹1,350); commission 6% × 7,500 = ₹450 (+GST ₹81); vendor gets ₹8,850 − 450 − 81 − TCS 75 − TDS 9 = ₹8,235. Fee ₹235 not refunded.

## 18.7 Payouts (decision #11)
| Phase | Mechanism |
|---|---|
| MVP | Daily job computes eligible balances (`eligible_at ≤ now`, booking COMPLETED, no open dispute) → payout batch → FINANCE_ADMIN approves → **RazorpayX Payouts** (IMPS/NEFT) or manual bank upload → mark PAID with UTR |
| P2 | **Razorpay Route**: vendor = linked account; transfers created on capture with `on_hold: true`, released (`on_hold_until`/patch) after completion+48h → automatic settlement by Razorpay; reduces ops effort |

Rules: minimum payout ₹500; payout only to VERIFIED primary bank; bank change → 24 h cooling; failed payout → re-queued after bank fix; statements monthly.

## 18.8 Invoicing
- Service invoice issued **on behalf of vendor** (vendor GSTIN, SAC, CGST/SGST or IGST by place of supply) — numbering per vendor series.
- Platform fee invoice to customer (platform GSTIN).
- Commission invoice to vendor monthly (platform → vendor, GST 18%).
- Credit notes on refunds.
- PDFs generated by worker (Puppeteer/`pdfmake`), stored private, served via signed URL.

## 18.9 Reconciliation
Daily: fetch Razorpay settlements & payments (`/settlements/recon/combined`) → match by `gateway_payment_id`/refund id → mark matched; mismatches (captured in Razorpay but not in DB = missed webhook → auto-repair via `markCaptured`; vice-versa → alert).

## 18.10 Vendor billing: commission or subscription

Plans run 1, 3 or 12 months and carry a feature list that is only text: the app does not enforce limits written there. Reminders before the end follow Push notifications, Settings.
- Each vendor has `billing_mode`: COMMISSION (default) or SUBSCRIPTION. A plan has a price, MONTHLY/YEARLY interval and its own `commission_bps` (0 = none), used for bookings while the plan is active.
- Subscription life: PENDING_PAYMENT → ACTIVE (paid) → EXPIRED, or CANCELLED before payment. Paid ONLINE (Razorpay order, verify + webhook) or CASH (admin "Set as paid"). Marking paid is idempotent. A renewal starts when the current period ends, so no days are lost.
- **Visibility:** customers see a vendor only if it is accepted and is on commission or has a paid, unexpired subscription (`vendor-visibility.ts`; checked in queries, so expiry needs no job). It applies to search, listing pages, availability, quotes, chat and RFQs. Existing bookings are not affected.
- Plan prices are treated as GST-inclusive (18% split out in the ledger) **[D, validate with CA]**.
- Daily reconciliation (§18.9) covers booking payments only; subscription payments are confirmed by verify and webhook.

## 18.11 Online payment switch
`platform_settings` key `payments.online_enabled`, admin Settings page. Cannot be turned on without Razorpay keys in the API `.env`; unset = on only when keys exist.
- **On:** flow of §18.2.
- **Off:** vendor acceptance (or instant booking) goes straight to CONFIRMED; no convenience fee, no coupons; the customer pays the vendor directly, and the platform's commission is listed as Due in the commission log until marked paid.
- A booking keeps the mode it was made in (`price_snapshot.breakdown.payment_offline`).
