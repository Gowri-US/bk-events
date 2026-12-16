# BK Events – Multi-vendor Event Services Marketplace

**Read `docs/00-INDEX.md` first** — it maps every topic to one doc file, lists key decisions, canonical enums and open business decisions. Open only the specific doc you need.

## Repo
- `bk_events_app/` – Customer app (Flutter, Riverpod, GoRouter, Dio, feature-first MVVM)
- `bk_events_vendor_app/` – Vendor app (same stack, one app for all vendor categories)
- `bk_events_admin/` – Admin (Next.js App Router, TS, Tailwind, shadcn/ui, TanStack Query, RHF+Zod)
- `bk_events_backend/api/` – API (NestJS 12 ESM modular monolith, Prisma 7 + adapter-pg, PostgreSQL 16, Redis/BullMQ, Vitest). Schema: `prisma/schema.prisma`; raw SQL (exclusion constraints, checks, ledger trigger) in `prisma/sql/` and baked into migrations; local stack: `npm run dev:setup` (Docker: Postgres/PostGIS, Redis, RustFS S3, Mailpit + migrate + seed) then `npm run start:dev` — see `bk_events_backend/api/README.md`
- `docs/` – architecture & requirements (source of truth)

## Non-negotiables
- Never hardcode categories; behaviour comes from `categories.booking_model` + attribute definitions.
- Availability/double-booking enforced in DB (exclusion constraint / conditional updates) inside transactions — see `docs/07-booking-engine.md`.
- Money as integer paise + currency; ledger entries balanced; money/booking POSTs require `Idempotency-Key`.
- Schema changes: update `docs/09-database.md` together with Prisma schema.
- Customers see only own records; vendors only `vendor_id`-scoped records.
