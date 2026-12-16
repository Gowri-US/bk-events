# BK Events — Technical Audit against the Product Master Plan

**Date:** 23 Nov 2026 · **Scope:** whole repository (`bk_events_backend/api`, `bk_events_admin`, `bk_events_app`, `bk_events_vendor_app`, `docs/`) compared with `docs/20-product-master-plan.md`
**Method:** read-only. Source code, Prisma schema, raw SQL, migrations and tests were read; existing non-destructive test suites were run. No source file was changed. The only file written is this report (plus a coverage report in a temporary folder outside the repo).
**Rule used:** a feature counts as implemented only when code (route + service logic + data model, and UI where relevant) exists. Documentation was not taken as evidence.

Status labels: **FULL** = fully implemented · **PARTIAL** = some parts exist · **NONE** = not implemented · **VERIFY** = cannot be confirmed without a running system or an outside party.

---

## Contents

1. Architecture and technology stack
2. Feature-by-feature comparison with the master plan
3. Backend audit
4. Database audit
5. Customer app audit
6. Vendor app audit
7. Admin dashboard audit
8. Payment and financial audit (incl. CA / legal items)
9. Security audit
10. Testing audit
11. Critical marketplace features missing from the master plan
12. Prioritised gap report (P0 / P1 / P2)
13. P0 complexity, dependencies and risks
14. Recommended 30-day launch scope
15. Top 10 findings

---

## 1. Architecture and technology stack

### 1.1 Components

| Component | Path | Stack (from manifests) | Size |
|---|---|---|---|
| API | `bk_events_backend/api` | NestJS 12 (ESM), TypeScript 6, Prisma 7 + `@prisma/adapter-pg`, PostgreSQL 16 + PostGIS + btree_gist, Socket.IO 4, `jose` (ES256 JWT), `argon2`, `class-validator`, `zod` (env), `helmet`, AWS SDK v3 (S3), `pdfkit`, Vitest 4 | 20 feature modules, **265 HTTP routes**, 90 Prisma models |
| Admin web | `bk_events_admin` | Next.js 16.4 (App Router, Turbopack), React 19.3, TanStack Query 5, Tailwind 4, react-hook-form + zod, recharts, axios | 16 console pages |
| Customer app | `bk_events_app` | Flutter (Dart ^3.12), Riverpod 3, GoRouter 18, Dio 5, flutter_secure_storage, razorpay_flutter 1.4.7, socket_io_client, file_picker | 42 Dart files, ~7,040 lines, 35 routes |
| Vendor app | `bk_events_vendor_app` | Same as customer app, no Razorpay | 37 Dart files, ~6,111 lines, 17 routes |
| Local infrastructure | `bk_events_backend/api/docker-compose.dev.yml` | Postgres/PostGIS, Redis, RustFS (S3-compatible), Mailpit | dev only |

### 1.2 Runtime design (verified in code)

- **API style:** modular monolith, REST under `/api/v1` (`src/main.ts`), plus a WebSocket gateway at `/ws` for chat (`modules/chat/chat.gateway.ts`).
- **Auth:**
  - global `JwtAuthGuard` + `PermissionsGuard` (`modules/auth/auth.module.ts:25-26`)
  - mobile apps use bearer tokens; admin uses httpOnly cookies + CSRF double-submit (`common/auth/cookies.ts`)
- **Validation:** a global `ValidationPipe` (whitelist + forbid unknown fields) and a global `AllExceptionsFilter` (`src/main.ts`).
- **Async work:**
  - transactional outbox table relayed every 5 s (`modules/notifications/notifications.service.ts:63`)
  - in-process `setInterval` jobs for booking expiry, refunds and reconciliation
  - **Redis is configured but not used** — no Redis client import anywhere in `src`.
- **Storage:** S3 presigned PUT with SHA-256 checksum (`modules/media/media.service.ts`).
- **Integrations (code present, none live):**

  | Need | Provider in code | Location |
  |---|---|---|
  | Payments | Razorpay | `modules/payments/gateway/payment-gateway.ts` |
  | SMS | MSG91 | `infra/messaging/providers.ts` |
  | Email | Brevo | `infra/messaging/providers.ts` |
  | Push | FCM | `infra/messaging/providers.ts` |
  | Google sign-in | Google | backend route only |

### 1.3 Repository and delivery state

| Item | Evidence | Status |
|---|---|---|
| Version control | Root, `bk_events_app`, `bk_events_vendor_app`: **not git repos**. `bk_events_backend/api`: repo with **0 commits**. `bk_events_admin`: 1 commit | Critical gap |
| CI/CD | No `.github`/pipeline config anywhere | NONE |
| Containers | `bk_events_backend/api/Dockerfile` (multi-stage) | PARTIAL (never deployed) |
| Hosting, domain, TLS, backups, monitoring | No infrastructure code or config | NONE |
| Error tracking | NestJS Observe module wired with placeholder keys (`app.module.ts`); no Sentry in any app | NONE in practice |
| Release signing (Android) | `android/app/build.gradle.kts:32` in both apps: `signingConfig = signingConfigs.getByName("debug")` for release | Blocker for Play Store |
| iOS | `ios/` folders exist; never built in this project | VERIFY |

---

## 2. Feature-by-feature comparison with the master plan

Paths are relative to each component root. "API" = backend route + service; "UI" = app/admin screen.

### 2.1 Revenue model (master plan §3)

| Feature | Status | Evidence |
|---|---|---|
| Commission per category / vendor / platform | **FULL** | `payments/commissions.service.ts:57-95` resolves VENDOR → PLAN → CATEGORY → category default → PLATFORM rules; frozen per booking (`commissionSnapshot` in `bookings/booking-engine.service.ts`); admin UI `app/(console)/commissions`, vendor override in vendor detail |
| Admin chooses billing model per vendor (Commission / Subscription) | **NONE** | No `billing_model` field on `Vendor` (`prisma/schema.prisma` model `Vendor`); no API or UI |
| Subscription plans (CRUD) | **NONE** (tables only) | Models `SubscriptionPlan`, `VendorSubscription` exist; no service, controller or UI references them (`grep vendorSubscription.` → none) |
| Plan-specific commission rate | **PARTIAL** | `commissions.service.ts:82-84` applies a `PLAN` rule if `vendor.subscriptionPlanId` is set, but nothing ever sets it and **subscription status/expiry is not checked** |
| Subscription billing, invoices, renewal, lapse → fallback | **NONE** | No Razorpay Subscriptions call; no invoice kind for plans |
| Convenience fee | **FULL** | Fee line + GST in `bookings/pricing.ts`; platform-fee invoice on first capture (`payments/payments.service.ts` → `invoices.issuePlatformFeeInTx`) |
| Featured listings | **PARTIAL** | `isFeatured`/`featuredUntil` on services, admin toggle in `services/admin-services.service.ts`; no paid self-serve |
| Sponsored ads, lead fees, membership, EMI, insurance | **NONE** | — |

### 2.2 Customer app (master plan §5.1)

| Feature | Status | Evidence |
|---|---|---|
| Phone OTP login | **FULL** (console SMS only) | API `auth/auth.controller.ts:17-22`; UI `features/auth/login_screens.dart`; real SMS needs MSG91 + DLT (VERIFY) |
| Email login/register | **FULL** | API `auth.controller.ts:27-32`; UI `EmailAuthScreen` |
| Google / Apple sign-in | **PARTIAL** | Backend `POST auth/google` (`auth.controller.ts:37`); no app UI; Apple none |
| City selection | **FULL**; GPS auto-detect **NONE** | `discovery/home_screen.dart` (`showCityPicker`) |
| Malayalam UI | **NONE** in customer app | Backend has `t()` i18n for content (`common/i18n.ts`); app strings are English only |
| Referral, wallet credits | **NONE** | no code |
| Account deletion | **FULL**; data export **NONE** | `DELETE /me` (`users/me.controller.ts:42`), UI `DeleteAccountScreen` |
| Home: banners, categories, sections, recently viewed | **PARTIAL** | API `GET /home` (`search/search.service.ts`) reads banners; **no admin CRUD for banners** (no banner controller) |
| Search, filters, sort, suggestions | **FULL** | `search/search-sql.ts`, `search.module.ts`; UI `search_screen.dart` |
| Map / distance | **PARTIAL** | PostGIS radius filter in `search-sql.ts`; no map UI |
| Compare services | **PARTIAL** | API `GET /search/compare` (`search.module.ts:79`); no app screen |
| Vendor public profile | **PARTIAL** | No vendor profile endpoint; app `service/vendor_screen.dart` lists services by searching the vendor name (workaround) |
| Service detail, packages, add-ons, policy, reviews | **FULL** | `service/service_detail_screen.dart`, API `services.controllers.ts:215` |
| Booking per model (slot, day, room, team, vehicle, capacity, quote-only) | **FULL** (code); **VERIFY** for capacity/room/vehicle on device | `booking/booking_flow_screen.dart`, `bookings/quotes.service.ts`, `availability/*` |
| Multi-vendor cart / one checkout | **NONE** | `CheckoutGroup` model exists; no API (`grep checkoutGroup` in modules → none) |
| Coupons | **FULL** | `payments/coupons.module.ts`; app sends `coupon_code` (`booking_repository.dart`) |
| Razorpay checkout + server verification | **FULL** (code); **VERIFY** live | `payments/checkout_screen.dart`; `payments.service.ts:92-104` verifies signature and re-fetches the payment |
| Pay balance, receipts, invoices, refunds view | **FULL** | `bookings/bookings_screens.dart`, `GET /payments/:id/receipt`, `/invoices/:id/pdf` |
| Cancel with refund preview | **FULL** | `booking-engine.service.ts` `cancellationPreview`/`cancelByCustomer` |
| Reschedule | **NONE** | no code |
| Reviews with photos | **FULL** | `reviews/reviews.module.ts`, `reviews/write_review_screen.dart` |
| Disputes, support tickets | **FULL** | `support/support.module.ts`, `support/support_screens.dart` |
| Chat with vendor (masked contacts) | **FULL** | `chat/chat.service.ts:38` `maskContacts`; Socket.IO gateway; app `chat/chat_screens.dart` |
| My events, budget, expenses | **FULL** | `events/events.controller.ts` (10 routes); `events/events_screens.dart` |
| Event checklist / timeline, guest list, RSVP, invitations | **NONE** (tables only) | Models `EventTask`, `EventTimelineItem`, `EventGuest`, `Invitation` exist; no API |
| RFQ (quote requests) | **FULL** | `rfqs/rfqs.module.ts`; `rfq/rfq_screens.dart` |
| In-app notifications | **FULL** | `notifications/notifications.module.ts`; `notifications/notifications.dart` |
| Push notifications | **PARTIAL** | Backend FCM provider + `POST /me/devices`; **apps never register a device token** and have no Firebase SDK |
| Email notifications | **PARTIAL** | Brevo provider present; not configured (VERIFY) |
| WhatsApp | **NONE** | — |
| Share listing to WhatsApp | **NONE** | — |
| Force-update / minimum app version | **NONE** | — |

### 2.3 Customer website (master plan §5.2)

| Feature | Status |
|---|---|
| Landing page, privacy policy, terms, refund policy | **NONE** |
| SEO city × category pages, web booking, blog | **NONE** |

### 2.4 Vendor app and portal (master plan §5.3)

| Feature | Status | Evidence |
|---|---|---|
| Register business, categories, KYC docs, submit | **FULL** | `vendors/vendor.controller.ts`, `vendors/kyc.ts`; app `features/profile/kyc_forms.dart`, `/verification` route |
| Onboarding checklist / progress | **PARTIAL** | KYC "missing items" snapshot (`kyc.ts` `kycMissing`); no progress UI verified |
| Penny-drop bank verification | **NONE** | `vendors/vendors.service.ts:291` `TODO(payouts): penny-drop … admin verifies manually` |
| Digital vendor agreement | **NONE** | — |
| Listings, packages, add-ons, attributes, photos | **FULL** | `services/services.controllers.ts` (31 routes); app `listings/listing_editor_screen.dart` |
| Seasonal / date pricing | **NONE** | `PricingRule` model exists but no code reads it (`grep pricingRule` → none); master plan marked it "✅ backend" — **incorrect** |
| Calendar, resources, availability rules, overrides | **FULL** | `availability/availability.controllers.ts` (16 routes); app `/calendar` |
| Offline booking entry to block dates | **PARTIAL** | Availability overrides can close dates; no "offline booking" record |
| Accept/reject/start/complete/cancel bookings | **FULL** | `bookings.controllers.ts` vendor controller; app `bookings` screens |
| Record offline balance payment | **FULL** | `POST vendor/bookings/:id/offline-payment` (`payments.module.ts:76`) |
| Staff roles | **FULL**, but **CREW scoping missing** | `vendors/vendor-access.ts` roles; `booking-queries.service.ts:39` `listForVendor` filters by `vendorId` only — CREW sees every booking |
| Finance: earnings, ledger, statements, payouts request | **FULL** | `payouts/payouts.module.ts` (13 routes); app `/finance` |
| Billing-model / subscription view | **NONE** | — |
| Performance dashboard, promotions, vendor coupons | **NONE** | — |
| Reviews reply | **FULL** | `reviews.module.ts:110` |
| RFQ quotes | **FULL** | `rfqs.module.ts:93-121` |
| Chat | **FULL** | `chat.module.ts:73-95` |
| Vendor web portal | **NONE** | — |

### 2.5 Admin (master plan §5.4)

| Feature | Status | Evidence |
|---|---|---|
| Dashboard KPIs, trends, queues | **FULL** | `admin/dashboard.service.ts`; `app/(console)/page.tsx` |
| Vendors: add, accept/reject (incl. audited KYC override), block/unblock tabs, edit, delete, documents, commission override | **FULL** | `vendors/admin-vendors.*`; `app/(console)/vendors/**` |
| Listings moderation, featured | **FULL** | `services/admin-services.service.ts`; `app/(console)/services` |
| Categories + attribute builder | **FULL** | `categories/admin-categories.controller.ts` (15 routes); `app/(console)/categories` |
| Event types admin | **PARTIAL** | API `admin-categories.controller.ts:103-113`; **no admin page** |
| Bookings: list, detail, accept/reject, create for customer, cancel with refund | **FULL** | `bookings.controllers.ts` admin controller; `app/(console)/bookings` |
| Customers: list (platform), add, suspend, anonymise | **FULL** | `admin/admin-customers.service.ts` |
| Payouts, invoices, reconciliation, reports, coupons, commission rules | **FULL** | respective modules + pages |
| Disputes, support tickets | **FULL** | `support/support.module.ts`; pages |
| Admin users, roles, RBAC | **FULL** | `admin/admin-users.module.ts`, `common/auth/permissions.ts` |
| Billing model + subscription plans + MRR | **NONE** | — |
| Banners / collections CMS | **NONE** | no banner API |
| Notification template editor | **PARTIAL** | API `@Controller('admin/notification-templates')`; **no admin page** |
| Review moderation | **PARTIAL** | API `@Controller('admin/reviews')` (`reviews.module.ts:122-128`); **no admin page** |
| Audit log viewer | **NONE** | permission `audit:read` defined; no endpoint |
| Platform settings page | **NONE** | `PlatformSetting` model exists; no API |
| Vendor quality scorecard, fraud flags, sales CRM | **NONE** | — |
| GSTR export | **PARTIAL** | `admin/reports.service.ts:32` monthly tax summary (GSTR-8 basis); no GSTR-1 export |
| Admin 2FA | **PARTIAL** | TOTP built (`auth/admin-auth.service.ts`); **off by default** (`ADMIN_MFA_REQUIRED=false`) and not forced in production |
| Live notifications with sound, dark mode, profile menu | **FULL** | `components/notifications.tsx`, `components/theme.tsx`, `components/profile-menu.tsx` |

### 2.6 Trust & safety, platform (master plan §5.5–5.6)

| Feature | Status | Evidence |
|---|---|---|
| KYC + verified badge | **FULL** | `vendors/kyc.ts`; badge from vendor `verifiedAt` |
| Reviews only after completion | **FULL** | `reviews.service.ts` `reviewEligibility` |
| Contact masking until confirmation | **FULL** | `chat.service.ts:38` |
| Money held until event + dispute window | **FULL** (ledger) | `payments.service.ts` `eligibleAt = ends_at + disputeWindowHours` |
| Rate limiting on all logins | **PARTIAL** | OTP limits (`auth/otp.service.ts:11-13`), admin lockout (`admin-auth.service.ts:103`); **email/password login unthrottled**; no global limiter |
| Content moderation (automatic) | **NONE** | — |
| Background jobs on Redis/BullMQ | **NONE** | jobs are `setInterval` in-process (safe across instances via `SKIP LOCKED` / advisory locks) |
| Image resizing / CDN | **NONE** | uploads stored as-is |
| Sentry, logs dashboards, analytics, feature flags | **NONE** | — |
| Search engine (OpenSearch) | **NONE** (Postgres full-text in use) | — |

### 2.7 Summary count (master plan P0 items only)

| Status | Count |
|---|---|
| FULL | 17 |
| PARTIAL | 9 |
| NONE | 15 |
| VERIFY | 4 (live payments, live SMS, iOS build, store compliance) |

---

## 3. Backend audit

### 3.1 Modules

`admin, auth, availability, bookings, categories, chat, events, health, invoices, media, notifications, payments, payouts, reviews, rfqs, search, services, support, users, vendors` — 20 modules, 265 routes. The largest are services (31), bookings (21), support (19), availability (16).

### 3.2 Strengths (verified)

- **Validation:** global pipe with `whitelist` + `forbidNonWhitelisted` + `transform` (`main.ts`). DTOs use `class-validator` throughout; environment validated with zod and refuses unsafe production config (missing JWT keys, dev pepper/encryption key, console SMS, test Razorpay key in prod) — `config/env.ts:88-112`.
- **Authorization:**
  - global guards; `@Public()` opt-out
  - `@Apps()` restricts each controller to CUSTOMER / VENDOR / ADMIN tokens
  - `@RequirePermissions()` for admin RBAC
  - vendor scope enforced by `VendorContextGuard` + `@VendorPerm`
- **Concurrency:** booking state changes lock rows (`SELECT … FOR UPDATE` in `booking-engine.service.ts:lock`) and use optimistic `updateMany where status = current`. Resource double-booking is prevented by a database `EXCLUDE` constraint; the concurrency DB test proves 100 parallel holds → 1 winner (`test/booking-concurrency.db-spec.ts`).
- **Idempotency:** `@Idempotent()` interceptor on money/booking POSTs stores request hash + response (`common/idempotency/idempotency.interceptor.ts`).
- **Error handling:** central `AppError` + `AllExceptionsFilter`; consistent `{error:{code,message,details,request_id}}` envelope.
- **Background jobs:** outbox relay and expiry sweeps use `FOR UPDATE SKIP LOCKED`; payouts use `pg_advisory_xact_lock` — safe with multiple API instances.

### 3.3 Weaknesses

| # | Finding | Evidence | Impact |
|---|---|---|---|
| B1 | **No global rate limiter**; email/password login has no throttle or lockout | no throttler dependency; `auth.service.ts` `loginEmail` has no attempt counting | Credential stuffing, API abuse |
| B2 | **Housekeeping jobs missing**: comment says idempotency keys are purged after 24 h, but no purge job exists; expired OTP requests, quotes, revoked sessions are never deleted | `idempotency.interceptor.ts:17` vs no `deleteMany` jobs | Unbounded table growth |
| B3 | **Ephemeral JWT signing keys in dev** — every restart logs everyone out (production refuses to start without keys, which is correct) | `auth/token.service.ts:26-29` | Dev friction only; must provision keys per environment |
| B4 | Jobs run inside the API process (`setInterval`) | 4 jobs | Fine for launch; no retry visibility or dead-letter |
| B5 | Redis configured but unused | `config/env.ts` `REDIS_URL`; no client | Cost without benefit |
| B6 | Observability: Observe module with placeholder keys; no request logging/metrics/alerts | `app.module.ts` | Production incidents invisible |
| B7 | `PricingRule`, `CheckoutGroup`, `EventTask/Guest/Invitation`, `PlatformSetting`, `SubscriptionPlan` modelled but unused | schema vs `grep` | Dead schema; misleading documentation |
| B8 | CREW staff can read all vendor bookings | `booking-queries.service.ts:39-45` | Data exposure inside vendor teams |

---

## 4. Database audit

- **Size:** 90 models, 59 enums, 68 `@@index`, 13 `@@unique`, 23 `@unique`, 123 foreign keys in the init migration. 5 migrations (`20261111000000_init` … `20261118000000_session_platform`).
- **Integrity rules in raw SQL** (`prisma/sql/001_constraints.sql`, baked into migrations):
  - `resource_allocations_no_overlap` EXCLUDE (gist) — no double booking
  - capacity check on `resource_inventory`
  - money checks on `bookings` (`total/paid/refunded >= 0`, `refunded <= paid`)
  - `bookings.ends_at > starts_at`
  - rating 1–5; coupon usage ≤ limit
  - partial unique indexes for active phone/email, one primary bank account, one open dispute per booking
  - **ledger balance**: deferred constraint trigger `ledger_entries_balanced` checks each transaction balances at commit.
- **Gaps:**

| # | Finding | Impact |
|---|---|---|
| D1 | Ledger entries and audit logs are **not protected against UPDATE/DELETE** (no trigger, no REVOKE). App code never updates ledger rows today (`grep ledgerEntry.update` → none), but the database doesn't enforce it | Financial/audit tampering possible by anyone with DB access |
| D2 | Audit log has no IP / user-agent / request id columns populated (`infra/audit/audit.service.ts`) | Weak forensic trail |
| D3 | No retention/partitioning for high-volume tables (`audit_logs`, `notifications`, `outbox_events`, `payment_events`, `idempotency_keys`) | Growth and slow queries over time |
| D4 | Migration status could not be checked: database container not running at audit time (`prisma migrate status` → P1001) | **VERIFY** before release |
| D5 | Unused models (see B7) add schema surface without behaviour | Confusion; risk of half-built features |
| D6 | No backup/PITR configuration (no infrastructure) | Data loss risk |

Scalability: Postgres full-text + PostGIS search and row-level locking are adequate for a single-city launch (hundreds of bookings/day). Read replicas and a search engine are later concerns.

---

## 5. Customer app audit

- **Screens:** 35 routes (`lib/core/router.dart`, `lib/core/routes_more.dart`): welcome, login, setup, home, search, service, reviews, vendor, book, booking result, pay, bookings, booking detail, review, dispute, events (list/new/edit/detail), RFQ (new/list/detail), chats, chat start, notifications, support (list/new/detail), favourites, profile (edit, addresses, notification settings, delete).
- **Navigation:** GoRouter with redirect rules (welcome → login → setup → shell), bottom-tab shell.
- **Booking flow:** server quote with 10-minute expiry, one idempotency key per quote, conflict/expired handling (`booking/booking_flow_screen.dart`).
- **Payment flow:**
  1. server order
  2. Razorpay SDK
  3. server verify
  4. status polling for UPI/wallet
  5. new idempotency key per attempt (`payments/checkout_screen.dart`)

  The client callback is never trusted alone.
- **Error states:** shared `AsyncView`/`ErrorPanel` with offline detection, skeleton loaders, empty states (`core/widgets/common.dart`).
- **Gaps:**

| # | Finding |
|---|---|
| C1 | **No push notifications** (no Firebase SDK, no device-token registration) |
| C2 | Android **release build signed with debug key** (`android/app/build.gradle.kts:32`); applicationId `com.bkevents.bk_events_app` and app label need final values |
| C3 | API base URL is a compile-time default (`lib/core/config.dart:4`, `10.0.2.2`) — needs per-environment builds (flavours) |
| C4 | English only; no Malayalam strings |
| C5 | No deep links / app links (only launcher intent filter) |
| C6 | No crash reporting or analytics |
| C7 | No force-update mechanism |
| C8 | Razorpay checkout works only on Android/iOS (web build shows a message) — fine, but iOS never built (**VERIFY**) |
| C9 | Tests: 2 files, 17 cases (models, formatting, widgets); no integration test of the booking/payment journey |

---

## 6. Vendor app audit

- **Routes (17):** login, home, bookings + detail, calendar, listings + editor, rfqs + detail, messages + thread, reviews, staff, finance, business, verification, more.
- **Onboarding/KYC:** register business, categories, PAN/GST/FSSAI/ID/bank documents with presigned uploads, submit for review, see rejection reasons (`features/profile/kyc_forms.dart`, `vendors/kyc.ts`).
- **Listings:** per-category attribute forms driven by `categories.booking_model` + attribute definitions (no hard-coded categories) — `features/listings/listing_editor_screen.dart`.
- **Calendar:** resources, weekly rules, overrides.
- **Bookings:** accept/reject with reason, start, complete, cancel with penalty preview, offline payment with proof.
- **Staff:** invite with roles; **CREW sees all bookings** (B8).
- **Finance:** balance, ledger, monthly statement, payout requests.
- **Gaps:**

| # | Finding |
|---|---|
| V1 | **One failing test**: `test/chat_reviews_test.dart` "parsing websocket origin strips the API path" — expected `http://10.0.2.2:3000`, got `http://10.116.168.244:3000`, because `lib/core/config.dart:4` default API base was hard-coded to a laptop's Wi-Fi IP |
| V2 | No push notifications (same as C1) — vendors would miss new booking requests (24-hour SLA) |
| V3 | No billing-model / subscription screen |
| V4 | Release signed with debug key (same as C2) |
| V5 | No penny-drop bank verification; no digital agreement acceptance |
| V6 | Tests: 4 files, 29 cases, 28 pass / 1 fail |

---

## 7. Admin dashboard audit

- **Pages (16):** dashboard, vendors (+detail), services (+detail), categories, bookings (+detail), customers (+detail), payouts, reconciliation, invoices, reports, disputes (+detail), tickets (+detail), coupons, commissions, admin users, roles.
- **Permissions:** each page wrapped in `RequirePerm`; sidebar items filtered by permission; backend enforces the same permissions (`@RequirePermissions`).
- **Workflows verified in this and earlier sessions:**
  - vendor accept / reject / block / unblock / delete
  - booking accept / reject / create-for-customer
  - customer add
  - live notifications
  - dark mode
- **Missing controls:**

| # | Finding |
|---|---|
| A1 | No billing model / subscription plan management |
| A2 | No banner/collection CMS (home page content cannot be managed) |
| A3 | Review moderation, notification templates and event types have APIs but **no pages** |
| A4 | No audit-log viewer; no platform-settings page |
| A5 | Admin 2FA optional by default (security) |
| A6 | **0 automated tests** (lint + typecheck pass) |
| A7 | Activity alerts poll every 15 s; fine for a small admin team |

---

## 8. Payment and financial audit

### 8.1 What is implemented (verified)

| Area | Evidence | Assessment |
|---|---|---|
| Order creation with server-computed amount | `payments.service.ts:43-90` | Correct: client never sends amount |
| Checkout verification | `payments.service.ts:92-104`: HMAC signature check (`timingSafeEqual`), then re-fetch payment from Razorpay and match order | Correct |
| Webhook security and idempotency | `payments.service.ts:189-211`: HMAC over raw body, unsigned events rejected and never stored, `INSERT … ON CONFLICT (gateway_event_id) DO NOTHING`, processed flag, 500 → gateway retry | Correct |
| Capture processing | `markCaptured` locks payment and booking rows, rejects amount mismatches, posts a balanced ledger transaction, issues fee invoice, confirms or auto-refunds late payments | Strong |
| Ledger | Double-entry `ledger_entries` with DB-enforced balance at commit | Strong (but see D1) |
| Refunds | Policy tiers from booking snapshot; refunds executed by job with row locks; webhook updates | Good |
| Commission + GST on commission + TCS 1% (GST-registered vendors) + TDS 0.1% (§194-O) | `common/business-defaults.ts:26-27`, `commissions.service.ts:40-41` | Implemented; **needs CA sign-off** |
| Invoices with CGST/SGST/IGST, place of supply | `invoices/invoices.service.ts` | Implemented; **needs CA sign-off** |
| Payouts | Batch → approve (maker/checker) → mark paid with UTR, ledger posting, advisory lock per vendor | Manual bank transfer only |
| Reconciliation | Daily job compares gateway payments/refunds with local records | Implemented; needs live keys to verify |

### 8.2 Payment gaps

| # | Finding | Severity |
|---|---|---|
| F1 | **Capture mode not set**: orders are created without capture settings and the code never captures an `authorized` payment; `payment.authorized` webhooks are ignored. If auto-capture isn't enabled on the Razorpay account, payments stay authorised, then auto-refund after the window, while the booking expires | **P0 — VERIFY / configure** |
| F2 | **Funds flow / regulation**: customer money lands in the platform's Razorpay settlement account and vendors are paid by manual bank transfer. Razorpay Route (split settlement) is not used. Holding third-party funds and paying out manually needs legal review under RBI Payment Aggregator rules | **P0 — legal** |
| F3 | No handling of chargebacks / payment disputes (`payment.dispute.*` webhooks) | P1 |
| F4 | No penny-drop verification before payouts; bank details verified manually | P0 (process) / P1 (automation) |
| F5 | Subscription billing absent (master plan P0) | P0 if subscriptions are sold at launch |
| F6 | No security-deposit concept (refundable damage deposit, common for auditoriums) | P1 |
| F7 | `PLAN` commission rule applies whenever `subscriptionPlanId` is set, without checking an active `VendorSubscription` | Fix together with F5 |
| F8 | Live behaviour never exercised (no Razorpay keys). End-to-end real-money test matrix required | **VERIFY** |

### 8.3 Items requiring a Chartered Accountant

1. GST on the platform's convenience fee and commission (rate, SAC, invoice format, place of supply for inter-state).
2. **Section 9(5) CGST** — for some services supplied through an e-commerce operator (e.g. accommodation, restaurant-type services) the **platform**, not the vendor, may be liable to pay GST. Check whether auditorium rooms, catering or accommodation listings fall under it.
3. TCS under section 52 (1%) for GST-registered vendors only — confirm treatment of unregistered vendors and GSTR-8 filing.
4. TDS under section 194-O (0.1%) on gross amount — confirm base and PAN-less vendor rate.
5. Tax point for advance payments, cancellations and refunds (credit notes).
6. GST e-invoicing (IRN) applicability once turnover crosses the threshold.
7. Subscription fee invoices (GST, SAC).

### 8.4 Items requiring legal review

1. RBI Payment Aggregator rules for the funds flow (F2) — escrow/nodal arrangement or Razorpay Route.
2. **Consumer Protection (E-Commerce) Rules 2020**: grievance officer name and contact in the app and website, seller details on listings, cancellation and refund terms shown before payment. No grievance-officer information exists in the code.
3. DPDP Act 2023: consent notice, purpose limitation, data-export and deletion (deletion exists; export and consent records do not), breach process.
4. Vendor agreement, customer terms, refund policy, privacy policy (none exist in the repo).
5. FSSAI licence requirement for caterers (category supports required documents; legal confirms which categories need it).

---

## 9. Security audit

| OWASP area | Finding | Status |
|---|---|---|
| A01 Broken access control | Global guards; `@Apps` per controller; RBAC; vendor scoping by `VendorContextGuard`; customer queries filter by `customerId`. **CREW over-exposure** (B8) | Mostly good; 1 gap |
| A02 Cryptographic failures | Argon2id passwords; OTP hashed with pepper; PAN, bank account and TOTP secret encrypted (`crypto.encrypt`); ES256 JWT; production refuses dev keys | Good |
| A03 Injection | Prisma + tagged `$queryRaw` templates (parameterised) | Good (no string-built SQL found in reviewed modules) |
| A04 Insecure design | Money/booking POSTs idempotent; DB constraints for double booking and ledger | Good |
| A05 Security misconfiguration | `helmet`, strict CORS list, `trust proxy`; admin cookies httpOnly + `sameSite: strict` + CSRF; **admin MFA off by default**; Android `usesCleartextTraffic` only in debug manifests | Fix MFA default for prod |
| A06 Vulnerable components | No dependency scanning in place (no CI) | NONE |
| A07 Identification & auth | OTP limits (3 / 10 min, 10 / day per phone, 20 / h per IP, max attempts); admin lockout after 5 failures; **email login unthrottled**; refresh-token rotation with reuse detection (`auth.service.ts:138`) | 1 gap |
| A08 Integrity | Webhook HMAC; uploads bound to SHA-256 and size | Good |
| A09 Logging & monitoring | Audit log exists but without IP/UA; audit/ledger not tamper-protected; no alerting | Gap |
| A10 SSRF | No user-controlled outbound URLs found | OK |
| File uploads | Allowed MIME list and size per purpose, presigned PUT, size re-checked on confirm; **no content sniffing (magic bytes), no malware scan, no image re-encoding** (EXIF/GPS metadata in photos is kept) | Gap |
| Secrets | `.env` files on disk with real local secrets; no secrets manager; `.dockerignore` present | Must move to a secrets manager for prod |
| Sensitive data | Contact masking in chat until confirmation; PAN last 4 only in admin | Good |
| WebSocket | JWT in handshake, session revocation checked, CORS list | Good |

---

## 10. Testing audit

Results from running existing suites during this audit:

| Suite | Command | Files | Cases | Result |
|---|---|---|---|---|
| Backend unit | `npx vitest run --coverage` | 30 | 281 | **All pass** |
| Backend coverage | v8 | — | — | **Statements 57.1%, branches 46.3%, functions 50.0%, lines 60.2%** |
| Backend DB (concurrency) | `npm run test:db` | 1 | 4 | **Not run** — database not running (last known pass in an earlier session; **VERIFY**) |
| Backend e2e | `npm run test:e2e` | 1 | 1 (health only) | Not run; effectively no e2e coverage |
| Customer app | `flutter test` | 2 | 17 | **All pass** |
| Vendor app | `flutter test` | 4 | 29 | **28 pass, 1 fail** (V1) |
| Admin | `tsc --noEmit`, `eslint` | — | — | Clean; **0 tests** |

### Missing critical test scenarios

1. End-to-end booking journey per booking model (quote → book → vendor accept → pay → confirm → complete → payout eligibility).
2. Payment webhooks: duplicate delivery, out-of-order events, amount mismatch, late payment after hold expiry, refund webhooks.
3. Refund maths per policy tier, including fee non-refundability and vendor-cancel penalties, against real ledger balances.
4. Payout batch → paid, with debt recovery and TDS/TCS deductions.
5. Authorisation matrix: every route × app × role (customer can't read others' bookings; CREW scoping; admin permissions).
6. Idempotency replays on every `@Idempotent` route.
7. Upload abuse: wrong MIME, oversize, checksum mismatch.
8. Admin UI smoke tests (Playwright) for vendor approval, booking actions, payouts.
9. Mobile integration tests (Flutter `integration_test`) for login, booking and payment on a real device.
10. Load test: concurrent bookings on one slot, search under load.

---

## 11. Critical marketplace features missing from the master plan

| Feature | Why it matters |
|---|---|
| **Grievance officer and seller details** (E-Commerce Rules 2020) | Legal requirement for an online marketplace in India |
| **Refundable security deposit** for venues | Standard for auditoriums; protects vendors from damage |
| **Chargeback / payment-dispute handling** | Card disputes reverse money after payout; needs ledger + vendor recovery |
| **Booking changes** (guest count, menu, date) with price difference | Very common for events; today only cancel + rebook |
| **Multi-day events** (e.g. a 3-day wedding across slots) | Weddings span days and slots |
| **Vendor no-show / replacement playbook** with ops tooling | Core of the customer promise |
| **Force-majeure / weather cancellation policy** | Outdoor events in Kerala monsoon |
| **Vendor payout holds and negative balance recovery rules** | Partly in code (debt recovery), not in plan |
| **App version control / force update** | Needed once money flows change |
| **Data retention and archival** | Audit, notifications, payment events grow unbounded |
| **Customer support channels** (phone/WhatsApp) with SLAs | Plan mentions support headcount, not tooling |
| **Disaster recovery runbook and status page** | Enterprise expectation |
| **Accessibility and low-bandwidth mode for apps** | Rural Kerala connectivity |

---

## 12. Prioritised gap report

### P0 — launch blockers

| ID | Gap |
|---|---|
| P0-1 | Version control (git) for all four codebases + off-machine backup |
| P0-2 | Production hosting (AWS Mumbai): managed Postgres with backups/PITR, S3 + CDN, TLS domain, staging + production environments, secrets manager, persistent JWT keys |
| P0-3 | CI pipeline: tests, lint, typecheck on every push; fix the failing vendor test (V1) and per-environment API URLs (C3) |
| P0-4 | Razorpay live activation; confirm/implement capture (F1); real-money test matrix (F8) |
| P0-5 | Legal/CA sign-off on funds flow (F2), tax treatment (§8.3), policies and grievance officer (§8.4) |
| P0-6 | MSG91 live OTP (DLT templates) |
| P0-7 | Push notifications in both apps (FCM SDK + device-token registration) — vendor SLA depends on it |
| P0-8 | Android release signing, final app IDs/names/icons, Play Store listing, privacy policy URL; landing website with policies |
| P0-9 | Security: email-login throttling + global rate limiter; enforce admin MFA in production; CREW booking scoping |
| P0-10 | Billing model (Commission / Subscription per vendor) — minimum version (see §14) |
| P0-11 | Error tracking (Sentry) for API, admin and apps; uptime alerts |
| P0-12 | Banner/collections management (home page content) — or launch with category-only home |
| P0-13 | Manual payout process + bank verification SOP (penny-drop automation is P1) |

### P1 — first 2–3 months after launch

- Subscription self-purchase and auto-renew (Razorpay Subscriptions); MRR report
- Multi-vendor cart (CheckoutGroup)
- Vendor public profile endpoint + compare screen
- Malayalam; WhatsApp notifications; Google sign-in in app
- Review moderation, notification templates and event-types admin pages; audit-log viewer; settings page
- Chargeback handling, security deposits, booking changes/reschedule
- Penny-drop (RazorpayX Fund Account Validation), Razorpay Route split settlements
- Housekeeping jobs (idempotency, OTP, quotes, sessions), ledger/audit tamper protection, audit IP/UA
- Upload hardening (magic-byte check, image re-encode/resize, malware scan)
- Integration and e2e test suites (§10), admin Playwright smoke tests
- Analytics events and funnel dashboards
- Customer website with SEO pages

### P2 — later

- Event checklist/guest list/RSVP/invitations (models exist), seasonal pricing (PricingRule), vendor performance dashboard, sponsored listings, map UI, search engine, BullMQ queues, data retention/partitioning, vendor web portal, AI planner, EMI/insurance, corporate accounts, multi-region.

---

## 13. P0 complexity, dependencies and risks

Estimates assume one experienced engineer per stream; "d" = working days.

| ID | Complexity | Effort | Dependencies | Risks |
|---|---|---|---|---|
| P0-1 Git + backup | S | 0.5 d | GitHub/GitLab account | Secrets accidentally committed — add `.gitignore` checks first |
| P0-2 Hosting | L | 5–7 d | AWS account, domain, billing | Misconfigured networking/security groups; cost overrun — use small instances + budgets |
| P0-3 CI + env config | M | 2–3 d | P0-1 | Flaky tests; Flutter build time on CI |
| P0-4 Razorpay live + capture + money tests | M | 3–4 d dev + **3–15 d external** | Business KYC, website with policies (P0-8) | Activation delay; capture misconfig causes expired bookings |
| P0-5 Legal / CA sign-off | — (non-dev) | 7–10 d external | Founder, lawyer, CA | Findings may change fee/tax logic late — start immediately |
| P0-6 MSG91 DLT | S dev | 1 d dev + **7–14 d external** | Company documents | Without it, no customer can log in by OTP (email login is a fallback) |
| P0-7 Push (FCM) | M | 3–4 d | Firebase project, `google-services.json`, APNs key for iOS | iOS push needs Apple account; test on real devices |
| P0-8 Store release + landing site | M | 3–4 d dev + **2–14 d store review/accounts** | Play/Apple developer accounts, D-U-N-S for org accounts, policies | New personal Play accounts require 14-day closed test with 12 testers — use an organisation account |
| P0-9 Security fixes | S–M | 2 d | — | Lockout tuning annoying real users — use progressive delays |
| P0-10 Billing model (minimum) | M | 4–5 d backend + 2 d admin + 1 d vendor app | CA input on subscription invoices | Interaction with commission snapshots and payouts; must keep existing bookings unchanged |
| P0-11 Sentry + uptime | S | 1–2 d | Sentry account | PII in error payloads — scrub fields |
| P0-12 Banner CMS | S–M | 2 d | S3/CDN | Can be deferred by hiding banners |
| P0-13 Payout SOP | S | 1 d (process + admin checks) | Finance owner | Wrong bank account → loss; dual approval already in code |

**Total engineering effort for P0:** roughly **35–45 developer-days** plus external lead times. With 2–3 developers this fits in 30 calendar days only if external tasks (Razorpay, DLT, stores, legal, CA) start in week 1.

---

## 14. Recommended realistic 30-day launch scope

**Assumption:** 2–3 developers (backend, Flutter, web/devops shared) plus founder handling external approvals. If the team is smaller, cut items marked (optional).

### In scope

1. **Kochi only, Android only** at day 30 (iOS in month 2 — Apple account, push certificates and review add risk).
2. Everything already built in the customer app, vendor app and admin, hardened — no new customer-facing modules except push notifications.
3. Production foundations: git, CI, AWS staging + production, backups, secrets, Sentry, uptime alerts.
4. Live Razorpay (with capture verified), live MSG91 OTP, FCM push, Brevo email.
5. Security P0 fixes (login throttling, admin MFA on, CREW scoping, upload type sniffing).
6. **Billing model — minimum version:** vendor `billing_model` = COMMISSION | SUBSCRIPTION set by admin; subscription plans CRUD; booking snapshot uses plan commission only while the subscription is active; admin records plan payments (payment link or bank transfer) and the system issues a GST invoice; automatic fallback to commission on expiry. Self-serve purchase and auto-renew move to month 2.
7. Landing website with legal pages and grievance officer; store listing assets.
8. Payouts: weekly manual batch with maker/checker (already built) + documented bank-verification procedure.
9. Test work: real-money test matrix for every booking model; authorisation tests for the main routes; fix the failing vendor test.
10. (Optional) Banner management; otherwise launch with categories + sections.

### Out of scope for day 30 (move to month 2+)

Multi-vendor cart, Malayalam, WhatsApp, Google/Apple sign-in, customer website SEO pages, vendor web portal, subscription auto-renew, Razorpay Route, penny-drop automation, event checklist/guest list, seasonal pricing, analytics dashboards, ads/sponsored listings.

### Week plan

| Week | Focus |
|---|---|
| 1 | Git, CI, AWS staging; start Razorpay, MSG91 DLT, Play organisation account, lawyer, CA; security fixes; billing-model backend |
| 2 | Live integrations on staging (Razorpay, MSG91, FCM, Brevo); billing-model admin + vendor screens; landing site + policies; Sentry |
| 3 | Production environment; real-money tests; release signing; Play closed testing; vendor onboarding (target 50 Kochi vendors) |
| 4 | Beta with real customers; bug fixing (keep half the week free); support/refund playbooks; store submission; launch |

---

## 15. Top 10 findings

1. **No version control.** Customer app, vendor app and the root have no git; the backend repo has 0 commits; admin has 1. All code lives on one laptop whose C: drive was full. This is the single largest risk.
2. **Nothing is deployed.** No hosting, CI, backups, secrets manager, monitoring or error tracking exist. The product has only ever run on localhost.
3. **The core marketplace logic is strong and verified:**
   - DB-enforced no-double-booking (EXCLUDE constraint, concurrency test)
   - a balanced double-entry ledger
   - idempotent money endpoints
   - signed and deduplicated Razorpay webhooks
   - server-side payment verification
   - 281 passing backend tests
4. **Subscription revenue model is not implemented.** Only database tables exist. The admin can't choose Commission vs Subscription, there are no plans, no billing and no invoices. The commission engine would also apply a plan rate without checking an active subscription.
5. **Payment capture is unverified.** Orders don't request auto-capture and authorised payments are never captured in code. If the Razorpay account isn't set to auto-capture, paid bookings would expire.
6. **Regulatory funds flow needs legal review.** Customer money is held in the platform's account and vendors are paid by manual transfer, with no Razorpay Route. Required e-commerce disclosures (grievance officer, policies) are missing, and Section 9(5) GST applicability needs a CA.
7. **No push notifications in either app.** The backend can send FCM, but the apps never register devices. Vendors would miss booking requests that expire in 24 hours.
8. **Security gaps before launch:**
   - email/password login is unthrottled
   - admin 2FA is off by default
   - CREW staff can see all vendor bookings
   - uploads aren't content-checked or re-encoded
   - ledger and audit tables aren't tamper-protected
9. **Store release isn't ready.** Both Android apps sign release builds with the debug key, and API URLs are compile-time defaults. The vendor app default points at a laptop's Wi-Fi IP, which also breaks one of its tests.
10. **The master plan over-states some "built" items.**
    - Seasonal pricing, the event checklist/guest list, the multi-vendor cart and the vendor public profile are database models without working code.
    - Review moderation, notification templates and event types have APIs but no admin screens.
    - Admin has no tests, mobile apps have no integration tests, and backend branch coverage is 46%.

*No code was changed during this audit. Awaiting approval before any implementation.*
