# BK Events — Product Master Plan

Version 1.0 · 23 Nov 2026 · Status: draft for team review

This is the reference plan for turning BK Events from a working prototype into a production marketplace business. It lists every feature we could build, ranks them, and lays out a timeline: a 30-day public launch followed by a 12-month roadmap.

---

## 1. Vision

**BK Events is a "Swiggy for events".** Customers find, compare and book everything for an event — auditorium, catering, decoration, photography and more — in one app, with clear prices, real availability and safe payments. Vendors get bookings, a calendar, payments and a business dashboard without building their own website.

BK Events does not provide services itself. It runs the platform, holds the customer's payment until the event happens, and earns from vendors through **commission or subscription** (Section 3).

**What makes us different from listing sites (JustDial, WedMeGood, Sulekha):**

| Listing sites | BK Events |
|---|---|
| Show phone numbers, customer calls around | Real-time availability and instant price quote |
| No payment protection | Advance held by platform until the event, refund rules shown upfront |
| One vendor at a time | Plan the whole event: venue + food + decor + photos in one cart and one budget |
| Fake or unverified reviews | Reviews only from completed bookings; KYC-verified vendors |
| Vendor pays for leads that may not convert | Vendor pays only when booked (commission) or a flat fee (subscription) |

**Launch market:** Kerala (Kochi, Thiruvananthapuram, Kozhikode, Thrissur), then the rest of South India.

---

## 2. Users

| User | Main goal | Apps |
|---|---|---|
| **Customer** | Book a reliable venue and services for a date, within budget | Customer app (Android, iOS), customer website |
| **Vendor owner** | Get bookings, manage calendar, get paid on time | Vendor app, vendor web portal |
| **Vendor staff** (manager, coordinator, crew, accountant) | Run day-to-day bookings with limited access | Vendor app |
| **BK Events admin team** (operations, finance, support, marketing, super admin) | Approve vendors, keep quality high, resolve problems, grow revenue | Admin dashboard (web) |
| **Event planner / corporate buyer** (later) | Book many events, invoices for company | Customer app + business account |

**Categories at launch** (all configured by admin, never hard-coded): auditoriums and halls, catering, decoration, photography and videography, makeup and mehendi, DJ and sound/lights, event planners. Later: transport, rooms for guests, cakes, invitations, priests, entertainers, rentals (chairs, tents).

---

## 3. Revenue model

### 3.1 Admin chooses the billing model per vendor

Every vendor has exactly one **billing model** at a time, set by the admin:

| | **Commission** | **Subscription** |
|---|---|---|
| Vendor pays | % of each completed booking (e.g. 8–12%, per category) | Fixed fee monthly or yearly |
| Commission per booking | Full category rate | 0% (or a reduced rate defined in the plan) |
| Best for | New or small vendors, low risk for them | High-volume vendors (busy auditoriums, big caterers) |
| Platform earns | Grows with bookings | Predictable recurring revenue |
| Customer sees | No difference | No difference |

Rules:

1. **Default for new vendors:** Commission. Admin can switch to Subscription at approval or later.
2. **Admin screen:** Vendor detail → "Billing model" card → choose *Commission* (pick category default or a custom %) or *Subscription* (pick a plan, start date, trial days).
3. **Switching takes effect for new bookings only.** Each booking freezes the vendor's billing terms at the moment it is created (already how commission snapshots work). Existing bookings keep their old terms.
4. **Switch timing:** immediately, or "from next billing cycle" — the admin picks. Every change is audited with a reason.
5. **Subscription lapses** (payment failed and grace period of 7 days ends): vendor automatically falls back to Commission so they keep getting bookings. Admin is alerted. (Alternative: hide listings until paid — admin setting.)
6. **Vendors can request** a model change from the vendor app; admin approves.
7. **Minimum commission / caps** per category stay available (e.g. min ₹200, max ₹15,000 per booking).

### 3.2 Subscription plans (admin-managed)

Admin creates plans; suggested starting set:

| Plan | Price (example) | Commission | Includes |
|---|---|---|---|
| **Starter** | ₹999 / month | 4% | 3 listings, 20 photos each, standard ranking |
| **Growth** | ₹2,499 / month | 2% | 10 listings, video, priority ranking boost, analytics |
| **Pro** | ₹5,999 / month or ₹59,999 / year | 0% | Unlimited listings, featured badge 4 days/month, dedicated account manager, ad credits |

Plan settings: price, interval (monthly / quarterly / yearly), commission rate under the plan, limits (listings, photos, staff seats), perks (featured days, ad credits, ranking boost), trial days, GST applicable. Billing runs on **Razorpay Subscriptions** (auto-debit via UPI AutoPay, card or e-mandate), with a GST tax invoice every cycle.

### 3.3 Other revenue (later phases)

- **Convenience fee** charged to customer (already built, e.g. ₹199 + GST per booking).
- **Featured listings and sponsored search slots** (pay per day or per click).
- **Lead fee for quote-only categories** (e.g. ₹50 per quote request received) — optional.
- **Event-planning packages** sold by BK Events with partner vendors (bundles).
- **Customer membership** ("BK Plus": no convenience fee, priority support) — Phase 4.
- **Financing / EMI** via partners (commission from lender) — Phase 4.
- **Insurance for events** (weather / cancellation) via partners — Phase 4.

### 3.4 Money flow

1. Customer pays advance or full amount → Razorpay → **platform nodal/escrow account** (Razorpay Route).
2. Money is held until the event + 48-hour dispute window.
3. Payout to vendor = amount − commission (commission vendors) − GST on commission − TCS (1%, section 52 CGST) − TDS (section 194-O) − any penalties.
4. Subscription vendors: payout = amount − plan commission (often 0) − TCS/TDS. Subscription fee is billed separately.
5. Payouts weekly or on demand (admin setting), via Razorpay Route / RazorpayX to the verified bank account.

The double-entry ledger, TCS/TDS, GST invoices and payouts already exist in the backend. Subscription billing and the per-vendor billing-model switch are new work (Phase 1).

---

## 4. Where we are today

| Area | Status |
|---|---|
| Backend API (19 modules: booking engine with 6 booking types, quotes, payments ledger, payouts, GST invoices, refunds, RFQ, chat, reviews, disputes, support, notifications, audit log, admin RBAC) | Built, 281 automated tests |
| Admin dashboard | Built: vendors (add, accept/reject, block, edit, delete), customers, bookings (accept/reject, create for customer), listings, categories, payouts, invoices, reconciliation, coupons, commissions, reports, disputes, support, roles, dark mode, live notifications |
| Customer app (Flutter) | Built: login, home, search, service detail, booking per type, payment screen, bookings, events and budget, RFQ, chat, reviews, profile |
| Vendor app (Flutter) | Built: onboarding and KYC, listings, calendar, bookings, RFQ quotes, chat, staff, finance |
| Live payments, SMS OTP, email, push | **Not live** — test/console only |
| Hosting, domain, CI/CD, monitoring, backups | **Not set up** — runs on one laptop |
| Version control | **None** — highest risk item |
| Customer website, vendor web portal, SEO | **Not built** |
| Subscription billing | Tables exist, logic **not built** |
| Store listings (Play Store / App Store) | **Not started** |

The product logic is strong; what's missing is mostly **production infrastructure, live integrations, polish and go-to-market**.

---

## 5. Feature catalogue

Priority tags:
- **P0** — must have for the 30-day launch
- **P1** — months 2–3
- **P2** — months 4–6
- **P3** — months 7–12

✅ = already built (may still need polish).

### 5.1 Customer app (Android + iOS)

**Onboarding and account**
- ✅ Phone OTP login, email login, profile setup — P0 (make OTP live via MSG91)
- Google and Apple sign-in — P1
- ✅ City selection; auto-detect city from GPS — P1
- Language: English + Malayalam — P1; Tamil, Kannada, Hindi — P3
- Referral code at signup ("Give ₹500, get ₹500") — P1
- Account deletion and data export (DPDP Act) — ✅ delete / P1 export

**Discovery**
- ✅ Home: banners, categories, popular per category, recently viewed
- ✅ Search with filters (price, rating, date availability, guests, verified) and sort
- Search suggestions and spelling tolerance — ✅ basic / P1 better
- Map view of venues with distance — P1
- "Available on my date" as the first question on home — P0
- Collections ("Halls under ₹50k in Kochi", "Top wedding photographers") curated by admin — P1
- Personalised recommendations from history and event type — P2
- Compare up to 3 services side by side — ✅ API / P1 screen
- 360° venue tours and video — P2
- Vendor public profile page with all their services — P0 (backend endpoint missing)

**Service page**
- ✅ Gallery, packages, add-ons, policy, reviews, highlights
- Live price calculator (guests × menu × add-ons) — ✅ quote / P0 polish
- Catering menu builder (choose dishes per course, veg/non-veg) — P1
- Hall seating layout and capacity by style (theatre, banquet, round tables) — P2
- "Ask a question" chat before booking (contact details masked) — ✅
- Share listing to WhatsApp — P0
- Save to wishlist — ✅

**Booking and checkout**
- ✅ Booking per type: hall slot, day, rooms, team time-range, vehicle, quote-only (RFQ)
- ✅ Instant book vs request-to-book, 24-hour vendor reply, date hold while paying
- **Multi-vendor cart for one event** (hall + catering + decor in one checkout, one payment) — P1
- ✅ Coupons; wallet credits and referral credits — P1
- ✅ Advance + balance schedule, balance reminders
- Pay balance in instalments (2–3 parts before event) — P2
- EMI / pay later — P3
- ✅ Razorpay (UPI, cards, netbanking, wallets) — P0 go live
- GST invoice with company GSTIN for business customers — ✅ / P1 UI

**After booking**
- ✅ My bookings (upcoming, requests, past, cancelled), detail, timeline
- ✅ Cancel with refund preview; refund tracking
- ✅ Download receipts and invoices
- Reschedule request (vendor approves, fare difference) — P1
- Event-day checklist and vendor contact unlocked after confirmation — P1
- ✅ Report a problem (dispute); support tickets
- ✅ Reviews with photos and sub-ratings
- Re-book the same vendor / "Book again" — P1

**Event planning (our big differentiator)**
- ✅ My events with budget, linked bookings, expenses
- Event templates by type (wedding, birthday, house warming, corporate) with suggested categories and budget split — ✅ data / P1 UI
- Checklist and timeline ("4 months before: book hall") — P1
- Guest list, RSVP, digital invitations via WhatsApp — P2
- Share event plan with family (co-planners with roles) — P2
- AI event planner: "Wedding for 400 guests in Kochi, ₹6 lakh" → suggested bundle — P3

**Engagement**
- ✅ In-app notifications; push notifications (FCM) — P0 go live
- WhatsApp notifications (booking confirmations, reminders) — P1
- Email notifications (Brevo) — P0
- Offers and seasonal campaigns (wedding season, Onam) — P1
- Loyalty points — P3

### 5.2 Customer website (new) — P1, landing page P0

Many customers start on Google. A website brings free traffic.

- **P0:** Marketing landing page (what we do, how it works, download app, list your business), privacy policy, terms, refund policy, contact — required for Play Store, Razorpay and Google ads approvals.
- **P1:** SEO pages for every city × category ("Auditoriums in Kochi"), every listing and vendor, with server-side rendering, structured data (LocalBusiness, Review, Offer), sitemap; book on web with the same flows as the app.
- **P2:** Blog and planning guides ("Kerala wedding checklist"), price guides per city, inspiration galleries.

### 5.3 Vendor app and vendor web portal

**Onboarding**
- ✅ Register business, categories, KYC documents (PAN, GST, FSSAI for caterers, ID, bank proof), submit for approval
- Self-serve onboarding checklist with progress ("80% complete") — P0
- Penny-drop bank verification (Razorpay Fund Account Validation) — P0
- Admin-assisted onboarding (sales team fills the form for the vendor) — ✅ admin "Add vendor"
- Digital vendor agreement (e-sign / click-accept) — P0

**Listings**
- ✅ Create listings per category with attributes, packages, add-ons, photos, policy
- Photo/video upload with compression, cover selection, reorder — ✅ / P1 polish
- Listing quality score with tips ("add 5 more photos") — P1
- Seasonal / weekend / date-specific pricing — ✅ backend / P1 UI
- Catering menu library — ✅ backend / P1 UI

**Calendar and availability**
- ✅ Slots, resources, blocking dates
- Google Calendar two-way sync — P2
- Offline bookings entry (to block dates booked outside the app) — P1

**Bookings**
- ✅ Accept/reject requests within SLA, start, complete, cancel with penalty preview
- ✅ Record offline balance payments (cash/bank) with proof
- ✅ Assign staff to bookings
- Auto-accept rules (e.g. auto-accept weekday bookings) — P2
- Counter-offer on price — P2

**Money**
- ✅ Earnings, payouts, ledger, invoices, TDS/TCS statements
- **Billing model view**: shows Commission % or Subscription plan, renewal date, invoices — P0 (with Section 3)
- **Subscription purchase/upgrade in app** via Razorpay Subscriptions — P1 (P0: admin assigns, vendor pays by link)
- Instant payout (small fee) — P2

**Growth**
- Performance dashboard: views, enquiries, conversion, revenue, rating trend — P1
- Promote listing (buy featured days / sponsored slots) — P2
- Respond to reviews — ✅
- Offers and discounts by vendor (vendor-funded coupons) — P1

**Team**
- ✅ Staff with roles (manager, coordinator, crew, accountant)
- Multi-branch vendors (one owner, several halls/kitchens) — ✅ partly / P2

**Vendor web portal** (same features as app, larger screen, for halls and caterers who work from an office) — P1.

### 5.4 Admin dashboard

**Already built:** dashboard KPIs, vendors (add, approve/reject, block, edit, delete, documents, commission override), listings moderation, categories and attribute builder, bookings (accept/reject, create for customer, cancel with refund), customers (add, suspend, anonymise, platform used), payouts, invoices, reconciliation, coupons, commission rules, reports (tax, bookings CSV), disputes, support tickets, admin users and roles, dark mode, live alerts with sound.

**To add:**
- **Billing model per vendor** (Commission / Subscription switch, plan management, subscription invoices, failed-payment queue) — P0
- Subscription plans CRUD and revenue report (MRR, churn) — P0/P1
- Banners, collections and home page sections editor (CMS) — P0
- Notification template editor (email, SMS, WhatsApp, push) — P1
- Review moderation queue — P1
- Audit log viewer with filters — P1
- Vendor quality scorecard (response time, acceptance rate, cancellations, rating) with automatic warnings — P1
- Fraud and risk flags (repeat cancellations, fake reviews, multiple accounts on one device) — P2
- Sales CRM for vendor acquisition (lead → contacted → onboarded) — P2
- Payout batching and bank file export; GST return data (GSTR-1, GSTR-8) export — P1
- Platform settings page (fees, SLA hours, hold times, refund rules) without code changes — P1
- Role-based dashboards (finance sees money, ops sees queues) — P2
- Two-factor auth enforced for admins in production — P0 (switch on, already built)

### 5.5 Trust, safety and quality

- KYC verification and "Verified" badge — ✅
- Reviews only from completed bookings — ✅
- Phone/email masking in chat until booking is confirmed — ✅
- Payment held until event + dispute window — ✅
- Vendor penalties for late cancellation — ✅
- Customer protection promise ("If the vendor cancels, we find a replacement or refund 100%") — P1 (operations process + support playbook)
- Content moderation for photos and reviews (automatic + manual) — P1
- Rate limiting and brute-force protection on all logins — P0 (gap found in audit)
- Vendor background checks for high-value categories — P2

### 5.6 Platform and engineering (enterprise foundations)

**P0 — required for launch**
- Git repository, branching, code review, CI (tests, lint, type checks on every push)
- Cloud hosting in India (AWS Mumbai `ap-south-1` recommended): managed PostgreSQL with daily backups + point-in-time recovery, Redis, S3, CDN for images
- Separate **staging** and **production** environments, secrets in a secrets manager (not `.env` files)
- HTTPS, domain, persistent JWT signing keys (today they reset on every restart)
- Error tracking (Sentry) for backend, admin, both apps; uptime monitoring and alerts
- Background jobs moved to Redis/BullMQ queues (notifications, payouts, expiry sweeps)
- Live providers: Razorpay (payments, Route, Subscriptions), MSG91 (SMS with DLT templates), Brevo or SES (email), Firebase (push)
- Image pipeline: resize and convert to WebP, thumbnails
- Load test of booking and payment paths (target 200 bookings/minute)
- Security review: OWASP checklist, dependency scanning, penetration test of payment flows

**P1**
- Structured logs and dashboards (Grafana / CloudWatch), alerting on business metrics (failed payments, payout failures)
- Feature flags and remote config (turn features on per city)
- Analytics events (Mixpanel/PostHog or Firebase Analytics) on every key step of the funnel
- Search engine upgrade (OpenSearch/Meilisearch) for typo-tolerant, faster search
- WhatsApp Business API integration
- Automated database migrations in CI/CD, blue-green deploys with zero downtime
- In-app app-update prompts (force update for breaking changes)

**P2–P3**
- Multi-region readiness, read replicas
- Data warehouse (BigQuery/Redshift) for reporting and ML
- Public partner API (for planners, hotels)
- Disaster recovery drills (restore backups monthly)

### 5.7 Non-functional targets

| Area | Target |
|---|---|
| Availability | 99.9% monthly for API and payments |
| API speed | p95 < 300 ms for search and quotes |
| App start | < 2 s on mid-range Android |
| Data | Daily backups, point-in-time restore, recovery point ≤ 15 min |
| Security | OWASP ASVS L2, admin 2FA, all money actions idempotent and audited |
| Compliance | DPDP Act 2023 (consent, data deletion), GST e-commerce operator rules (TCS), TDS 194-O, RBI rules via licensed payment aggregator (Razorpay), FSSAI licence for caterers |
| Accessibility | WCAG 2.1 AA for website and admin; screen-reader labels in apps |
| Languages | English, Malayalam at launch of Phase 2 |

---

## 6. Timeline

### 6.1 Overview

| Phase | When | Goal |
|---|---|---|
| **Phase 0 — Start now** | Days 1–3 (parallel with Phase 1) | Start everything that waits on third parties |
| **Phase 1 — Launch** | Days 1–30 | Public launch in Kochi with real payments, apps in stores |
| **Phase 2 — Grow** | Months 2–3 | Multi-vendor cart, website + SEO, WhatsApp, Malayalam, vendor portal |
| **Phase 3 — Scale** | Months 4–6 | All Kerala cities, planning tools, ads for vendors, analytics |
| **Phase 4 — Expand** | Months 7–12 | South India, AI planner, financing, corporate accounts |

**Why a 30-day launch is possible:** the core product is built. The month is spent on production setup, live integrations, the billing-model feature, polish, testing, store approvals and signing up vendors — not on building the product from scratch.

**What can't fit in 30 days:** most of the "P1–P3" features above. Trying to squeeze them in would delay launch and lower quality.

### 6.2 Phase 0 — start in the first 3 days (calendar-time blockers)

These take days or weeks of waiting regardless of how fast we code:

| Task | Lead time | Owner |
|---|---|---|
| Company/business details, GSTIN, current account | — | Founder |
| **Razorpay live activation** (KYC, website with policies, Route + Subscriptions enabled) | 3–15 days | Founder + dev |
| **MSG91 + DLT registration** (entity, sender ID, OTP & transactional templates) | 7–14 days | Founder |
| **Google Play developer account** (organisation account avoids the 12-tester / 14-day closed test required for new personal accounts; D-U-N-S number may take ~1–2 weeks) | 2–14 days | Founder |
| **Apple developer account** ($99/year, D-U-N-S for organisation) | 3–14 days | Founder |
| Domain, business email, Google Workspace | 1 day | Dev |
| Cloud account (AWS) with billing alerts | 1 day | Dev |
| Legal: terms, privacy, refund & cancellation policy, vendor agreement (lawyer review) | 7–10 days | Founder + lawyer |
| CA review of tax treatment (commission GST, TCS/TDS, subscription invoices) | 7 days | Founder + CA |
| Start vendor sign-ups in Kochi (field sales) | ongoing | Sales |

### 6.3 Phase 1 — 30-day launch plan (week by week)

**Week 1 — Foundations and billing model**
- Git repo, CI pipeline, staging environment on AWS
- Persistent JWT keys, secrets manager, rate limiting on logins (audit gaps)
- **Billing model feature:** vendor `billing_model` (COMMISSION / SUBSCRIPTION), admin switch with audit, plans CRUD, booking snapshot uses plan commission, subscription invoices (GST), payment link for plan fee, lapse → fallback to commission
- Vendor public profile endpoint
- Landing website with policies (needed for Razorpay and stores)

**Week 2 — Live integrations**
- Razorpay live: payments, webhooks, Route settlements to vendors, refunds
- MSG91 OTP (once DLT approved), Brevo email, Firebase push in both apps
- Image pipeline + CDN
- Admin: banners/collections CMS, billing-model screens
- Vendor app: billing model view, onboarding checklist, penny-drop bank check

**Week 3 — Polish and quality**
- UI polish pass on customer app (home, search, service page, checkout) and vendor app
- App icons, splash, store screenshots, store descriptions (English + Malayalam)
- End-to-end test of every booking type with real money in small amounts (₹1–₹10 test bookings)
- Load test, security checklist, backup restore test
- Production environment, monitoring and alerts live
- Upload to Play Store internal/closed testing; TestFlight for iOS

**Week 4 — Launch readiness**
- Closed beta: 30–50 real customers, 20+ vendors in Kochi
- Fix beta bugs (reserve 50% of the week)
- Support playbook, refund/dispute process, on-call rota
- Vendor training (video + call), customer FAQ
- Store review submissions (allow 2–7 days)
- **Day 30: public launch in Kochi**

**Launch targets for day 30**
- 50+ verified vendors live in Kochi across at least 5 categories (≥ 15 halls)
- 100% of payment, refund and payout paths tested with real money
- Crash-free sessions > 99.5%

### 6.4 Phase 2 — Months 2–3 (Grow)

- Multi-vendor cart: book hall + catering + decor for one event in one payment
- Customer website with booking and SEO pages per city × category
- Vendor web portal
- Subscription self-purchase and auto-renew (Razorpay Subscriptions / UPI AutoPay)
- WhatsApp notifications and share links
- Malayalam language
- Google / Apple sign-in, referral program, wallet credits
- Catering menu builder, seasonal pricing UI, reschedule flow
- Vendor performance dashboard and listing quality score
- Admin: review moderation, notification templates, audit log viewer, settings page, payout bank-file export
- Analytics funnel dashboards
- Expand to Thiruvananthapuram

### 6.5 Phase 3 — Months 4–6 (Scale)

- All Kerala cities live
- Event planning suite: templates, checklist, timeline, guest list + RSVP, digital invitations, co-planners
- Sponsored listings and featured slots (self-serve for vendors)
- Personalised recommendations
- Map search, 360° tours, video
- Google Calendar sync for vendors, auto-accept rules, counter-offers
- Fraud and risk flags, vendor quality scorecard with auto-warnings
- OpenSearch-based search
- Sales CRM for vendor acquisition
- Blog and planning guides (SEO)

### 6.6 Phase 4 — Months 7–12 (Expand)

- Tamil Nadu and Karnataka (Coimbatore, Bengaluru, Chennai first) — Tamil and Kannada languages
- AI event planner and smart bundles
- EMI / pay-later, event insurance (partners)
- Corporate accounts (multiple users, monthly invoicing, approvals)
- BK Plus customer membership, loyalty points
- Public partner API
- Data warehouse, demand forecasting, dynamic pricing suggestions for vendors

### 6.7 Timeline at a glance

```
Month:            1        2        3        4        5        6        7–12
Phase 0 setup     ██
Phase 1 launch    ████████
Phase 2 grow               ████████████████
Phase 3 scale                                ████████████████████████
Phase 4 expand                                                          ████████████
Kochi live              ▲ day 30
All Kerala                                                      ▲
South India                                                                  ▲
```

---

## 7. Team

Minimum team for the 30-day launch and Phase 2:

| Role | Count | Focus |
|---|---|---|
| Product owner (founder) | 1 | Priorities, vendor partnerships, approvals, legal/tax |
| Backend developer (NestJS) | 1–2 | Billing model, integrations, infra |
| Flutter developer | 1–2 | Customer + vendor apps, store releases |
| Web developer (Next.js) | 1 | Admin, landing site, then customer website |
| QA engineer | 1 | Test plans, real-money tests, beta coordination |
| DevOps (part-time / shared) | 0.5 | AWS, CI/CD, monitoring |
| UI/UX designer | 1 | Polish, store assets, website |
| Vendor sales / onboarding | 2–3 | Sign 50+ vendors before launch |
| Customer support | 1–2 | Chat, phone, WhatsApp; grows with bookings |
| Marketing | 1 | Launch campaign, social media, Google/Meta ads |

---

## 8. Go-to-market

1. **Supply first.** A marketplace with no vendors fails. Sign 50+ Kochi vendors before launch; offer launch incentives (0% commission for first 3 months, or first month of subscription free, free professional photoshoot of the venue).
2. **Focus on wedding and family functions**, the highest-value bookings in Kerala; time campaigns to the wedding season and Onam.
3. **Channels:** Instagram and Facebook ads by city, Google Search ads for "auditorium in Kochi", WhatsApp groups, tie-ups with churches/temples/community halls, referral codes.
4. **Customer promise:** transparent prices, verified vendors, money safe until the event, replacement guarantee.
5. **Measure weekly** (Section 9) and shift spend to what converts.

---

## 9. Success metrics (KPIs)

| Metric | Month 1 | Month 3 | Month 6 | Month 12 |
|---|---|---|---|---|
| Live vendors | 50 | 200 | 600 | 2,000 |
| Bookings / month | 30 | 200 | 800 | 3,000 |
| Gross booking value / month | ₹15 L | ₹1 Cr | ₹4 Cr | ₹15 Cr |
| Subscription vendors (share) | 10% | 20% | 30% | 35% |
| Search → booking conversion | 1% | 2% | 3% | 4% |
| Vendor response within SLA | 80% | 90% | 95% | 95% |
| Average rating | 4.3+ | 4.4+ | 4.5+ | 4.5+ |
| Refund/dispute rate | < 5% | < 4% | < 3% | < 2% |

Revenue = commission + subscription fees + convenience fees + ads (from Phase 3).

---

## 10. Risks

| Risk | Impact | Mitigation |
|---|---|---|
| Store or payment approvals take longer than 30 days | Launch slips | Start Phase 0 on day 1; organisation developer accounts; launch Android first if iOS is late |
| Not enough vendors at launch | Customers find nothing, churn | Sales team starts now; launch only in Kochi; incentives |
| Vendors take bookings offline to avoid commission | Revenue loss | Subscription option, contact masking, payment protection only on platform, value-add tools (calendar, payouts) |
| Double booking or payment bugs | Trust lost | Already enforced in database; real-money test matrix; monitoring |
| No version control / single laptop today | Total code loss | Git + cloud backup in week 1 (first task) |
| Tax and legal errors | Penalties | CA and lawyer review in Phase 0 |
| Scope creep before launch | Launch slips | Strict P0 list; everything else goes to Phase 2 |
| Small team burnout | Quality drops | Clear priorities, 50% buffer in week 4 |

---

## 11. Decisions needed from the founder

1. Commission rates per category and subscription plan prices (Section 3.2 has examples).
2. When a subscription lapses: fall back to commission (recommended) or hide listings?
3. Launch platforms: Android only at day 30 and iOS in month 2, or both on day 30?
4. Launch city: Kochi only (recommended) or all four cities?
5. Convenience fee amount and whether it's refundable.
6. Launch incentives for vendors (0% commission period, free first month).
7. Brand: final app name, logo, colours, domain.
8. Budget for cloud, ads, team, and third-party services.

---

## Appendix A — Third-party services

| Need | Service | Notes |
|---|---|---|
| Payments, split settlements, subscriptions | Razorpay (Payments, Route, Subscriptions, RazorpayX payouts) | Licensed payment aggregator handles RBI rules |
| SMS OTP | MSG91 | DLT registration mandatory in India |
| Email | Brevo or Amazon SES | Transactional + campaigns |
| Push | Firebase Cloud Messaging | Android + iOS |
| WhatsApp | Meta WhatsApp Business API (via Gupshup / Interakt / MSG91) | Phase 2 |
| Maps | Google Maps Platform | Phase 2 map search |
| Hosting | AWS Mumbai (RDS PostgreSQL, ElastiCache Redis, S3, CloudFront, ECS/Fargate) | Indian data residency |
| Errors | Sentry | All apps |
| Analytics | PostHog or Mixpanel + Firebase Analytics | Funnel tracking |
| Search (later) | OpenSearch or Meilisearch | Phase 3 |

## Appendix B — Where details live

Existing specs in this folder stay the source of truth for how each part works: booking engine (07), payments and commission (13), database (09), API (11), security (12), deployment (17). This plan sets **what** we build and **when**; update those docs as features land.
