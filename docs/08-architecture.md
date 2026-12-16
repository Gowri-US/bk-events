# 08 – System Architecture & Backend Modules

> §19 items 12–13, prompt §8 and §18 decisions 1, 3, 12–15.

## 12. System Architecture

```mermaid
flowchart TB
  subgraph Clients
    CA[Customer App<br/>Flutter]
    VA[Vendor App<br/>Flutter]
    AW[Admin Web<br/>Next.js]
  end
  CDN[Cloudflare CDN + WAF<br/>DNS, TLS, cache images]
  subgraph VPS["App host (Docker Compose)"]
    NG[Nginx reverse proxy<br/>TLS, rate limit, gzip]
    API[NestJS API<br/>REST /api/v1 + WebSocket /ws]
    WK[NestJS Worker<br/>BullMQ consumers, cron, outbox relay]
    ADM[Next.js admin<br/>SSR node]
  end
  PG[(PostgreSQL 16<br/>+ PostGIS, pg_trgm, btree_gist)]
  RD[(Redis 7<br/>cache, BullMQ, rate limit, WS pub/sub)]
  S3[(S3-compatible storage<br/>public-media / private-docs)]
  IMG[imgproxy / sharp worker<br/>thumbnails, WebP]
  subgraph External
    RZP[Razorpay]
    FCM[Firebase Cloud Messaging]
    SMS[SMS/OTP provider<br/>MSG91 / 2Factor]
    WA[WhatsApp BSP<br/>Gupshup/Interakt P2]
    EM[Email: SES / Brevo]
    GM[Google Maps / Places]
    SEN[Sentry]
  end
  CA & VA & AW --> CDN --> NG
  NG --> API & ADM
  ADM --> API
  API --> PG & RD & S3
  WK --> PG & RD & S3
  API -. enqueue .-> RD
  WK --> RZP & FCM & SMS & WA & EM
  RZP -- webhooks --> NG
  API --> GM
  S3 --> IMG --> CDN
  API & WK & ADM --> SEN
```

Key points:
- **Same NestJS codebase**, two entrypoints: `main.ts` (HTTP + WS) and `worker.ts` (queues, cron). Scale them independently.
- Media uploads: client gets **pre-signed PUT URL** → uploads directly to S3 → `POST /media/confirm` → worker generates variants. API never streams large files.
- WebSocket (Socket.IO with Redis adapter) for chat & live booking status; push for offline users.
- Search: PostgreSQL (pg_trgm + GIN on names, PostGIS for distance, `search_vector` tsvector) – no Elasticsearch until > ~50k services (decision: cost).

## 13. Module Dependency Diagram

```mermaid
flowchart LR
  Auth --> Users
  Customers --> Users
  Vendors --> Users
  VendorVerification --> Vendors
  Services --> Vendors & Categories
  Packages --> Services
  Resources --> Vendors
  Availability --> Resources
  BookingEngine --> Availability & Packages & Services & Categories & Coupons & Settings
  Bookings --> BookingEngine & Events
  Payments --> Bookings
  Refunds --> Payments
  Commissions --> Bookings & Settings
  Payouts --> Commissions & Vendors
  Reviews --> Bookings
  Chat --> Users
  Invitations --> Events
  GuestManagement --> Events
  Reports -.read models.-> Bookings & Payments & Payouts
  Admin --> AuditLogs
  Notifications:::infra
  AuditLogs:::infra
  Settings:::infra
  classDef infra fill:#eee,stroke:#999
```
Infra modules (Notifications, AuditLogs, Settings, Storage, Queue, Outbox) are used by many; arrows omitted. Notifications is **only** called via domain events (outbox), never directly from domain services → no cycles.

Rules (enforced by `eslint-plugin-boundaries` / dependency-cruiser):
1. A module exposes a public service + DTOs from `index.ts`; other modules never import its repository/Prisma models directly.
2. Cross-module side effects through domain events (`EventEmitter2` in-process + outbox for durable).
3. No circular imports; `Bookings` ↔ `Payments` cycle broken by events (`payment.captured` → BookingEngine handler).

## 13.1 Backend folder layout (`bk_events_backend/`)
```
src/
  main.ts, worker.ts, app.module.ts
  common/ (guards, interceptors, filters, decorators, pipes, pagination, money, i18n, idempotency)
  infra/ (prisma, redis, queue, storage, outbox, mailer, sms, push, maps, razorpay)
  modules/<name>/
     <name>.module.ts, controllers/, services/, dto/, events/, policies/, <name>.repository.ts, __tests__/
prisma/ schema.prisma, migrations/, sql/ (raw: exclusion constraints, triggers, views)
test/ e2e/, concurrency/, fixtures/
```

## 13.2 Module responsibilities

| # | Module | Responsibilities | Depends on |
|---|---|---|---|
| 1 | AuthModule | OTP send/verify (rate limited), email/pwd, Google, JWT issue, refresh rotation, sessions, device FCM tokens, logout | Users, Notifications(SMS), Redis |
| 2 | UsersModule | Core user identity, identities (phone/email/google), roles, profile, addresses, deletion/anonymization | Settings |
| 3 | CustomersModule | Customer profile extras, favourites, recently viewed, preferences | Users |
| 4 | VendorsModule | Vendor org, profile, categories, service areas, bank accounts, staff (vendor_staff), vendor-scoped RBAC | Users, Categories |
| 5 | VendorVerificationModule | KYC docs, verification state machine, reviewer workflow, document access (signed URLs) | Vendors, Storage, AuditLogs |
| 6 | CategoriesModule | Category tree, booking_model, attribute definitions, capacity ranges, package templates, tax mapping, event types | Settings |
| 7 | ServicesModule | Service listings, attribute values validation (Ajv from category schema), media, moderation states, search indexing | Vendors, Categories, Storage |
| 8 | PackagesModule | Packages, items, add-ons, menu catalogue, pricing rules | Services |
| 9 | ResourcesModule | Halls, teams, vehicles, drivers, room types, kitchens; resource groups; service↔resource links | Vendors |
| 10 | AvailabilityModule | Rules, overrides, blocks, inventory rows, calendar read models, strategies (`SlotStrategy`, `CapacityStrategy`, `TeamStrategy`, `VehicleStrategy`, `RoomInventoryStrategy`) | Resources |
| 11 | EventsModule | Customer events, budget allocations, manual expenses, checklist & timeline (P3) | Customers |
| 12 | BookingsModule | Booking queries (customer/vendor/admin views), booking documents, notes, assignments | BookingEngine, Events |
| 13 | BookingEngineModule | Quotes, create, holds, state machine, accept/reject, confirm, cancel, expire, modifications, RFQ/quotes | Availability, Packages, Coupons, Settings |
| 14 | PaymentsModule | Payment schedules, Razorpay orders, verify, webhooks (idempotent), offline payments, invoices/receipts | Bookings (events), Razorpay |
| 15 | RefundsModule | Refund computation, execution, tracking | Payments |
| 16 | CommissionsModule | Commission rule resolution, ledger (`ledger_entries`), tax (GST on commission, TCS, TDS) | Settings |
| 17 | PayoutsModule | Eligibility, payout batches, Razorpay Route/RazorpayX, statements | Commissions, Vendors |
| 18 | ReviewsModule | Reviews, sub-ratings, moderation, vendor replies, aggregate rating | Bookings |
| 19 | ChatModule | Conversations, messages, WS gateway, masking, attachments | Users, Storage |
| 20 | NotificationsModule | Template rendering (i18n), channels (push, SMS, email, WhatsApp), preferences, inbox, retries | Settings |
| 21 | CouponsModule | Coupon definitions, validation, redemption (atomic usage counters) | Settings |
| 22 | InvitationsModule (P3) | Invite templates, rendering, public share links | Events, Storage |
| 23 | GuestManagementModule (P3) | Guests, groups, RSVP public endpoints | Events |
| 24 | ReportsModule | KPIs, materialized views refresh, CSV exports (async jobs) | read-only |
| 25 | SupportModule | Tickets, disputes, SLA timers | Bookings |
| 26 | AdminModule | Admin users, roles/permissions, admin-only aggregate endpoints | Users, AuditLogs |
| 27 | AuditLogsModule | Interceptor-based audit writer, query API | – |
| 28 | SettingsModule | Typed platform settings (key/value JSON + Zod), cities, languages, feature flags; cached in Redis | – |
| + | Infra: Storage, Queue, Outbox, Media (image processing), Health | | |

## 18. Architectural Decisions (system-level)

### AD-01 Multiple vendor categories on one platform (#1)
- **Chosen:** metadata-driven categories (`categories` + `category_attributes` + `booking_model`), generic `services`/`packages`/`resources`, JSONB attribute values validated against JSON Schema generated from attribute definitions.
- Alternatives: (a) table per category (`auditoriums`, `caterers`…) – strong typing but every new category = migration + code + app release; (b) pure EAV rows – flexible but painful queries. JSONB+GIN gives flexibility with indexable filters.
- Trade-off: complex category logic (availability) is code (strategies), but limited to ~6 booking models, not N categories.

### AD-03 Multiple services per vendor
Vendor (org) 1–N services, 1–N resources, N–M service↔resource. Staff belong to vendor. Auditorium company with 3 halls = 3 resources, typically 3 services (or 1 service with hall choice).

### AD-12 Multiple locations
- `cities` (with state, country, timezone, currency) and `localities` reference tables; services have `location geography(Point)` + `city_id`; vendors have `service_areas` (city list or radius).
- Search by city or radius (`ST_DWithin`). Expansion = add rows, not code.

### AD-13 Scale without microservices
- Modular monolith; horizontal scale API containers behind Nginx (stateless; sessions in JWT/Redis; WS via Redis adapter).
- Read replicas for reports/search when DB CPU > 60%.
- Extract candidates later (only if justified): Notifications, Search, Chat — boundaries already isolated via events.
- Avoid: Kubernetes, Kafka, Elasticsearch at launch.

### AD-14 Data consistency
- Single PostgreSQL = ACID for booking + payment + ledger in one transaction.
- Exclusion constraints and conditional updates (07 §11.3).
- Transactional outbox for side effects; idempotency keys for client retries; webhook dedupe.
- Double-entry ledger: every money movement = balanced entries; nightly invariant check (`sum(debits)=sum(credits)` per booking) alerts.

### AD-15 International expansion
- Money: `amount_minor BIGINT` + `currency CHAR(3)` everywhere; FX not mixed within a booking.
- Tax engine behind interface `TaxCalculator` (India GST impl first); `countries` table drives tax regime, phone format, payment gateway choice (`PaymentGateway` interface: Razorpay now, Stripe later).
- i18n: translatable columns `jsonb` (`{"en": "...", "ml": "..."}`), locale-aware formatting; timezones per city/event.
- Addresses: flexible `address jsonb` + structured `city_id`, `postal_code`.
