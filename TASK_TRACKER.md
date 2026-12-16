# BK Events — Task Tracker

Source of truth for task status. Updated: **2026-11-13** (full audit — see [PROJECT_AUDIT.md](PROJECT_AUDIT.md)).

Legend: `[x]` completed **and verified** · `[~]` partial / needs testing / needs improvement · `[ ]` pending · `[!]` blocked.
Complexity: S ≤1 day · M 2–4 days · L 1–2 weeks · XL 2+ weeks. Evidence column says how a `[x]` was verified.
Paths: BE = `bk_events_backend/api/src`, AD = `bk_events_admin/src`, VA = `bk_events_vendor_app/lib`, CA = `bk_events_app/lib`.

> Rule: never tick `[x]` without evidence (passing test, live check, or browser check) recorded here.

---

## 0. Critical process
- [ ] **Put everything under git and push to a private remote** — no commits exist for backend/vendor app/docs (S) · next: `git init` at repo root (or per app), first commit, private GitHub repo
- [ ] Move Docker Desktop disk image to D: (C: filled up once) (S) · blocks containerised API verification
- [~] Containerised API (`Dockerfile`, `npm run stack:up`) — written; build interrupted by full disk (S)

## 1. Platform foundations (backend)
| | Task | Status | Files | Tables | Evidence / missing | Next |
|---|---|---|---|---|---|---|
| [x] | DB schema, raw-SQL constraints, migrations, seed | COMPLETED | `prisma/schema.prisma`, `prisma/sql`, `prisma/migrations`, `prisma/seed.ts` | all | applied to Postgres 16/PostGIS 2026-11-13, no drift | keep docs/09 in sync |
| [x] | Config validation (fail-fast in staging/prod), dev S3 default | COMPLETED | BE `config/env.ts` | – | `env.spec.ts` | – |
| [x] | Error envelope, validation whitelist, helmet, CORS | COMPLETED | BE `main.ts`, `common/errors` | – | live probes | – |
| [~] | Logging & monitoring | NEEDS IMPROVEMENT | Nest default logger, `@nestjs/observe` | – | no structured JSON logs, no error tracker, no metrics | add pino + Sentry + health/metrics (M) |
| [ ] | Global rate limiting | PENDING | – | – | only OTP + admin lockout exist | `@nestjs/throttler` w/ Redis (M) |
| [ ] | Redis usage (cache, BullMQ jobs) | PENDING | – | – | Redis container runs; no client in code; jobs run in-process | BullMQ for sweeper/outbox/recon/uploads (L) |

## 2. Auth & access control
| | Task | Status | Files | Endpoints | Evidence / missing |
|---|---|---|---|---|---|
| [x] | Phone OTP login + OTP throttling | COMPLETED | BE `modules/auth` | `/auth/otp/send`, `/auth/otp/verify` | live smoke; 429 after 3 sends |
| [~] | Email/password & Google login (customer/vendor) | NEEDS IMPROVEMENT | BE `auth.service.ts` | `/auth/email/*`, `/auth/google` | unit tests; **no brute-force throttle (live probe failed)**; Google needs client IDs |
| [x] | Admin login (password-only, decision 2026-11-13), cookies, CSRF | COMPLETED | BE `admin-auth.*`, AD `app/login`, `lib/api.ts` | `/auth/admin/*` | live probes + browser |
| [~] | Admin MFA (TOTP) | NEEDS IMPROVEMENT | BE `admin-auth.service.ts`, `totp.ts` | `/auth/admin/mfa` | unit-tested; off by default; must enable for prod |
| [~] | JWT ES256 + refresh rotation + reuse detection | NEEDS TESTING | BE `token.service.ts`, `auth.service.ts` | `/auth/refresh` | unit tests only; dev keys ephemeral |
| [~] | RBAC (admin roles/permissions) | NEEDS TESTING | BE `common/auth`, `admin-users.module.ts`; AD roles/admin-users pages | `/admin/users`, `/admin/roles` | unit tests; no live authz test matrix |
| [~] | Vendor scoping & staff roles | NEEDS IMPROVEMENT | BE `vendors/vendor-access.ts`, guard | `/vendor/*` | CREW sees all bookings (no assignment filter) |
| [ ] | Admin idle timeout (docs: 30 min) | PENDING | – | – | sessions last 12 h |

## 3. Catalog, vendors, listings
- [~] Categories & dynamic attributes (BE `modules/categories`, AD categories page) — NEEDS TESTING: unit tests; admin UI not browser-tested
- [~] Vendor registration & KYC (BE `modules/vendors`, `media`; VA `features/profile`, `business`; AD vendors pages) — NEEDS TESTING: unit tests; never run end-to-end
- [~] Listings/services, packages, add-ons, moderation (BE `modules/services`; VA `features/listings`; AD services pages) — PARTIAL: no add-on/menu-item editors in app
- [~] Resources & availability rules (BE `modules/availability`; VA calendar + slots editor) — PARTIAL: no date-override / room-inventory editors in app; travel buffers fixed
- [~] Media uploads (BE `modules/media`, `infra/storage`) — NEEDS IMPROVEMENT: checksum-bound upload verified live; no content sniffing/AV/EXIF/variants
- [ ] Banners admin CRUD (table exists; no API/UI) — S–M
- [ ] Settings API/UI (`settings:write` unused) — M

## 4. Booking & money
- [x] Double-booking prevention in DB (BE `availability/reservation.service.ts`, `prisma/sql`) — `test:db` 4/4 on Postgres
- [~] Quotes, booking lifecycle, holds, expiry sweeper (BE `modules/bookings`) — NEEDS TESTING: unit tests; no API-level e2e on real DB
- [~] RFQ / quote-only (BE `modules/rfqs`; VA `features/rfqs`) — NEEDS TESTING: unit tests; no customer UI
- [!] Razorpay payments, verify, webhook, refunds (BE `modules/payments`) — BLOCKED: no Razorpay keys; unit tests pass; unsigned webhook rejected live
- [~] Ledger, commissions, TCS/TDS, payouts (BE `payments`, `payouts`; AD payouts/commissions; VA finance) — NEEDS TESTING: unit tests only
- [~] Coupons (platform-funded) — NEEDS TESTING
- [!] Reconciliation (BE `payments/reconciliation*`; AD page) — BLOCKED on Razorpay keys
- [~] Invoices/GST + PDFs (BE `modules/invoices`; AD invoices/reports) — NEEDS TESTING + CA review `[A]`; `PLATFORM_GSTIN` missing
- [ ] Multi-vendor cart / checkout group — PENDING (P2)

## 5. Engagement & support
- [!] Notifications (BE `modules/notifications`) — BLOCKED for real delivery (MSG91/Brevo/FCM keys); console works
- [~] Chat + Socket.IO (BE `modules/chat`; VA `features/chat`) — NEEDS TESTING live (no device run)
- [~] Reviews (BE `modules/reviews`; VA reviews) — PARTIAL: no admin moderation UI
- [~] Support tickets & disputes (BE `modules/support`; AD tickets/disputes) — NEEDS TESTING
- [ ] Admin UI for notification templates and event types — M

## 6. Admin web (`bk_events_admin`)
- [x] Login → dashboard (browser, 2026-11-13)
- [~] Dashboard, vendors, listings, categories, bookings, customers, payouts, reconciliation, invoices, reports, disputes, support, coupons, commissions, admin users, roles — built, lint/build OK, **not browser-tested**, 0 automated tests
- [ ] Audit-log viewer — see AUDIT_LOG_IMPLEMENTATION.md
- [ ] Playwright E2E for critical admin flows — M

## 7. Vendor app (`bk_events_vendor_app`)
- [~] All main screens built; 29 tests pass; analyze clean — **never run on device / live API** (next: run on Android emulator against local stack, S–M)
- [ ] Push notifications (FCM token registration) — M (dep: Firebase)
- [ ] Add-on, menu item, date override, room inventory editors — M
- [ ] Hide tabs by role (e.g. Earnings for CREW) — S
- [ ] Start chat from a booking (needs BE conversation lookup) — S
- [ ] Malayalam UI strings — M

## 8. Customer app (`bk_events_app`)
Built 2026-11-13 against the real endpoints (no mock data). Evidence for every `[~]` below: `flutter analyze` clean + 17 unit/widget tests pass + `flutter build web` OK. `flutter build apk` fails on this PC only because the JVM runs out of native memory (≈1.7 GB free RAM, page file on a full C:); `android/gradle.properties` heap lowered 8G → 3G. **Not yet run on a device or against the live API** — that is what keeps them `[~]`.

- [~] Core: Dio client with token refresh, secure token storage, Idempotency-Key helper, theme, shared states (skeleton/empty/error/offline) — CA/core
- [~] Auth: onboarding, phone OTP login, email login/register, profile setup, logout, session persistence, remote sign-out — CA/features/auth
- [~] Home (banners, categories, sections, recently viewed, city picker), search (debounced suggestions, filters, sort, cursor paging), favourites
- [~] Service detail (gallery, packages, add-ons, policy, reviews), all reviews, vendor page (via search — see gap 3)
- [~] Booking flow per booking model (slot/day/room/team/vehicle/quote-only), server quote with 10-min countdown, coupon, event link, one Idempotency-Key per quote, conflict/expired handling
- [~] Razorpay checkout: server order → SDK → **server verify**; cancelled/failed/UPI-wallet paths poll server status; new key per attempt; no secrets in app
- [~] My bookings (4 tabs, paging), detail (payments + receipts, refunds, invoices PDF, timeline), pay balance, cancel with refund preview
- [~] Profile: edit name/city, avatar upload (presigned + SHA-256), addresses CRUD, notification preferences, delete account (OTP / typed DELETE)
- [~] My events: list, create/edit (IST times), budget summary, linked bookings, expenses add/delete, delete event
- [~] RFQ: create (preselected vendor + add up to 5), list, compare quotes with server price preview, accept (idempotent → pay), decline, cancel
- [~] Chat (REST + Socket.IO `/ws`, typing, read receipts, photos), start from service/booking
- [~] Notifications inbox + unread bell, mark read, deep links; write review (sub-ratings, ≤5 photos); support tickets (attachments, replies); dispute report
- [~] Android: INTERNET permission; cleartext http **debug build only**
- [~] Live run: opt-in demo seed `npm run db:seed:demo` added; verified in the web build: OTP sign-in → profile setup → home shows the 3 demo services → service detail → booking flow with live slot calendar. API quotes for SLOT and TEAM services and the vendor login checked with curl. Not yet done: submit/pay a booking and run on an Android device
- [ ] FCM push registration (`POST /me/devices`) — blocked on Firebase project
- [!] Real payments — blocked on Razorpay test keys (app shows "online payment not configured" when `key_id` is empty)
- [!] Google sign-in — blocked on OAuth client IDs

**Backend gaps found while building the customer app (proposed, not implemented):**
1. Forgot / reset password for email accounts — app shows "use phone OTP" instead. Proposal: `POST /auth/password/forgot {email}` → emailed one-time token (hashed, 30 min); `POST /auth/password/reset {token, password}` revokes all sessions.
2. Change password — no endpoint. Proposal: `POST /me/password {current_password, new_password}` (argon2 verify, revoke other sessions, audit).
3. Public vendor profile — no `GET /vendors/:id` for customers; vendor page lists services by searching the business name. Proposal: `GET /vendors/:idOrSlug` (profile, rating, verified, services).
4. Search results carry no `vendor.id` — RFQ "add vendor" fetches each service detail. Proposal: add `vendor.id` to `/search` items.
5. Booking reminders to customers (D-7/D-1) — not found in notification rules; propose a scheduled rule under topic `REMINDERS`.

## 9. Audit logging — see [AUDIT_LOG_IMPLEMENTATION.md](AUDIT_LOG_IMPLEMENTATION.md)
- [~] Existing `AuditService` + 76 call sites
- [ ] Request context (IP/UA/request id), redaction, outcome columns
- [ ] Auth, booking, payment, refund events
- [ ] DB append-only enforcement
- [ ] Admin viewer API + page

## 10. Testing
- [x] Backend unit tests (278) · [x] real-DB concurrency (4) · [x] vendor app widget/unit (29)
- [ ] API e2e journeys on real DB (docs/16 §21.4) — L
- [ ] Authorization matrix tests (customer A vs B, vendor A vs B, CREW, admin roles) — M
- [!] Razorpay sandbox tests (duplicate webhooks, verify/webhook order, amount mismatch) — needs keys
- [ ] Upload abuse tests (disguised MIME, oversize, EXIF) — S (after hardening)
- [ ] Admin E2E (Playwright) — M · [ ] Flutter integration tests on emulator — M
- [ ] k6 load tests (docs/16 §21.5) — M

## 11. Deployment — see [PRODUCTION_READINESS.md](PRODUCTION_READINESS.md)
- [~] Local Docker dev stack — verified
- [ ] CI (lint, test, build, migrations check) — M
- [ ] Staging + production infra, TLS, domains, secrets, backups, monitoring — L–XL
