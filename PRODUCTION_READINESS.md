# BK Events — Production Readiness

**Verdict (2026-11-13): NOT READY for production.** Design for production exists in `docs/17-deployment.md`; almost none of it is implemented yet. Evidence from the audit in [PROJECT_AUDIT.md](PROJECT_AUDIT.md).

## Blockers (must all be resolved before launch)

| # | Blocker | Why it blocks | Owner/input needed |
|---|---|---|---|
| 1 | No version control / remote | can't build, review, roll back or recover | you: approve git setup + private remote |
| 2 | Customer app not built | customers can't book or pay | development (XL) |
| 3 | Payment provider not configured or tested | money flow unproven against Razorpay | Razorpay test then live keys, webhook URL |
| 4 | SMS/email/push providers not configured | OTP sign-in and notifications don't reach users | MSG91 (+DLT), Brevo, Firebase |
| 5 | No production infrastructure (hosting, managed Postgres with PostGIS, Redis, S3/CDN) | nowhere to deploy | hosting decision + accounts |
| 6 | No CI/CD pipeline | no repeatable, tested deploys | after #1 |
| 7 | No TLS/domain/DNS | cookies are `Secure`; apps need HTTPS | domain + DNS access |
| 8 | No backups / restore drill | data loss risk | after #5 |
| 9 | No error monitoring / structured logs / alerts | failures go unnoticed | Sentry (or similar) account |
| 10 | HIGH security items (login brute force, CREW over-exposure, admin MFA off) | account takeover / data exposure | development + set `ADMIN_MFA_REQUIRED=true` |
| 11 | Tax: `PLATFORM_GSTIN`, CA sign-off on invoice tax point | legal compliance | GSTIN + CA |

## Checklist

### Environment & configuration
- [x] Env schema validated at boot; staging/production refuse dev secrets, console SMS, missing Razorpay/JWT/GSTIN (`src/config/env.ts`, unit-tested)
- [x] `.env` files gitignored (backend) — confirm for admin/apps once git is initialised
- [ ] Secrets in a secrets manager (JWT ES256 keys, ENCRYPTION_KEY, OTP_PEPPER, Razorpay, MSG91, Brevo, FCM)
- [ ] Separate DB roles: migration (owner) vs runtime (no DDL, no UPDATE/DELETE on `audit_logs`)
- [ ] `COOKIE_SECURE=true`, `ADMIN_MFA_REQUIRED=true`, real `CORS_ORIGINS`, `S3_PUBLIC_ENDPOINT`/`CDN_BASE_URL` set

### Database
- [x] Migrations apply cleanly on Postgres 16 + PostGIS; no drift (verified locally)
- [ ] Managed Postgres with PostGIS, btree_gist, pg_trgm, citext, pgcrypto available
- [ ] Automated daily backups + PITR; restore drill documented
- [ ] Connection pooling (PgBouncer or provider pooler) sized for API instances
- [ ] Migration step in deploy pipeline (`prisma migrate deploy`) before app rollout

### Build & deploy
- [~] API Dockerfile (multi-stage) — written; not yet built successfully (disk space)
- [ ] Admin web container or hosting (Next 16 `next build` OK locally)
- [ ] Flutter release builds: Android signing, iOS provisioning, app-store listings
- [ ] CI: backend lint/test/build/`test:db` with Postgres service; admin lint/build; Flutter analyze/test
- [ ] CD with rollback (docs/17 §22.10)

### Network & security
- [ ] HTTPS everywhere, HSTS (helmet sends it), domain(s) for API/admin/CDN
- [ ] Reverse proxy (`trust proxy` already set to 1 — confirm hop count)
- [ ] WAF / DDoS protection, global rate limiting (Redis-backed)
- [ ] Razorpay webhook endpoint publicly reachable over HTTPS with secret
- [ ] Socket.IO (`/ws`) through proxy with WebSocket upgrade + Redis adapter for >1 instance
- [ ] Upload scanning pipeline before files are public

### Observability
- [ ] Structured JSON logs with request id; log retention
- [ ] Error monitoring (API, admin, apps — Crashlytics for Flutter)
- [ ] Uptime checks on `/health/live` and `/health/ready`
- [ ] Alerts: payment webhook failures, reconciliation mismatches, outbox backlog, failed refunds/payouts (data already surfaced on admin dashboard)

### Performance & scalability
- [x] Booking concurrency correctness under 100 parallel requests (real DB)
- [ ] Load test (k6) to targets in docs/16 §21.5
- [ ] Redis cache for `/home` and search (currently 5-min in-process cache, per instance)
- [ ] Background jobs moved from in-process loops to BullMQ workers (sweeper, outbox relay, reconciliation are safe to run on multiple instances today thanks to SKIP LOCKED / conditional updates, but compete with web traffic)

### Final production verification (before go-live)
- [ ] Release-blocking journeys (docs/16 §21.4) pass on staging with real providers in test mode
- [ ] Security re-test (authz matrix, brute force, upload abuse, CSRF, CORS)
- [ ] Backup restore drill
- [ ] Legal/tax sign-off (invoices, privacy policy/DPDP consent texts)
