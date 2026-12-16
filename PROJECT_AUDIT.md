# BK Events — Project Audit

**Audit date:** 2026-11-13 · **Auditor:** Claude (code + live checks) · **Scope:** whole repo at `D:\BK Events\BK_APP`
**Method:** source inspection, full test/lint/type/build runs, live probes against the local Docker stack (API on :3000, admin on :3001). No business logic, schema or files were changed during this audit (only these four Markdown files were created).

Related files: [TASK_TRACKER.md](TASK_TRACKER.md) · [AUDIT_LOG_IMPLEMENTATION.md](AUDIT_LOG_IMPLEMENTATION.md) · [PRODUCTION_READINESS.md](PRODUCTION_READINESS.md). Architecture docs: `docs/00-INDEX.md`.

Status legend used everywhere: **COMPLETED** (implemented + verified) · **PARTIAL** · **PENDING** · **BLOCKED** · **NEEDS TESTING** · **NEEDS IMPROVEMENT**.
"Verified" below means one of: automated test passing today, live probe today, or manual browser check today. Evidence is cited.

---

## Verification evidence (run on 2026-11-13)

| Check | Result |
|---|---|
| Backend unit tests (`npm test`) | 29 files, **278 passed** |
| Backend e2e (`npm run test:e2e`) | 1 passed (health only) |
| Backend real-DB concurrency (`npm run test:db` on Postgres 16/PostGIS) | **4 passed** — 100 parallel holds on one slot → exactly 1 wins; catering capacity never exceeded; buffers/full-day overlap; released holds stop blocking |
| Backend typecheck / build / lint | clean / OK / 1 warning (test file only) |
| Migrations on real Postgres | 4/4 applied; `prisma migrate diff` shows no drift except intentional raw-SQL indexes |
| Seed | 31 permissions, 6 roles, 4 cities, 3 policy templates, 1 super admin |
| Live smoke (2026-11-13) | phone OTP sign-in → presigned upload to S3 (RustFS) → tampered bytes rejected (400) → confirm → anonymous public read 200 |
| Live security probes | 17/18 pass (see §G); **fail: customer/vendor email login not throttled** |
| Admin web | lint clean, `next build` OK, **0 tests**; password login → dashboard verified in browser |
| Vendor app (Flutter) | `flutter analyze` clean, **29 tests pass**, `flutter build web` OK; **never run on a device or against the live API** |
| Customer app (Flutter) | built 2026-11-13: `flutter analyze` clean, **17 tests pass**, `flutter build web` OK, APK build blocked by low RAM on this PC; **never run on a device or against the live API** |
| Version control | **none**: root & vendor/customer apps not git repos; backend repo 0 commits; admin repo 1 (scaffold) commit |

---

## A. Overall project status

- **Backend API:** feature-complete for the MVP scope in `docs/` (19 modules) and the strongest part of the project. Business rules are unit-tested and the core double-booking guarantee is proven on a real database. It has never been exercised against real third-party services (Razorpay, MSG91, Brevo, FCM) because no keys are configured, and has never run in a production-like environment.
- **Admin web:** all major operational pages exist and use real endpoints; only sign-in → dashboard was verified in a browser today. No automated tests. A few backend admin features have no UI.
- **Vendor app:** most screens built and unit/widget tested, but never run on a phone or against the live API.
- **Customer app:** all MVP screens built on the real API contracts (auth, discovery, booking per model, Razorpay with server verification, bookings, profile, events/budget, RFQ, chat, notifications, reviews, support). Static analysis + unit/widget tests only — not yet exercised end to end. See TASK_TRACKER §8 for the five backend gaps it surfaced.
- **Production:** not deployable yet — no version control, no CI/CD, no production infrastructure, no secrets, no monitoring, no backups.

**Honest completion estimate (MVP launch scope):** backend ≈ 85%, admin web ≈ 75%, vendor app ≈ 65%, customer app ≈ 60% (built, unverified live), DevOps/production ≈ 15%. **Overall ≈ 50%** of what is needed for a safe launch.

## B. Completed (implemented **and** verified)

| Area | Evidence |
|---|---|
| Booking engine core: DB-enforced no double booking (exclusion constraints, conditional capacity updates, transactions) | `test/booking-concurrency.db-spec.ts` 4/4 on real Postgres |
| Database schema + 4 migrations + seed | applied on Postgres 16/PostGIS today; no drift |
| Phone OTP sign-in (customer/vendor apps) incl. per-phone/IP OTP throttling | live smoke + probe (429 after 3 sends) |
| Admin sign-in (password-only per 2026-11-13 decision), httpOnly SameSite=Strict Secure cookies, CSRF double-submit, ADMIN tokens can't call customer APIs | live probes + browser |
| Global input validation (whitelist + reject unknown fields), consistent error envelope with `request_id` | live probe |
| Helmet headers, CORS allow-list | live probe |
| Media upload: presigned PUT bound to type/size/SHA-256, confirm step, public/private buckets | live smoke (tampered upload rejected) |
| Razorpay webhook rejects unsigned requests | live probe (400) |
| Local dev stack (Docker: Postgres/PostGIS, Redis, RustFS, Mailpit) + scripts | brought up and used today |

Everything else is implemented but verified only by unit tests (mocks) → see C and TASK_TRACKER "NEEDS TESTING".

## C. Partially completed

| Task | Works | Missing |
|---|---|---|
| Payments (Razorpay) | order/verify/webhook/capture/ledger/refunds coded + unit-tested (HMAC, idempotent capture, refund retries) | **no keys → never run against Razorpay**; no live webhook test; amount-mismatch alerting untested |
| Notifications | outbox relay, rules, templates (en/ml), preferences, inbox | real providers (MSG91 DLT templates, Brevo, FCM) unconfigured; console only; vendor/customer apps don't register FCM tokens |
| Audit logging | `audit_logs` table + `AuditService` with 76 call sites (admin/vendor mutations) | ip/user-agent/request-id never written (0 of 4 rows today); no login/logout/registration/booking/payment/refund audit; no viewer; not DB-enforced append-only → see [AUDIT_LOG_IMPLEMENTATION.md](AUDIT_LOG_IMPLEMENTATION.md) |
| Admin web | 22 pages wired to real APIs; RBAC menu | no UI for review moderation, notification templates, event types, banners; no tests; only login/dashboard checked in a browser |
| Vendor app | auth, bookings (accept/reject/start/complete/cancel/offline payment), calendar/blocks, earnings/payouts, KYC onboarding, listings editor (dynamic attributes, photos, packages, slots), chat, reviews, team, RFQs | never run on device/live API; no push notifications; no menu-item/add-on/date-override/room-inventory editors; tabs not hidden by role; no Malayalam UI strings; can't start chat from a booking |
| Invoices / GST | numbering, CGST/SGST/IGST, credit notes, PDF rendering unit-tested | never generated against the live DB/S3; tax point & treatment need CA review ([A]) |
| Search & discovery | SQL search, filters, compare, home feed | no customer UI to use it; banners have no admin CRUD |
| Uploads hardening | type/size/checksum binding | no magic-byte sniffing, EXIF stripping, antivirus scan or image variants |
| Vendor staff roles | roles + permissions enforced per endpoint | CREW should see only *assigned* bookings — no assignment filter exists, CREW sees all |
| Dev Docker | deps stack verified | API container (`npm run stack:up`) never completed: build stopped when C: ran out of space |

## D. Pending (not implemented)

- **Customer app:** live end-to-end run; FCM push; forgot/change password, public vendor profile, vendor id in search, customer reminders (backend gaps — TASK_TRACKER §8).
- Admin pages: reviews moderation, notification templates, event types, banners CRUD (backend for banners also missing), settings (permission `settings:write` exists, no API).
- Audit-log viewer (permission `audit:read` exists, no endpoint/UI).
- Brute-force protection for customer/vendor email+password login.
- Background jobs on Redis/BullMQ (Redis runs but is **unused**; sweeper, outbox relay and reconciliation run in-process).
- Structured logging, error monitoring (Sentry or similar), metrics/alerts.
- CI/CD, staging, production infrastructure, TLS/domains, backups/DR (all only *designed* in `docs/17-deployment.md`).
- Admin idle-timeout (docs say 30 min; implemented session = 12 h refresh).
- Push notifications in apps, deep links, offline cache, i18n UI.

## E. Blocked

| Task | Blocker | Needed from you |
|---|---|---|
| Live payments, refunds, reconciliation, settlements | Razorpay test keys + webhook secret | Razorpay test account keys |
| Real SMS OTP | MSG91 key + DLT-registered templates (India) | MSG91 account, DLT entity/template IDs |
| Email / push | Brevo API key; Firebase project + service account | accounts |
| Tax-correct invoices | `PLATFORM_GSTIN`, CA sign-off on tax point/treatment | GSTIN + CA review |
| Production deploy | hosting choice, domain, DNS, secrets manager | decisions + accounts |
| Containerised API verification | disk space on C: (Docker image lives there) | move Docker disk to D: |
| Open business decisions `[D]` in docs/00-INDEX | commission %, partial-refund commission, quote hold time, etc. | decisions |

## F. Critical bugs & defects

| # | Severity | Finding | Impact | Status |
|---|---|---|---|---|
| 1 | CRITICAL (process) | **No version control** (no commits for backend, vendor app, docs; root not a repo) | total loss on disk failure; no review/rollback; can't deploy via CI | open |
| 2 | HIGH | Customer app built but not verified end to end | booking/payment path unproven on device | partial |
| 3 | HIGH | Customer/vendor email login has no rate limit/lockout (12 wrong passwords → all 401, no 429) | credential stuffing / brute force | open |
| 4 | HIGH | CREW staff see all vendor bookings (no assignment scoping) | over-exposure of customer data inside vendor teams | open |
| 5 | MEDIUM | Audit logs never record IP/UA/request id; no auth/booking/payment audit; table mutable by app DB user | weak forensics/compliance | open |
| 6 | MEDIUM | Upload content not verified (declared MIME trusted; no AV/EXIF) | malicious or privacy-leaking files | open |
| 7 | MEDIUM | Dev JWT keys are ephemeral → every API restart signs everyone out (dev only; prod requires keys) | dev friction | open |
| 8 | LOW | Razorpay webhook error body `{"error":"invalid signature"}` doesn't use the standard envelope | inconsistency | open |
| 9 | LOW | Admin session 12 h vs documented 30-min idle timeout | doc/implementation mismatch | open |
| — | fixed 2026-11-13 | Init migration contained a stray CLI log line (failed on every fresh DB) | — | fixed |
| — | fixed 2026-11-13 | Missing `S3_ENDPOINT` defaulted to real AWS in development | — | fixed |
| — | fixed 2026-11-12 | Month ranges overflowed (`setMonth`) in tax report / commission invoices / statements | — | fixed |

## G. Security findings

| Severity | Finding | Recommendation |
|---|---|---|
| CRITICAL | No version control / no protected history of security-sensitive code | `git init`, commit, push to a private remote today |
| HIGH | No throttling on `/auth/email/login` (and no global rate limiter) | add `@nestjs/throttler` (Redis store) globally + per-account lockout like admin |
| HIGH | Admin sign-in is password-only (product decision 2026-11-13); admins can approve payouts/refunds and see PII | set `ADMIN_MFA_REQUIRED=true` in staging/production (already supported) |
| HIGH | CREW booking over-exposure | add booking-assignment model + filter, or remove CREW read access until then |
| MEDIUM | Audit trail not tamper-resistant; missing IP/UA/request-id | see AUDIT_LOG_IMPLEMENTATION.md |
| MEDIUM | Upload content trust (no magic bytes/AV/EXIF strip) | async scan worker (ClamAV), sniff type, strip EXIF, quarantine until clean |
| MEDIUM | No secrets manager / prod key management (JWT, ENCRYPTION_KEY default in dev) | env validation already fails fast in staging/production; provision secrets via manager |
| LOW | Webhook error format; admin session length vs docs | align |
| OK (verified) | SQL injection: all raw SQL parameterised; only constant savepoint names use `$executeRawUnsafe` | — |
| OK (verified) | CSRF on cookie auth, CORS allow-list, helmet, cookie flags, validation whitelist, unsigned webhook rejected, upload checksum binding | — |
| OK (code + tests) | Passwords argon2; refresh-token rotation with reuse detection; PAN/bank/TOTP AES-256-GCM; vendor scoping via `X-Vendor-Id` guard; customer ownership filters | add live authorization tests (customer A vs B, vendor A vs B) |

## H. Audit logging status

Exists and is used for most admin and vendor mutations, but incomplete. Full gap analysis and plan: [AUDIT_LOG_IMPLEMENTATION.md](AUDIT_LOG_IMPLEMENTATION.md).

## I. Production readiness

**Not ready.** Blocking: no VCS/CI, customer app not verified end to end, unconfigured payment/SMS/email/push providers, no production infrastructure/TLS/backups/monitoring, HIGH security items above. Details and checklist: [PRODUCTION_READINESS.md](PRODUCTION_READINESS.md).

## J. Remaining work roadmap (summary)

Complexity: S (≤1 day) · M (2–4 days) · L (1–2 weeks) · XL (2+ weeks). Full checklist in TASK_TRACKER.md.

1. **Critical fixes** — VCS + private remote (S); move Docker disk / verify API container (S).
2. **Security** — login throttling + global rate limit on Redis (M; dep: Redis client); CREW scoping (M; dep: schema change); MFA on in prod (S); upload scanning pipeline (L; dep: BullMQ).
3. **Core business** — customer app live E2E run + backend gaps (M); admin missing pages (M); vendor app device run + push + remaining editors (L; dep: Firebase).
4. **Audit logging** — request context + auth/booking/payment events + DB append-only + viewer (M–L; dep: none).
5. **Testing** — API e2e journeys against real DB (L); live Razorpay sandbox tests (M; dep: keys); admin E2E (Playwright) (M); Flutter integration tests on emulator (M).
6. **Performance** — Redis cache for search/home, BullMQ workers, k6 load tests (L).
7. **Deployment** — CI (M), staging + prod infra, TLS, secrets, backups, monitoring (L–XL; dep: hosting decisions).
8. **Final verification** — release-blocking journeys (docs/16 §21.4) on staging, security re-test, restore drill (M).
