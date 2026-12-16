# 17 – Deployment & DevOps

> §19 item 22 + prompt §16. Principle: single VPS + managed DB first; no Kubernetes/microservices at launch. Costs approximate **[A]**.

## 22.1 Environments
| Env | Purpose | Hosting | Data |
|---|---|---|---|
| Local | Dev | `docker compose -f docker-compose.dev.yml` (postgres+postgis, redis, minio, mailpit) + apps run natively (hot reload) | Seed script (Kerala cities, categories, demo vendors) |
| Staging | QA/UAT, Razorpay test mode | 1 VPS (2 vCPU/4 GB) running everything incl. Postgres container; daily dump | Anonymized/seed |
| Production | Live | App VPS (4 vCPU/8 GB) + Managed PostgreSQL + Managed/self Redis + S3 | Real |

## 22.2 Production topology (launch)
```mermaid
flowchart LR
  U[Users] --> CF[Cloudflare DNS/WAF/CDN<br/>Full-strict TLS]
  CF --> NG[Nginx container]
  subgraph VPS[App VPS - Docker Compose, Mumbai region]
    NG --> API1[api x2 replicas]
    NG --> ADM[admin Next.js]
    WK[worker x1]
    PROM[node-exporter + promtail]
  end
  API1 & WK --> PG[(Managed PostgreSQL 16<br/>2 vCPU/4GB, PITR)]
  API1 & WK --> RD[(Redis 7<br/>managed or container w/ AOF)]
  API1 & WK --> S3[(S3-compatible: AWS S3 ap-south-1<br/>or Cloudflare R2)]
  CF --> S3
```
Suggested providers (India latency): AWS Lightsail/EC2 Mumbai, DigitalOcean Bangalore, or Hetzner (cheaper, EU latency ~150 ms — acceptable for admin, not ideal for app). Managed PG: DigitalOcean Managed / AWS RDS (db.t4g.medium) / Neon.

Est. monthly: VPS ₹4,000 · Managed PG ₹5,000 · Redis ₹1,300 (or ₹0 container) · S3+CDN ₹1,000 · email/SMS usage-based · Sentry free/team ₹2,200 · backups ₹500 → **≈ ₹12–15k**.

Scale path: (1) bigger VPS → (2) second app VPS behind Cloudflare LB → (3) PG read replica for reports/search → (4) separate worker host → (5) only then container orchestration (ECS/Fly) if ops burden justifies.

## 22.3 Docker
- `bk_events_backend/Dockerfile`: multi-stage (node:22-alpine build → `npm ci --omit=dev` runtime), non-root user, `prisma generate` at build; same image runs `node dist/main.js` or `node dist/worker.js`.
- `bk_events_admin/Dockerfile`: Next.js `output: 'standalone'`.
- `deploy/docker-compose.prod.yml`: services `nginx, api (replicas 2), worker, admin, redis (optional), promtail`; healthchecks (`/health/live`, `/health/ready` checks DB+Redis); restart `unless-stopped`; resource limits.
- Images pushed to GHCR, tagged `sha-<git>` + semver.

## 22.4 Nginx & domains
| Domain | Target |
|---|---|
| `api.bkevents.in` | Nginx → api:3000 (REST, `/ws` upgrade) |
| `admin.bkevents.in` | Nginx → admin:3001 (+ Cloudflare Access optional) |
| `cdn.bkevents.in` | S3/R2 public bucket via Cloudflare |
| `bkevents.in` | Marketing site / deep link landing (`/.well-known/assetlinks.json`, `apple-app-site-association`) |
Nginx: TLS with Cloudflare origin cert (or Let's Encrypt via certbot), HTTP/2, gzip/brotli, `client_max_body_size 2m`, `limit_req zone=api 20r/s burst=40`, stricter zone for `/auth/otp`, real IP from Cloudflare headers, WebSocket upgrade, `/webhooks/razorpay` raw body passthrough.

## 22.5 CI/CD (GitHub Actions; monorepo with path filters)
```mermaid
flowchart LR
  PR[PR] --> L[lint+typecheck] --> UT[unit] --> IT[integration Testcontainers] --> SEC[semgrep, audit, gitleaks, trivy] --> OK[required checks]
  M[merge to main] --> BLD[build images → GHCR] --> MIG[migrate staging] --> DS[deploy staging] --> E2E[smoke + E2E] --> GATE{manual approve}
  GATE --> BK[pre-deploy DB snapshot] --> MP[prisma migrate deploy prod] --> DP[deploy prod: pull, rolling restart api replicas] --> SM[smoke tests] 
```
- Flutter: Codemagic or GitHub Actions → build flavors (dev/staging/prod) → Firebase App Distribution (staging) → Play Console internal/closed track → production staged rollout (10%→50%→100%); iOS via TestFlight. Version via `--build-name/--build-number`.
- Deploy mechanism: SSH action runs `docker compose pull && docker compose up -d --no-deps api` one replica at a time (zero-downtime with Nginx upstream health).

## 22.6 Configuration & secrets
- 12-factor env vars, validated at boot by Zod (`ConfigModule` fails fast). Examples: `DATABASE_URL, REDIS_URL, JWT_PRIVATE_KEY, JWT_KID, RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET, RAZORPAY_WEBHOOK_SECRET, S3_*, FCM_SERVICE_ACCOUNT, SMS_API_KEY, EMAIL_API_KEY, GOOGLE_MAPS_KEY, ENCRYPTION_MASTER_KEY, SENTRY_DSN`.
- Storage: GitHub Environments secrets → written to server `/opt/bk/.env` (600) at deploy, or Doppler/Infisical. Never committed (`.env.example` only).
- Flutter: `--dart-define-from-file=env/prod.json` (only public keys: API base URL, Maps key restricted by package/SHA, Razorpay key_id).

## 22.7 Database migrations
- Prisma Migrate; raw SQL (exclusion constraints, triggers, partial indexes, RLS) in migration `.sql` files.
- Rules: expand → migrate data → contract across ≥ 2 releases; no destructive change in same release as code depending on it; long index builds `CREATE INDEX CONCURRENTLY` in separate migration; migrations run as a separate CI step before rolling deploy.
- Seed: idempotent `prisma/seed.ts` for reference data (categories, cities, roles, permissions, templates).

## 22.8 Observability
| Concern | Tool |
|---|---|
| Errors | Sentry (backend, admin, Flutter with release + source maps/debug symbols) |
| Logs | Pino JSON → Promtail → Grafana Loki (Grafana Cloud free tier) ; request_id correlation |
| Metrics | Prometheus metrics endpoint (`prom-client`): HTTP latency, queue depth, holds expired, booking conflicts (409 rate), webhook lag; Grafana dashboards |
| Uptime | Better Stack / UptimeRobot on `/health/ready`, admin, webhook endpoint |
| Alerts | 5xx > 1% 5 min, p95 > 1 s, queue lag > 2 min, webhook failures, payout failures, ledger imbalance, DB CPU > 80%, disk > 80%, backup missed |
| Business | Daily Slack/email digest: bookings, GBV, failed payments |

## 22.9 Backups & DR
- Managed PG: automated daily snapshots + PITR 7 days (RPO ≤ 15 min).
- Extra: nightly `pg_dump -Fc` encrypted (age/GPG) → separate provider bucket (e.g. Backblaze B2) 30 days + monthly 12 months.
- S3: versioning + lifecycle; KYC bucket cross-region replication (P2).
- Redis: not a source of truth (AOF on for queues); loss tolerated (outbox + sweeper).
- Quarterly restore drill to staging; runbook documents RTO ≤ 4 h steps.

## 22.10 Rollback
- App: redeploy previous image tag (`IMAGE_TAG=sha-prev docker compose up -d`) — < 5 min.
- DB: backward-compatible migrations make app rollback safe; destructive rollback only via PITR (last resort, decided by on-call lead).
- Mobile: feature flags (from `/app/config`) to disable broken features server-side; staged rollout halt; force-update min version for critical fixes.

## 22.11 Local → production flow
1. Dev branch → local compose + tests → PR.
2. CI green + review → merge to `main`.
3. Auto deploy to staging + migrations + E2E smoke.
4. QA sign-off → release tag `vX.Y.Z` → manual approval → prod snapshot → migrate → rolling deploy → smoke → monitor 30 min.
5. Mobile release trains bi-weekly; backend can deploy daily.
