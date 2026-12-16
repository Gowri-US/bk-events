# BK Events API

NestJS 12 (ESM) · Prisma 7 + PostgreSQL 16/PostGIS · Redis · S3 (RustFS locally). Architecture and rules live in `../../docs/` (start at `docs/00-INDEX.md`).

## Local development

Prerequisites: Node 24, Docker Desktop.

```bash
cp .env.example .env          # first time only
npm install
npm run dev:setup             # starts Postgres/Redis/S3/Mailpit, migrates, seeds
npm run start:dev             # API on http://localhost:3000 (health: /health/ready)
```

To create the first admin, set `BOOTSTRAP_ADMIN_EMAIL` and `BOOTSTRAP_ADMIN_PASSWORD` in `.env` before `npm run db:seed`. The authenticator is enrolled at first sign-in on the admin web.

| Script | What it does |
|---|---|
| `npm run deps:up` | Start dependencies and wait until healthy; create S3 buckets |
| `npm run deps:down` | Stop them (data kept) |
| `npm run deps:reset` | Stop and **delete all local data** (volumes) |
| `npm run deps:logs` | Follow container logs |
| `npm run stack:up` / `stack:down` | Same as deps, plus the API built and run in a container (migrated + seeded) |
| `npm run db:migrate` / `db:seed` | Apply migrations / seed reference data |
| `npm run db:seed:demo` | **Local only, opt-in.** Demo catalogue: event types, 3 categories (SLOT venue, TEAM photography, QUOTE_ONLY decor), vendor "Kochi Events Co (demo)" (vendor-app login `+919000000001`, OTP in the API log) and 3 published Kochi services. Idempotent; refuses `NODE_ENV=production` |
| `npm test` · `npm run test:e2e` | Unit / e2e tests (no database needed) |
| `npm run test:db` | Real-database concurrency tests (set `INTEGRATION_DATABASE_URL`, e.g. the local DB) |

| Service | URL | Login |
|---|---|---|
| Postgres | `localhost:5432` (or `PG_HOST_PORT` from `.env`) db `bk_events` | `bk` / `bk` |
| Redis | `localhost:6379` | – |
| S3 (RustFS) API / console | http://localhost:9000 · http://localhost:9001 | `bkminio` / `bkminio123` |
| Mailpit | http://localhost:8025 | – |

### Mobile apps against the local API

The Android emulator reaches the host at `10.0.2.2`. The apps default to `http://10.0.2.2:3000/api/v1`. Files are uploaded straight to S3 with presigned URLs, so put these in `.env` (then restart the API):

```
S3_PUBLIC_ENDPOINT=http://10.0.2.2:9000
CDN_BASE_URL=http://10.0.2.2:9000/bk-public
```

For a physical phone on the same Wi-Fi, set `S3_PUBLIC_ENDPOINT=lan` (dev only: the API reads the laptop's current Wi-Fi IP on every upload, so changing networks needs no edit or restart; uploads go through the API port, so only port 3000 must be reachable) and start the app with `scripts/run-phone.ps1` from the repo root. The app address lives in ONE place: `API_BASE` in `bk_events_vendor_app/.env` (customer app uses the same file) — edit it when the Wi-Fi changes.

### Admin web

`cd ../../bk_events_admin && npm run dev` → http://localhost:3001 (proxies `/api/v1` to the API).

## Notes

- SMS, email and push use console providers in development; OTP codes are printed in the API log.
- Razorpay is optional locally; set test keys in `.env` to exercise payments.
- Schema changes: edit `prisma/schema.prisma`, add a migration (`npm run db:migrate:dev`), and update `docs/09-database.md`.
