# 01 – Executive Summary, Vision, BRD, Business Model

> Covers §19 items 1–3 and prompt §14. Tags: **[A]** = assumption, **[D]** = open business decision (see 00-INDEX register).

## 1. Executive Summary

**BK Events** is a multi-vendor marketplace where customers plan an *event* (wedding, birthday, corporate, religious…) and book every service it needs — venue, catering, decor, photo/video, sound/light, entertainment, travel, accommodation — from independent verified vendors, in one app, against one budget.

| Item | Decision |
|---|---|
| Launch market | Kerala (Trivandrum, Kochi, Kozhikode, Thrissur first) **[A]** |
| Apps | Customer app (Flutter), Vendor app (Flutter, one app for all categories), Admin web (Next.js) |
| Backend | NestJS modular monolith + PostgreSQL + Redis + BullMQ, Prisma |
| Payments | Razorpay (Orders + Payments + Refunds + Route for vendor settlement) |
| Core differentiator | *Event-centric* booking: many vendors → one event → one budget/checklist/timeline |
| Core technical risk | Correct availability across very different booking models; solved by a single booking engine with pluggable **availability strategies** |
| Revenue | Commission per booking (primary), vendor subscriptions + featured listings (Phase 2+) |
| MVP timeline | ~5–6 months with 2 Flutter, 2 NestJS, 1 Next.js, 1 QA, 1 designer (see 18-roadmap) |

## 2. Product Vision & Objectives

**Vision:** "Plan your whole event in one place, with prices you can trust and bookings that are guaranteed."

| Objective | KPI (12 months post-launch) **[A]** |
|---|---|
| Liquidity in launch cities | ≥ 300 active verified vendors, ≥ 60 auditoriums |
| Customer trust | ≥ 4.3 avg rating; dispute rate < 2% of bookings |
| Booking integrity | 0 double bookings (hard requirement) |
| Conversion | Search → booking request ≥ 4%; request → confirmed ≥ 50% |
| Multi-vendor events | ≥ 30% of events with ≥ 2 vendors booked |
| Vendor value | Vendor payout within T+3 days of service completion |
| Unit economics | Avg commission ≥ ₹4,000 per confirmed booking |

Non-goals for MVP: ticketing for public events, live streaming, B2B procurement, international payments.

## 3. Business Requirements Document (BRD)

### 3.1 Stakeholders
| Stakeholder | Interest |
|---|---|
| Customer (host) | Find trusted vendors, compare prices, secure dates, stay in budget |
| Vendor owner | Leads, calendar control, guaranteed advance, fast payouts |
| Vendor staff | See assigned jobs, update status |
| Platform ops | Verify vendors, resolve disputes, keep quality |
| Finance | Collect, reconcile, settle, comply with GST/TDS/TCS |
| Content/marketing | Banners, offers, featured slots |

### 3.2 Business Requirements
| ID | Requirement | Priority |
|---|---|---|
| BR-01 | Customers create events and attach all bookings to an event | MVP |
| BR-02 | Support ≥ 10 service categories, configurable by admin without code change | MVP |
| BR-03 | Each category has its own attributes, packages and availability model | MVP |
| BR-04 | A vendor account can own many services and many physical resources | MVP |
| BR-05 | No double booking under any concurrency | MVP |
| BR-06 | Vendor approval flow (request → accept → pay) and instant-book (optional per service) | MVP (request), P2 (instant) |
| BR-07 | Advance + balance payments, offline balance where vendor permits | MVP |
| BR-08 | Policy-driven cancellation and refunds | MVP |
| BR-09 | Platform commission per category/vendor, auto-calculated | MVP |
| BR-10 | Vendor payouts with statements | MVP (manual-trigger), P2 (auto Route) |
| BR-11 | Vendor KYC verification before listing goes live | MVP |
| BR-12 | Reviews only from completed bookings | MVP |
| BR-13 | Chat between customer and vendor per booking/enquiry | MVP (basic) |
| BR-14 | Notifications push/SMS/email; WhatsApp | MVP (push/SMS/email), P2 (WhatsApp) |
| BR-15 | English + Malayalam | MVP |
| BR-16 | Budget planner per event | MVP (simple), P3 (allocation analytics) |
| BR-17 | Guest list, RSVP, digital invitation, checklist, timeline | P3 |
| BR-18 | Admin RBAC with audit logs | MVP |
| BR-19 | Multi-city now, multi-country/currency-ready schema | MVP (schema) |

### 3.3 Business Rules (authoritative)
| ID | Rule |
|---|---|
| R-01 | A booking belongs to exactly one customer, one vendor, one service; optionally one event. |
| R-02 | A cart/checkout across multiple vendors creates **one booking per vendor** grouped by `checkout_group_id`. |
| R-03 | Availability is validated server-side at hold time and again inside the confirm transaction. |
| R-04 | Requests create a SOFT hold (non-blocking, 48h vendor SLA **[D]**); vendor accept creates a HARD hold for the 30 min payment window (instant-book: 15 min). See 07 §11.4. |
| R-05 | Vendor must respond to request within 48h else auto-expire, hold released, customer notified. |
| R-06 | Booking confirmed only after the required advance is captured (or vendor marks offline advance received, if allowed). |
| R-07 | Advance % defined per service (min 10%, default 25%) within admin bounds **[D]**. |
| R-08 | Balance due date = event date − N days (default 7) per service policy. |
| R-09 | Commission computed on taxable service value (excl. GST), snapshot stored on booking. |
| R-10 | Cancellation refund = policy tier at cancellation time; platform fee non-refundable unless vendor-caused **[D]**. |
| R-11 | Vendor-initiated cancellation of a confirmed booking ⇒ 100% refund to customer + vendor penalty **[D]**. |
| R-12 | Payout eligible = service completed + dispute window (48h) passed. |
| R-13 | Reviews allowed 0–60 days after completion, one per booking. |
| R-14 | Vendor contact details (phone) visible to customer only after confirmation; chat available before. |
| R-15 | Prices displayed tax-inclusive breakdown at checkout; GST shown separately. |
| R-16 | All money stored as integer minor units (paise) + currency code. |

### 3.4 Missing Business Decisions (must be closed before build) — also in 00-INDEX
1. Commission rates per category (proposal below).
2. Who is merchant-of-record: platform collects full amount (marketplace model, TCS 1% under GST §52 applies) — **recommended** — vs. vendor collects directly.
3. Customer platform/convenience fee: yes/no and amount.
4. Request SLA (48h proposed); requests do not block the calendar (proposed SOFT hold, see 07 §11.4) — confirm with venue owners.
5. Default cancellation tiers per category.
6. Vendor penalty for cancellation.
7. Offline payments allowed for advance or only balance (proposal: balance only).
8. Subscription pricing and launch free period.
9. Whether to list non-GST vendors (small caterers) — proposal: yes, flagged; TCS not applicable to unregistered suppliers but platform restrictions apply under GST law; **needs CA review**.

## 4. Business Model (prompt §14)

### 4.1 Revenue streams
| Stream | Phase | Mechanism |
|---|---|---|
| Booking commission | MVP | % of taxable service value per confirmed booking |
| Customer convenience fee | MVP (optional **[D]**) | Flat ₹99–₹299 per booking |
| Vendor subscription | P2 | Free / Silver ₹999/mo / Gold ₹2,499/mo: lower commission, more media, analytics |
| Featured listings | P2 | Pay per week per city+category slot (e.g. ₹1,500/week) |
| Premium profile | P2 | Verified-plus badge, video tour, priority support |
| Lead generation | P3 | Pay-per-qualified-enquiry for categories where booking happens offline (e.g. ₹150/lead) |
| Advertising | P3 | Banner placements sold to brands (jewellers, textile shops) |

### 4.2 Proposed commission rates **[D]**
| Category | Rate | Subscribed (Gold) |
|---|---|---|
| Auditorium | 6% | 4% |
| Catering | 5% | 3.5% |
| Photography/Videography | 10% | 8% |
| Decoration | 10% | 8% |
| Sound/Light/DJ/Anchor | 12% | 10% |
| Travel | 8% | 6% |
| Accommodation | 10% | 8% |
| Wedding planner | 8% | 6% |

Resolution order: `vendor_override → subscription_plan → category → platform_default`.

### 4.3 Worked example — Wedding, Trivandrum, 300 guests
Auditorium booking: hall rent ₹1,20,000 (taxable), GST 18% = ₹21,600, customer total ₹1,41,600.

| Line | Amount |
|---|---|
| Service value (taxable) | ₹1,20,000 |
| GST 18% (vendor's liability, collected by platform) | ₹21,600 |
| Convenience fee (customer) ₹199 + 18% GST | ₹234.82 → ₹235 |
| **Customer pays** | **₹1,41,835** |
| Advance 25% of ₹1,41,600 | ₹35,400 (+₹235 fee at first payment) |
| Balance due 7 days before event | ₹1,06,200 |
| Platform commission 6% × ₹1,20,000 | ₹7,200 |
| GST on commission 18% (platform invoices vendor) | ₹1,296 |
| TCS under GST 1% of net taxable supplies (0.5% CGST+0.5% SGST) | ₹1,200 |
| TDS u/s 194-O 0.1% of gross (rate as amended) **[A, CA check]** | ₹142 |
| Razorpay fee ~2% of collected (absorbed by platform **[D]**) | ~₹2,837 |
| **Net payout to vendor** = 1,41,600 − 7,200 − 1,296 − 1,200 − 142 | **₹1,31,762** |
| Platform gross margin = 7,200 + 199 − gateway 2,837 | ₹4,562 |

Catering example: Standard ₹400/person × 300 = ₹1,20,000; GST 5% (outdoor catering, no ITC) = ₹6,000; commission 5% = ₹6,000.

Event total (illustrative): Auditorium ₹1.42L + Catering ₹1.26L + Decor ₹60k + Photo ₹85k + Travel ₹25k = ₹4.38L vs budget ₹5L → 87.6% utilization.

### 4.4 Settlement & payout workflow
1. All customer payments collected into platform's Razorpay account (nodal/escrow by Razorpay).
2. On each capture → ledger entries: `customer_payment`, `vendor_payable`, `commission_receivable`, `tax_payable`.
3. Booking `COMPLETED` + 48h no dispute → payable becomes `eligible`.
4. Payout run (daily batch, BullMQ) → Razorpay Route transfer (P2) or RazorpayX/manual bank transfer (MVP) → `payouts` row → `SETTLED` on webhook.
5. Vendor statement: monthly PDF with bookings, gross, commission, GST on commission, TCS, TDS, net. TCS/TDS certificates provided quarterly.

### 4.5 Refund example
Customer cancels auditorium 45 days before event; policy: >30 days = 75% of paid amount refundable, ≤30 = 25%, ≤7 = 0.
Paid ₹35,400 advance → refund ₹26,550; retained ₹8,850 split: vendor gets ₹8,850 − commission 6% on retained taxable (₹7,500×6% = ₹450) etc. Convenience fee ₹235 non-refundable. Commission is recalculated on retained value, not original.
