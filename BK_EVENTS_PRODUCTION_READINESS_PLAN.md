# BK Events — Production Readiness Plan

**Date:** 23 Nov 2026 · **Input:** `BK_EVENTS_TECHNICAL_AUDIT.md` · **Status:** plan only, awaiting approval. No code has been changed.

This plan turns the audit into ordered, testable tasks. It keeps the current architecture: NestJS modular monolith, Prisma/PostgreSQL, Next.js admin, two Flutter apps. It adds nothing that isn't needed for a safe launch.

---

## 0. Validation of audit findings

Key findings were re-checked against the code before planning.

| Audit finding | Re-check | Result |
|---|---|---|
| No version control | `git rev-parse`: root, customer app, vendor app not repos; backend 0 commits | **Confirmed** |
| Payment capture never performed | `payment-gateway.ts` has no capture call; `payments.service.ts` has no `payment.authorized` case | **Confirmed** |
| Email login unthrottled | `auth.service.ts` `loginEmail` contains no limit/lockout | **Confirmed** |
| CREW sees all bookings | `VendorContext` (`vendors/vendor-access.ts:30-34`) has no staff id; `listForVendor` filters only by vendor; `bookings.assignedStaffId` and `BookingAssignment` exist | **Confirmed** — fix is small because assignment data already exists |
| Debug-signed release builds | `signingConfigs.getByName("debug")` in both `android/app/build.gradle.kts` | **Confirmed** |
| Vendor app URL hard-coded to LAN IP | `bk_events_vendor_app/lib/core/config.dart` default `http://10.116.168.244:3000/api/v1` | **Confirmed** (causes the failing test) |
| Admin MFA off by default | `config/env.ts` `ADMIN_MFA_REQUIRED` default `'false'`, not forced in production | **Confirmed** |
| Subscription billing absent | Only `SubscriptionPlan`/`VendorSubscription` tables; `InvoiceKind` has no subscription kind; ledger has no subscription revenue account | **Confirmed** |
| **New:** Flutter apps have no `.gitignore` | `bk_events_app/.gitignore`, `bk_events_vendor_app/.gitignore` missing | **New risk** — committing everything would include `build/` and, later, signing keys |
| **New:** Backend `.gitignore` covers `.env`; admin covers `.env*` | checked | OK |

**Adjusted priorities after validation:**
- Global rate limiting moves to infrastructure (AWS WAF rate rule) instead of new application code. It needs no Redis and works across instances.
- Housekeeping purge jobs stay P1: table growth is not a launch risk.
- Upload re-encoding (needs an image library) stays P1; a magic-byte check stays P0.

### Dependency graph (P0)

```
G0 Safety net (backup, .gitignore, git) ──┬──> G1 CI + env config ──> every code task
                                           │
Founder/third parties (start day 1) ───────┼──> Razorpay live ─────┐
   Razorpay KYC, MSG91 DLT, Play org acct, │    MSG91 live ────────┤
   Firebase, domain, lawyer, CA            │    Store release ─────┤
                                           │                       │
G2 Infrastructure (AWS staging→prod) ──────┴──> deploy targets ────┤
                                                                   ├──> G6 Real-money tests ──> LAUNCH
G3 Security fixes ─────────────────────────────────────────────────┤
G4 Payment capture fix ──> (needs Razorpay test keys) ─────────────┤
G5 Push notifications ──> (needs Firebase project) ────────────────┤
G7 Billing model ──> (needs CA answer on subscription invoice/GST) ┘
Legal: funds-flow decision + policies ──> landing site ──> Razorpay activation & store listing
```

Hard rules from the graph:

1. **Nothing is changed until G0 is done** (backup + git).
2. **No real customer payment** until G4, G6 and the legal/CA gates in Section 10 pass.
3. **The landing website with policies** gates both Razorpay activation and the Play Store listing, so it's on the critical path even though it's simple.

---

## 1. Risk register

### 1.1 Immediate data-loss risks

| ID | Risk | Why now | Mitigation task |
|---|---|---|---|
| DL-1 | All code on one laptop, no git, no backup | Disk was recently full and Java crashed; one disk failure loses the project | T0.1–T0.4 |
| DL-2 | `ENCRYPTION_KEY` loss = PAN and bank numbers unreadable forever | Key will live in prod secrets; no backup procedure exists | T2.5 (key escrow) |
| DL-3 | No database backups or point-in-time recovery | Production DB not created yet | T2.2 |
| DL-4 | Committing build output / keys by accident | Flutter apps lack `.gitignore` | T0.2 |
| DL-5 | Local demo data mixed with real data | `db:seed:demo` scripts exist | T2.8 (never run demo seeds outside dev; CI guard) |

### 1.2 Financial risks

| ID | Risk | Mitigation |
|---|---|---|
| FIN-1 | Payments stay "authorized" and are never captured; bookings expire, money auto-refunds days later | T4.2 capture handling + T4.1 account setting |
| FIN-2 | Funds-flow model (platform holds vendor money, manual payouts) may conflict with RBI Payment Aggregator rules | L-1 legal decision **before** live money |
| FIN-3 | Wrong GST/TCS/TDS treatment, incl. Section 9(5) | CA-1…CA-7 sign-off; constants live in `common/business-defaults.ts` |
| FIN-4 | Payout to a wrong bank account (no penny-drop) | T4.6 manual verification SOP + existing maker/checker approval |
| FIN-5 | Subscription vendors charged commission at plan rate after lapse (plan rule not tied to active subscription) | T6.2 |
| FIN-6 | Chargebacks after payout not handled | P1 (alert-only stopgap in T4.7) |
| FIN-7 | Ledger rows editable in DB | T3.6 triggers |
| FIN-8 | Live flows never exercised | T4.4 real-money matrix |

### 1.3 Security risks

| ID | Risk | Mitigation |
|---|---|---|
| SEC-1 | Brute force on email/password login | T3.1 + WAF (T3.2) |
| SEC-2 | Admin accounts without 2FA | T3.3 |
| SEC-3 | CREW staff read all vendor bookings (customer PII) | T3.4 |
| SEC-4 | Uploaded file content not verified (declared MIME trusted) | T3.5 |
| SEC-5 | Secrets in `.env` files on disk | T2.5 secrets manager |
| SEC-6 | No dependency vulnerability scanning | T1.1–T1.3 (`npm audit`, CI) |
| SEC-7 | Audit/ledger tamper possible with DB access | T3.6 + least-privilege DB user (T2.2) |

### 1.4 Deployment risks

| ID | Risk | Mitigation |
|---|---|---|
| DEP-1 | No hosting, TLS, domain | T2.1–T2.7 |
| DEP-2 | No CI; broken builds reach users | T1.1–T1.3 |
| DEP-3 | Per-environment API URLs compiled as defaults | T1.4 |
| DEP-4 | Debug-signed Android releases; package IDs not final | T7.1–T7.2 (package ID cannot change after first Play upload) |
| DEP-5 | No error tracking / alerting | T2.10 |
| DEP-6 | Store review / account delays | T7.6, start day 1 |
| DEP-7 | Dev machine disk/RAM exhaustion blocks builds | T0.4 |

### 1.5 Compliance risks (founder-owned)

| ID | Risk | Owner |
|---|---|---|
| CMP-1 | Consumer Protection (E-Commerce) Rules 2020: grievance officer, seller details, policies | Lawyer + T7.4/T7.5 |
| CMP-2 | DPDP Act 2023 consent notice and privacy policy | Lawyer |
| CMP-3 | Vendor agreement and customer terms | Lawyer |
| CMP-4 | FSSAI requirement for caterers (category document rules) | Lawyer → admin config (no code) |

---

## 2. Implementation order

| Gate | Name | Contents | Exit criteria |
|---|---|---|---|
| **G0** | Safety net | T0.1–T0.5 | Full backup off the laptop; all four codebases in a private remote repo with protected `main` |
| **G1** | CI + config | T1.1–T1.5 | Every push runs tests/lint/typecheck/build; all suites green incl. vendor app |
| **G2** | Staging environment | T2.1–T2.10 (staging) | Staging API + admin on HTTPS with backups, secrets, Sentry; apps point to staging |
| **G3** | Security fixes | T3.1–T3.6 | Tests prove each fix; deployed to staging |
| **G4** | Payment hardening | T4.2–T4.5 with Razorpay **test** keys | Capture paths covered by tests; webhooks verified on staging |
| **G5** | Messaging | T5.1–T5.4 | OTP SMS, email, push working on staging devices |
| **G6** | Billing model | T6.1–T6.7 | Admin can switch vendor billing model; commission snapshot honours it; invoices + ledger correct |
| **G7** | Release prep | T7.1–T7.7 | Signed AAB in Play closed testing; landing site live with policies |
| **G8** | Production + real money | T2.x prod, T4.1, T4.4 live, T8.x | Section 10 checklist all green |
| **G9** | Launch | Section 9 checklist | Public release |

G3, G4, G5, G6 and G7 can overlap once G1 and G2 (staging) exist (see Section 6).

---

## 3. Task breakdown

Each task lists: **Modules/files** · **Depends on** · **Changes** · **Acceptance criteria** · **Tests**. Paths are relative to the repository root `BK_APP/`. "API" = `bk_events_backend/api`.

### G0 — Safety net

**T0.1 Full backup before anything**
- Files: whole `D:\BK Events` folder; local Postgres (Docker volume)
- Depends on: —
- Changes: zip the folder excluding `node_modules`, `build`, `.dart_tool`, `.next`; `pg_dump` the local DB; copy both to an external drive **and** cloud storage (Google Drive/OneDrive)
- Acceptance: archive restores on another machine; `pg_restore --list` reads the dump
- Tests: restore the zip into a temp folder and run `npm ci && npm test` in API

**T0.2 Add `.gitignore` files**
- Files: new `bk_events_app/.gitignore`, `bk_events_vendor_app/.gitignore`, root `.gitignore`; review `bk_events_backend/api/.gitignore`, `bk_events_admin/.gitignore`
- Depends on: T0.1
- Changes: standard Flutter ignores (`build/`, `.dart_tool/`, `android/key.properties`, `*.jks`, `*.keystore`, `google-services.json` and `GoogleService-Info.plist` (decide per policy), `ios/Pods`); root ignores `*.zip`, `hs_err_pid*.log`, `coverage/`
- Acceptance: `git status --ignored` shows no secrets or build output as untracked-to-add
- Tests: secret scan (gitleaks or `git secrets`) on the working tree returns zero findings

**T0.3 Create one private monorepo**
- Files: repository root `BK_APP/`
- Depends on: T0.2
- Changes: single repo containing the four apps and `docs/` (backend repo has 0 commits; admin's single commit is not worth preserving — record its hash in the first commit message). Push to private GitHub/GitLab; protect `main` (PR + passing CI required)
- Acceptance: fresh clone builds each app following README steps
- Tests: clone into a temp folder, run backend unit tests and `flutter analyze` on both apps

**T0.4 Fix developer machine capacity**
- Owner: founder/developer
- Changes: free ≥ 30 GB on C: (Gradle cache, unused emulators, temp — see earlier session); optionally move `GRADLE_USER_HOME` and the Android SDK to D:
- Acceptance: `flutter build apk --debug` succeeds for both apps
- Tests: build both APKs

**T0.5 Branching and environments policy**
- Files: `docs/17-deployment.md` (append)
- Changes: trunk-based (`main` + short feature branches), tags `vX.Y.Z` for releases, env names `development/staging/production`
- Acceptance: documented and agreed

### G1 — CI and configuration

**T1.1 Backend CI**
- Files: new `.github/workflows/api.yml` (or GitLab equivalent)
- Depends on: T0.3
- Changes: Node 24; `npm ci`, `oxlint`, `tsc --noEmit`, `vitest run --coverage`, `test:db` with a `postgis/postgis:16` service (+ `btree_gist`), `prisma migrate deploy` against the CI DB, `npm audit --audit-level=high`, Docker image build
- Acceptance: pipeline green on `main`; fails on a deliberately broken test
- Tests: the existing 281 unit + 4 DB tests run in CI

**T1.2 Admin CI**
- Files: `.github/workflows/admin.yml`
- Changes: `npm ci`, `eslint`, `tsc --noEmit`, `next build`
- Acceptance: green; build artefact produced

**T1.3 Flutter CI**
- Files: `.github/workflows/apps.yml`
- Changes: `flutter analyze`, `flutter test` for both apps; `flutter build appbundle --release` on tags (signing via CI secrets, T7.2)
- Acceptance: green incl. vendor app (after T1.4)

**T1.4 Per-environment API URL (fix failing test)**
- Files: `bk_events_vendor_app/lib/core/config.dart`, `bk_events_app/lib/core/config.dart`; optional `--dart-define-from-file` JSON per env (`env/staging.json`, `env/production.json`, not containing secrets)
- Changes: restore vendor default to emulator address; builds pass `API_BASE` explicitly; production builds refuse `http://` (assert in `AppConfig`)
- Acceptance: `flutter test` all green in vendor app; release build for production contains `https://api.<domain>/api/v1`
- Tests: existing `chat_reviews_test.dart` passes; new unit test: production config rejects `http://`

**T1.5 Stable dev JWT keys**
- Files: `bk_events_backend/api/.env.example`, README
- Changes: document generating ES256 keys for local dev so restarts don't log everyone out
- Acceptance: API restart keeps app sessions valid locally

### G2 — Infrastructure (staging first, then production)

Recommendation that keeps the architecture: **AWS ap-south-1 (Mumbai)**, API container on **ECS Fargate** behind an ALB, **RDS PostgreSQL 16** (PostGIS + btree_gist available), **S3 + CloudFront**, admin on **Vercel** or a second ECS service. **No Redis for launch** — the code doesn't use it; leave `REDIS_URL` unset if the env schema allows, otherwise point to a minimal instance. Verify that during T2.4.

**T2.1 Cloud account and guardrails** — founder + dev
- Changes: AWS org/account, MFA on root, IAM users/roles, budget alerts (e.g. ₹10k/month), CloudTrail on
- Acceptance: budget alert email received in a test

**T2.2 Database**
- Changes: RDS Postgres 16, Multi-AZ for production (single-AZ OK for staging); automated backups **14 days**, PITR on, deletion protection on; extensions `postgis`, `btree_gist` (as in `prisma/sql/000_extensions.sql`); two DB users — `app` (DML only) and `migrator` (DDL)
- Depends on: T2.1
- Acceptance: snapshot restore into a new instance works; `prisma migrate deploy` by `migrator` succeeds; app runs as `app`
- Tests: restore drill; run `test:db` against a staging copy

**T2.3 Object storage**
- Changes: buckets `bk-public-<env>`, `bk-private-<env>` (private: block public access); CloudFront for public; CORS for presigned PUT from apps/admin; versioning on private bucket
- Files: env `S3_*`, `CDN_BASE_URL`
- Acceptance: app upload → confirm → public URL via CDN; KYC document only via signed URL
- Tests: upload flow on staging; direct public GET to private object returns 403

**T2.4 API service**
- Files: `bk_events_backend/api/Dockerfile` (as-is), task definition
- Changes: ECS service with 1 task (staging) / 2 tasks (prod), health checks on `/health/live` and `/health/ready`, `trust proxy` already set, WebSocket support on ALB (sticky not required — Socket.IO via `websocket` transport only, as apps configure)
- Acceptance: rolling deploy with zero failed health checks; chat works through ALB
- Tests: smoke script — health, OTP send (staging), search, admin login

**T2.5 Secrets**
- Changes: AWS Secrets Manager/SSM for every env var in `config/env.ts`; generate JWT ES256 pair + `JWT_KID`, `OTP_PEPPER`, `ENCRYPTION_KEY` (32 bytes), Razorpay keys, MSG91, Brevo, FCM. **Escrow `ENCRYPTION_KEY` and JWT private key offline** (password manager + sealed copy) — losing `ENCRYPTION_KEY` makes stored PAN/bank numbers unrecoverable
- Acceptance: API starts in `NODE_ENV=production` (env schema refuses dev defaults); no secret in git or task definition plaintext
- Tests: start container with a missing secret → fails fast with the env error

**T2.6 Domain and TLS**
- Changes: domain, DNS (Route 53 or registrar), ACM certificates; `api.`, `admin.`, `www.`; `CORS_ORIGINS` = admin origin; `COOKIE_SECURE=true`
- Acceptance: A+ on SSL Labs; admin cookies `Secure; SameSite=Strict`

**T2.7 Admin hosting**
- Files: `bk_events_admin` (`API_URL` env, proxy in `src/proxy.ts`)
- Acceptance: admin login, CSRF, refresh work over HTTPS on the admin domain

**T2.8 Migration and seed procedure**
- Files: `bk_events_backend/api/package.json` scripts, `docs/17-deployment.md`
- Changes: one-off ECS task runs `prisma migrate deploy` then `db:seed` (reference data only). **Never** `db:seed:demo` / `db:seed:demo-activity` outside development — add a guard: both scripts already refuse `NODE_ENV=production`; also refuse `staging` unless `ALLOW_DEMO=1`
- Acceptance: production DB contains roles, permissions, cities, policy templates, bootstrap admin; zero demo vendors
- Tests: CI runs migrate + seed on an empty DB

**T2.9 Staging → production promotion**
- Changes: same image tag promoted; production deploy requires manual approval
- Acceptance: documented runbook; one dry-run promotion done

**T2.10 Monitoring**
- Files: API `main.ts` (Sentry init), admin `src/app/layout.tsx`/instrumentation, both Flutter `main.dart`
- Changes: Sentry for API/admin/apps with PII scrubbing (phone, email, tokens); CloudWatch alarms (5xx rate, p95 latency, RDS CPU/storage, ECS restarts); uptime check on `/health/ready`; alert to founder + dev phones. Replace Observe placeholder keys or remove the module
- Acceptance: a test exception appears in Sentry within 1 minute with no PII; alarm fires on a forced 5xx burst
- Tests: trigger test error per app

### G3 — Security fixes

**T3.1 Email/password login throttling**
- Files: `API/src/modules/auth/auth.service.ts` (`loginEmail`), reuse pattern from `auth/admin-auth.service.ts:103-121` (failure counting via audit log)
- Depends on: G1
- Changes: count failed logins per account and per IP in a 15-minute window; after 5 per account → 15-minute lock with 429 `RATE_LIMITED`; same generic error message for unknown email and wrong password (already constant-time via dummy hash)
- Acceptance: 6th wrong password within 15 min returns 429; correct password after window works; no account-existence leak
- Tests: unit tests for lock, unlock after window, per-IP cap, generic messages

**T3.2 Edge rate limiting (no new app code)**
- Changes: AWS WAF on ALB: rate-based rules (e.g. 300 req/5 min per IP global; 20 req/5 min per IP on `/api/v1/auth/*`), AWS managed common rule set
- Acceptance: load script from one IP gets 403 after threshold on staging

**T3.3 Enforce admin 2FA in production**
- Files: `API/src/config/env.ts` (superRefine: production requires `ADMIN_MFA_REQUIRED=true`), admin login page already supports TOTP
- Acceptance: production refuses to start with MFA off; every admin enrolled before go-live
- Tests: env unit test (`config/env.spec.ts`)

**T3.4 CREW booking scoping**
- Files: `API/src/modules/vendors/vendor-access.ts` (`VendorContext` + `staffId`), `vendors/vendor-context.guard.ts` (populate), `bookings/booking-queries.service.ts` (`listForVendor`, `detail` for vendor viewer), any vendor booking action that CREW can reach
- Changes: when `role === 'CREW'`, filter `assignedStaffId = staffId OR assignments.some(staffId)`; detail returns 404 for unassigned bookings
- Acceptance: CREW sees only assigned bookings; OWNER/MANAGER/COORDINATOR unchanged
- Tests: unit tests per role; vendor app widget test unaffected

**T3.5 Upload content check**
- Files: `API/src/modules/media/media.service.ts` (confirm step), `infra/storage/storage.service.ts` (ranged GET helper)
- Changes: on confirm, read first 16 bytes and match magic numbers for JPEG/PNG/WebP/PDF/MP4 against declared MIME; mismatch → delete object, mark FAILED, 400
- Acceptance: a `.exe` renamed `.jpg` is rejected; real files pass
- Tests: unit tests with fixture byte headers

**T3.6 Ledger and audit tamper protection**
- Files: new migration `API/prisma/migrations/<ts>_append_only/migration.sql`, `prisma/sql/001_constraints.sql` (keep in sync), `docs/09-database.md`
- Changes: `BEFORE UPDATE OR DELETE` triggers on `ledger_entries` and `audit_logs` raising an exception; confirm app never updates/deletes them (verified: no `ledgerEntry.update/delete`; check `auditLog` likewise before applying)
- Acceptance: direct `UPDATE ledger_entries` fails; all app tests pass
- Tests: DB test (`*.db-spec.ts`) asserting update/delete rejected

### G4 — Payment hardening

**T4.1 Razorpay account (third party)** — founder
- Changes: live KYC; enable webhooks to `https://api.<domain>/api/v1/webhooks/razorpay` for `payment.authorized`, `payment.captured`, `payment.failed`, `order.paid`, `refund.processed`, `refund.failed`, `payment.dispute.created`; set **payment capture = automatic** in dashboard; note settlement cycle
- Depends on: landing site with policies (T7.4), business documents
- Acceptance: live keys issued; webhook secret stored in Secrets Manager

**T4.2 Capture authorized payments (code)**
- Files: `API/src/modules/payments/gateway/payment-gateway.ts` (add `capturePayment(id, amount, currency)` → `POST /payments/:id/capture`), `payments/payments.service.ts` (`verify()`: if status `authorized` → capture then `markCaptured`; webhook `payment.authorized` → same), keep `markCaptured` idempotent as today
- Depends on: G1; Razorpay test keys
- Acceptance: works whether the account auto-captures or not; double events never double-post the ledger
- Tests: unit tests with gateway stub — authorized→capture→captured; already-captured; capture failure → payment stays pending and retried by webhook; amount mismatch rejected (existing)

**T4.3 Webhook verification on staging**
- Changes: register staging webhook with test keys; replay events from the Razorpay dashboard
- Acceptance: each event type stored once in `payment_events`, `processed_at` set; duplicate replay returns `duplicate: true`

**T4.4 Real-money test matrix**
- Owner: QA/dev + founder (live)
- Changes: none (procedure); results recorded in `docs/16-testing.md`
- Cases (each with ledger + invoice checks):
  1. SLOT request → vendor accept → advance → balance → complete → payout eligibility
  2. TEAM instant book → full payment
  3. QUOTE_ONLY RFQ → accept → pay
  4. Customer cancel at each policy tier (refund amount, fee kept)
  5. Vendor cancel (penalty)
  6. Payment after hold expiry (auto-refund or recovery)
  7. Payment failure, then retry with a new key
  8. Duplicate webhook delivery
  9. Coupon booking
  10. Offline balance recorded by vendor
  11. Payout batch → approve → mark paid with UTR
  12. Admin cancel with refund override
- Acceptance: all 12 pass on staging (test mode); cases 1, 2, 4, 11 repeated on production with ₹1–₹10 bookings, then refunded
- Tests: as listed; trial balance (sum of debits = credits) checked after each

**T4.5 Reconciliation check**
- Files: `payments/reconciliation.service.ts` (no change expected)
- Acceptance: daily run on staging shows zero mismatches after T4.4

**T4.6 Payout SOP**
- Files: `docs/13-payments-commission.md` (append "Payout operations")
- Changes: manual bank verification (cancelled cheque/bank proof matched to account holder/PAN), dual approval (maker/checker already enforced in `payouts.service.ts`), weekly batch day, UTR entry
- Acceptance: founder signs off; first live payout follows the SOP

**T4.7 Chargeback stopgap**
- Files: `payments/payments.service.ts` (`process` switch)
- Changes: on `payment.dispute.*` create an admin alert (outbox event → admin notification) and put the booking's vendor payable on hold flag (if a hold flag exists; otherwise alert only)
- Acceptance: test webhook creates an admin notification
- Tests: unit test

### G5 — Messaging

**T5.1 MSG91 (third party + config)** — founder: DLT entity, header, OTP template; dev: set `SMS_PROVIDER=msg91`, `MSG91_*`
- Acceptance: OTP arrives on Jio/Airtel/Vi numbers within 30 s on staging

**T5.2 Email (Brevo)** — founder: account; dev: SPF, DKIM, DMARC for the domain; `EMAIL_PROVIDER=brevo`
- Acceptance: transactional mail lands in inbox (not spam) for Gmail/Outlook

**T5.3 Push in both apps**
- Files: both apps `pubspec.yaml` (`firebase_core`, `firebase_messaging`), `android/app/google-services.json` (per env, not committed if policy says so), `lib/main.dart`, `lib/core/providers.dart` (on sign-in → `POST /me/devices`, on sign-out → `DELETE /me/devices`), notification tap → GoRouter route from payload (`booking_id`, `conversation_id`, `rfq_id`, `ticket_id` — same mapping as `notifications.dart` `InboxItem.route`); Android 13 `POST_NOTIFICATIONS` permission
- Depends on: Firebase project (founder), T1.4
- Acceptance: vendor receives push for new booking request within 10 s with the app closed; tapping opens the booking
- Tests: unit test for payload → route mapping; manual device test on Android 13+

**T5.4 Backend FCM config** — `PUSH_PROVIDER=fcm`, `FCM_SERVICE_ACCOUNT` secret; verify token cleanup on invalid-token responses (check `FcmPushProvider`)
- Acceptance: invalid tokens removed after a failed send

### G6 — Billing model (minimum viable, admin-driven)

Scope matches the audit recommendation: admin sets the model; plan fee collected by payment link or bank transfer and **recorded** by admin. No self-serve purchase or auto-renew in this phase.

**T6.1 Schema**
- Files: `API/prisma/schema.prisma`, new migration, `docs/09-database.md`, `docs/13-payments-commission.md`
- Changes:
  - enum `BillingModel { COMMISSION SUBSCRIPTION }`
  - `Vendor.billingModel` default `COMMISSION`
  - `VendorSubscription`: add `amountMinor`, `paidAt`, `paymentMethod`, `paymentRef`, `invoiceId`
  - `InvoiceKind`: add `SUBSCRIPTION_FEE`
  - ledger account `subscription_revenue`
- Expand-only migration (no drops)
- Acceptance: migration applies on a staging copy; existing data unchanged
- Tests: `test:db` + migrate on CI

**T6.2 Commission snapshot honours billing model**
- Files: `API/src/modules/payments/commissions.service.ts` (`snapshotFor`)
- Changes: plan rule (or plan `commissionDiscountBps`) applies only if `vendor.billingModel = SUBSCRIPTION` **and** a `VendorSubscription` with `status = ACTIVE` covers `now`; otherwise the normal rule chain. Snapshot records `source: 'SUBSCRIPTION_PLAN'` + `subscription_id`
- Acceptance: bookings created before a switch keep their snapshot; after lapse, new bookings use category commission
- Tests: unit tests — commission vendor; active subscription; expired subscription; switch mid-day; vendor override still wins

**T6.3 Admin API**
- Files: new `API/src/modules/payments/subscriptions.service.ts` + controller in `payments` (or `vendors`) module, DTOs, permissions (`commission:write` for plans, `vendor:verify` + `payment:write` for recording payments — confirm permission keys in `common/auth/permissions.ts`)
- Endpoints:
  - `GET/POST/PATCH /admin/subscription-plans`
  - `PUT /admin/vendors/:id/billing-model` — `{model, plan_id?, starts_at?, reason}`
  - `POST /admin/vendors/:id/subscriptions/:sid/payments` — `{amount_minor, method, reference, paid_at}`, **Idempotent**
  - `POST /admin/vendors/:id/subscriptions/:sid/cancel`
- Recording a payment, in one transaction:
  - sets the subscription ACTIVE for the period
  - issues a `SUBSCRIPTION_FEE` invoice with GST (via `invoices.service.ts`)
  - posts the ledger entry: D gateway/bank clearing, C `subscription_revenue`, C `gst_output`
  - writes an audit log entry
- Acceptance: all actions audited; idempotent replay returns same result; ledger balanced
- Tests: unit tests for each endpoint; ledger balance assertion; idempotency replay

**T6.4 Expiry job**
- Files: subscriptions service (interval job using the same `SKIP LOCKED` pattern as `booking-expiry.service.ts`)
- Changes: `ACTIVE` past `ends_at + 7 days grace` → `EXPIRED`; vendor `billingModel → COMMISSION`; notify vendor + admin via outbox
- Acceptance: job safe with 2 API instances; idempotent
- Tests: unit tests with fixed clock

**T6.5 Admin UI**
- Files: `bk_events_admin/src/app/(console)/subscriptions/page.tsx` (plans + subscriptions due/expired), vendor detail `vendors/[id]/page.tsx` (billing card: model, plan, period, record payment, history), sidebar entry in `(console)/layout.tsx`
- Acceptance: admin can switch a vendor to Subscription and back; record a payment; see invoice
- Tests: admin typecheck/lint; Playwright smoke if T-QA1 adopted

**T6.6 Vendor app**
- Files: `bk_events_vendor_app/lib/features/finance/*`
- Changes: read-only billing card (model, plan, renewal date, invoices)
- Acceptance: matches admin data
- Tests: widget test

**T6.7 Docs + CA review** — update `docs/13-payments-commission.md`; CA confirms invoice format and GST for subscription fees (CA-7)

### G7 — Release preparation

**T7.1 Final identity (irreversible)** — founder decides app names; dev sets `applicationId` (e.g. `in.bkevents.customer`, `in.bkevents.partner`), `android:label`, icons, splash
- Files: both `android/app/build.gradle.kts`, `AndroidManifest.xml`, iOS bundle ids
- Acceptance: decided **before** first Play upload (cannot change later)

**T7.2 Release signing**
- Files: both `android/app/build.gradle.kts` (read `key.properties`), `key.properties` (ignored), upload keystore stored in password manager + CI secret; enrol in Play App Signing
- Acceptance: `flutter build appbundle --release` signed with upload key; keystore backed up in two places

**T7.3 Store assets** — icons, feature graphic, screenshots, descriptions (EN), data-safety form, content rating, privacy policy URL
- Owner: founder/designer

**T7.4 Landing website**
- Files: new minimal static site (can be a small Next.js app or static HTML; no booking features)
- Content:
  - what we do, how it works, download links, "List your business"
  - **privacy policy, terms, refund & cancellation policy, vendor terms**
  - **grievance officer** (name, email, phone, address)
  - contact details
- Depends on: lawyer drafts (L-2)
- Acceptance: pages public on `www.<domain>`; linked from Play listing and Razorpay application

**T7.5 In-app legal links**
- Files: customer app `features/profile/profile_screens.dart` (Help & legal section), vendor app `More` screen; login screens already show a terms line — link it
- Acceptance: policies and grievance contact reachable in ≤ 2 taps

**T7.6 Play Console** — organisation developer account (avoids the 12-tester/14-day closed-test rule for new personal accounts; needs D-U-N-S); internal testing → closed testing → production with staged rollout (10% → 50% → 100%)

**T7.7 Production build hygiene** — `usesCleartextTraffic` stays debug-only (already); ProGuard/R8 rules for Razorpay if minify enabled; `versionCode` scheme

### G8 — Operations (minimum)

| Task | Content |
|---|---|
| T8.1 Runbooks | `docs/` additions: incident response, refund handling, payout run, vendor no-show replacement, data-deletion request |
| T8.2 Support channel | Business WhatsApp/phone + support email; SLA; uses existing ticket module |
| T8.3 Access review | Admin users with least-privilege roles (roles already exist) |
| T8.4 Backup drill | Restore last night's RDS snapshot to a scratch instance monthly; first drill before launch |

---

## 4. Third-party and non-developer actions

| ID | Action | Owner | Lead time | Blocks |
|---|---|---|---|---|
| F-1 | Company docs, GSTIN, current account | Founder | — | Razorpay, MSG91, Play org account, invoices (`PLATFORM_GSTIN`) |
| F-2 | Domain + business email | Founder | 1 d | T2.6, T5.2, T7.4 |
| F-3 | AWS account + billing | Founder | 1 d | G2 |
| F-4 | Razorpay live activation + settings | Founder | 3–15 d | T4.1, live payments |
| F-5 | MSG91 + DLT registration | Founder | 7–14 d | T5.1 (OTP for customers) |
| F-6 | Firebase project | Founder/dev | 1 d | T5.3 |
| F-7 | Google Play **organisation** account (D-U-N-S) | Founder | 2–14 d | T7.6 |
| F-8 | Apple developer account (if iOS) | Founder | 3–14 d | iOS release (recommended month 2) |
| F-9 | Brand: names, logo, colours | Founder | 2–5 d | T7.1, T7.3 |
| L-1 | **Funds-flow opinion** (RBI PA rules; Route vs current manual payouts) | Lawyer | 7–10 d | **Live payments** |
| L-2 | Terms, privacy (DPDP), refund policy, vendor agreement, grievance officer appointment | Lawyer + founder | 7–10 d | T7.4, Razorpay, Play |
| CA-1 | GST on convenience fee and commission (rate, SAC, POS) | CA | 7 d | Live invoices |
| CA-2 | Section 9(5) applicability for listed categories | CA | 7 d | Category setup / tax config |
| CA-3 | TCS §52 for registered/unregistered vendors; GSTR-8 | CA | 7 d | Payout deductions |
| CA-4 | TDS §194-O base and PAN-less rate | CA | 7 d | Payout deductions |
| CA-5 | Tax point for advances, cancellations, credit notes | CA | 7 d | Refund invoices |
| CA-6 | E-invoicing threshold monitoring | CA | — | Later |
| CA-7 | Subscription fee invoice and GST | CA | 7 d | T6.3 |

All of these start on **day 1**.

---

## 5. Parallel work lanes

| Lane | Tasks | Notes |
|---|---|---|
| **A. Founder/external** | F-1…F-9, L-1, L-2, CA-1…CA-7 | Starts day 1, runs throughout |
| **B. Platform/DevOps** | T0.x → T1.1–T1.2 → T2.x → T2.10 → T3.2 → T8.4 | Must finish G0 before any other lane writes code |
| **C. Backend** | T1.5, T3.1, T3.3–T3.6, T4.2, T4.7, T5.4, T6.1–T6.4 | Starts after G0/T1.1 |
| **D. Mobile** | T1.3, T1.4, T5.3, T6.6, T7.1–T7.2, T7.5, T7.7 | Starts after G0 |
| **E. Web** | T6.5, T7.4, T2.7 | Starts after G0 |
| **F. QA** | T4.3, T4.4, T4.5, smoke scripts | Starts when staging exists |

Sequential dependencies:
- **T6.3** after T6.1–T6.2
- **T4.4** after T4.2, T2.x (staging), T5.1 (for OTP; email login works meanwhile)
- **live payments** after T4.1 + L-1 + CA-1/3/4
- **T7.6 production** after T7.2–T7.5

---

## 6. Timeline

Working days (d). External lead times overlap with development.

### 6.1 One developer (plus founder handling Lane A)

| Week | Work |
|---|---|
| 1 | G0 (T0.1–T0.5), CI (T1.1–T1.4), dev keys (T1.5) |
| 2 | AWS staging (T2.1–T2.8), secrets, domain, admin hosting |
| 3 | Monitoring (T2.10), security fixes T3.1, T3.3–T3.6, WAF (T3.2) |
| 4 | Payment capture (T4.2), staging webhooks (T4.3), chargeback alert (T4.7) |
| 5 | Push notifications both apps (T5.3–T5.4), MSG91/Brevo config (T5.1–T5.2) |
| 6–7 | Billing model T6.1–T6.6 |
| 8 | Release prep T7.1–T7.5, T7.7; landing site |
| 9 | Real-money matrix (T4.4), reconciliation (T4.5), production environment, backup drill |
| 10 | Closed testing, fixes, runbooks (T8.x), staged rollout |

**One developer: ~10 weeks (~50 working days) to launch.** A 30-day launch is **not realistic** with one developer unless billing model (G6) and push (T5.3) are cut, and even then it's ~6–7 weeks.

### 6.2 Small team (3 developers: backend, mobile, devops/web) + founder + part-time QA

| Week | Lane B (DevOps/Web) | Lane C (Backend) | Lane D (Mobile) | QA |
|---|---|---|---|---|
| 1 | G0, CI, AWS staging start | T1.5, T3.1, T3.3, T3.4 | T1.3, T1.4, T7.1 decisions, T0.4 | Test plan |
| 2 | Staging done, secrets, domain, Sentry, admin hosting, WAF | T3.5, T3.6, T4.2, T4.7, T6.1–T6.2 | T5.3 push, T7.2 signing | Staging smoke tests |
| 3 | Landing site (T7.4), production env | T6.3–T6.4, T5.4 | T6.6, T7.5, T7.7, closed testing upload | T4.3, T4.4 (test mode) |
| 4 | Backup drill, runbooks, go-live infra | Fixes from QA | Fixes, staged rollout | Live ₹1 tests, launch |
| (Admin UI T6.5 shared by Lane B in weeks 2–3) | | | | |

**Small team: 4 weeks is achievable** if Lane A items (Razorpay, DLT, Play org account, lawyer, CA) start on day 1. Biggest schedule risk is external approval time, not code.

---

## 7. Rollback and backup requirements

### Before any change

1. **T0.1 backup exists and has been restored once.**
2. Work only through git branches; merge via PR with green CI; tag every deploy (`api-vX.Y.Z`, `admin-vX.Y.Z`, app `versionCode`).

### Before risky changes

| Change type | Required before | Rollback |
|---|---|---|
| Database migration | RDS manual snapshot; migration tested on a restored copy of staging; **expand-only** (add columns/tables; no drops/renames in the same release) | Redeploy previous image (old code ignores new columns). Restore snapshot only for data corruption — and only with founder approval, because it loses newer bookings |
| Append-only triggers (T3.6) | Snapshot; verify no code path updates `audit_logs`/`ledger_entries` | Migration with `DROP TRIGGER` prepared in advance |
| Payment code (T4.2, T6.x) | Full T4.4 matrix on staging; feature behind env flag where practical | Previous image; webhook events are stored and can be replayed after fix (`payment_events`) |
| Secrets rotation | New secret added alongside old (JWT uses `kid`) | Keep old key valid until all tokens expire |
| `ENCRYPTION_KEY` | **Never rotate without a re-encryption script**; escrowed copy verified | Restore from escrow |
| Infrastructure | Terraform/CDK plan reviewed (or console change log) | Previous task definition revision |
| App releases | Play staged rollout 10% → 100%; force-update not available yet, so APIs must stay backward compatible for older app versions | Halt rollout; fix forward |

### Backup policy (production)

| Data | Method | Retention |
|---|---|---|
| Postgres | Automated backups + PITR; manual snapshot before each migration; monthly restore drill | 14 days automated, manual snapshots 90 days |
| S3 private (KYC, proofs) | Versioning + lifecycle | 1 year (lawyer to confirm KYC retention) |
| Secrets | Secrets Manager + offline escrow (ENCRYPTION_KEY, JWT private key, keystore) | Permanent |
| Code | Git remote + weekly mirror | Permanent |

---

## 8. Production launch checklist

**Code and CI**
- [ ] All four codebases in remote git; `main` protected; CI green
- [ ] 281+ backend unit, DB tests, admin build, both app test suites passing
- [ ] No secrets in git (secret scan clean)

**Infrastructure**
- [ ] Staging and production separated; production deploy needs approval
- [ ] RDS: Multi-AZ, PITR, deletion protection, restore drill passed
- [ ] S3 private bucket blocks public access; CDN for public media
- [ ] TLS on api/admin/www; HSTS; `COOKIE_SECURE=true`
- [ ] Secrets in Secrets Manager; ENCRYPTION_KEY + JWT key + keystore escrowed
- [ ] WAF rate rules active
- [ ] Sentry (API, admin, apps) + CloudWatch alarms + uptime check, alerts reach two people

**Security**
- [ ] Admin MFA enforced; all admins enrolled; least-privilege roles
- [ ] Email login throttling live; CREW scoping live; upload magic-byte check live
- [ ] Ledger/audit append-only triggers applied
- [ ] `npm audit` high/critical = 0

**Payments and finance** (see Section 10)
- [ ] Razorpay live keys; webhooks registered; capture handled
- [ ] Real-money matrix passed; reconciliation clean
- [ ] Payout SOP approved; first payout dry-run done
- [ ] CA and lawyer sign-offs recorded

**Messaging**
- [ ] MSG91 DLT OTP live; Brevo domain authenticated; push working on Android 13+

**Apps and web**
- [ ] Final package IDs, names, icons; release-signed AAB; Play App Signing enrolled
- [ ] Production API URL is HTTPS; no cleartext in release
- [ ] Landing site with privacy, terms, refund policy, vendor terms, grievance officer
- [ ] In-app links to policies and grievance officer
- [ ] Play listing complete (data safety, content rating, privacy URL); staged rollout configured

**Data**
- [ ] Production seeded with reference data only; no demo data; bootstrap admin password rotated after first login
- [ ] Categories, commission rates, subscription plans, policy templates configured by admin

**Operations**
- [ ] Runbooks: incident, refund, payout, vendor no-show, data deletion
- [ ] Support phone/WhatsApp/email live with SLA
- [ ] On-call rota for launch week
- [ ] 50+ verified vendors live in launch city (business target)

---

## 9. Must be resolved before accepting real customer payments

These are hard gates. Real money must not be accepted until **every** item is done:

1. **Funds-flow legal opinion (L-1).** Confirm the platform may collect and hold vendor money and pay out manually, or switch to Razorpay Route before launch.
2. **Payment capture (T4.2 + T4.1).** Authorised payments are captured whether or not auto-capture is on; verified with real ₹1 payments.
3. **Webhooks live and verified (T4.3)** on the production URL with the live secret; duplicate delivery tested.
4. **Real-money test matrix passed (T4.4).** Covers capture, refund at every policy tier, vendor cancel penalty, late payment, payout, and a balanced trial ledger after each case.
5. **CA sign-off (CA-1, CA-3, CA-4, CA-5; CA-2 for categories you launch with).** Fee/commission GST, TCS/TDS rates and the refund credit-note treatment in `common/business-defaults.ts` and `invoices.service.ts` must be confirmed, plus `PLATFORM_GSTIN` and legal name/address set.
6. **Published policies (L-2, T7.4, T7.5).** Refund and cancellation policy, terms, privacy policy and grievance officer must be published and shown before payment; checkout already shows the policy tiers.
7. **Production database protected (T2.2).** Backups and PITR on, a restore drill done, and the ledger append-only trigger applied (T3.6).
8. **Secrets.** Live Razorpay keys and webhook secret must be in the secrets manager only, and ENCRYPTION_KEY escrowed (T2.5).
9. **Admin security.** MFA must be enforced and admin roles reviewed, because admins can cancel bookings, override refunds and mark payouts paid (T3.3, T8.3).
10. **Monitoring with alerts (T2.10)** on payment failures, webhook errors (`payment_events.error`), refund failures and payout failures. The dashboard queue counts already exist and must also alert.
11. **Payout SOP and bank verification (T4.6).** Required before the first vendor payout, which happens after the first event plus the 48-hour dispute window.

---

## 10. Summary

- **Critical path:** G0 (backup + git) → G1 (CI) → G2 (staging) → payment hardening + messaging + billing model in parallel → release prep → real-money tests → launch. External approvals start on day 1, alongside all of this.
- **Effort:**
  - About 50 developer-days for one developer (~10 weeks).
  - About 4 weeks for a 3-developer team if founder actions start immediately.
- **What changes in code:** small, targeted edits in existing modules only:
  - auth throttling
  - CREW scoping
  - upload check
  - capture handling
  - append-only triggers
  - billing model as one new service, one new admin page and one finance card
  - push in the apps
  - config and signing

  No module is rewritten.
- **Next step:** your approval of this plan, then start with **G0 (T0.1 backup, T0.2 `.gitignore`, T0.3 git)**. It changes no application code and removes the largest risk.
