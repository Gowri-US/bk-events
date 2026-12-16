# 18 – Feature Prioritization, Roadmap & Developer Tasks

> §19 items 23–24 + prompt §13. Team assumption **[A]**: 2 Flutter, 2 NestJS, 1 Next.js (full-stack), 1 QA, 1 UI/UX designer (part-time from M3), 1 PM/BA. Durations assume this team; scale linearly with caution.

## 23.0 Feature evaluation (prompt §13)
Value/Complexity: H/M/L.

| Feature | Business value | Tech complexity | Phase | Reason |
|---|---|---|---|---|
| Event creation & linking bookings | H | L | **MVP** | Core differentiator |
| Event budget planner (simple) | H | L | **MVP** | Cheap, sticky |
| Vendor comparison | H | L | **MVP** | Conversion driver |
| Customer–vendor chat | H | M | **MVP** | Indian buyers negotiate; keeps comms on-platform |
| Custom quotation system | H | M | **MVP** (for QUOTE_ONLY + custom catering menus) | Many vendors price per requirement |
| Customer support & disputes | H | M | **MVP** tickets / **P2** dispute console | Trust & money safety |
| Multilingual (en/ml) | H | L–M | **MVP** | Kerala market |
| Complete event package booking (multi-vendor cart) | M–H | H | **P2** | Needs mature single-booking flow first |
| WhatsApp notifications | H | M (BSP approval, templates) | **P2** | High open rates; SMS/push cover MVP |
| Vendor subscriptions | M | M | **P2** | Need liquidity before monetizing vendors |
| Featured listings | M | L | **P2** | Simple revenue once traffic exists |
| Event checklist | M | L | **P3** | Planning engagement |
| Event timeline | M | L | **P3** | |
| Guest management | M | M | **P3** | |
| RSVP tracking | M | M | **P3** | Public links, spam handling |
| Digital invitations | M | M | **P3** | Template design effort |
| Referral system | M | M (fraud) | **P3** | After product–market fit |
| Loyalty points | L–M | M (liability accounting) | **P4** | |
| Virtual 360° tours | M | L if embed URL / H if hosted | **P2 (embed URL)**, P4 hosted | Matterport/Kuula embed is cheap |
| AI service recommendations | M | H (needs data) | **P4** | Rule-based in MVP |
| Automated event planning suggestions | M | H | **Future** | LLM-based planner on top of catalog |

## 23.1 Phase 1 – Foundation & MVP (≈ 22–24 weeks)
**Features:** Auth (OTP, email, Google), profiles; categories with dynamic attributes; vendor onboarding + KYC + admin verification; services/packages/resources; availability for SLOT, CAPACITY, TEAM, VEHICLE, QUOTE_ONLY; search & filters, compare, favourites; events + simple budget; request-to-book, accept/reject, holds; Razorpay advance/balance/full, webhooks, offline balance; cancellation & refunds; commission ledger; manual-approved payouts; reviews; basic chat; push/SMS/email notifications; tickets; admin (dashboard, customers, vendors, categories, services, bookings, finance basics, settings, RBAC, audit); en/ml.

| Sprint (2 wk) | Backend | Flutter | Admin |
|---|---|---|---|
| S0 (wk 0–2) | Repo, CI, Docker, Prisma base, config, logging, error format, auth skeleton | Both apps: architecture skeleton, theme, l10n, Dio client, router, flavors | Next.js shell, auth, layout, data-table kit |
| S1 | Auth (OTP, email, Google, refresh rotation), Users, Settings, cities | Login/OTP/profile (both apps) | Admin login+TOTP, admin users/roles |
| S2 | Categories + attributes + JSON-schema validation; Media uploads | Customer home skeleton, category browse; vendor onboarding wizard | Category tree & attribute builder |
| S3 | Vendors, KYC docs, verification state machine; Notifications infra | Vendor wizard docs/bank; verification status | Verification queue & review |
| S4 | Services, packages, resources, availability rules/overrides/blocks | Vendor service editor, DynamicForm, resource editors | Service moderation |
| S5 | Availability strategies (SLOT, CAPACITY, TEAM, VEHICLE) + exclusion constraints + calendar API; search (trigram, PostGIS, filters) | Vendor calendar; customer search/results/filters/detail | Vendors list/detail |
| S6 | Events, budget; quotes/pricing; booking engine create/accept/reject; holds + sweeper; outbox | Event CRUD & dashboard; availability sheet; checkout (request) | Customers module |
| S7 | Payments (Razorpay orders, verify, webhooks, idempotency), ledger, commission | Razorpay integration, booking detail, pay balance; vendor inbox/accept | Bookings list/detail |
| S8 | Cancellation/refunds, invoices (PDF), RFQ/quotes | Cancel flow, refund tracker, RFQ screens; vendor RFQ | Refunds, payments |
| S9 | Payouts (manual batch), finance APIs, reports | Vendor finance & payouts; compare, favourites, budget planner | Payout batches, dashboard KPIs |
| S10 | Chat (WS), reviews, tickets, notification templates | Chat, reviews, notifications inbox, support | Templates, coupons, banners, settings |
| S11 | Hardening: security review, perf, load tests, audit gaps | Malayalam pass, accessibility, offline cache, crash fixes | Audit log viewer, exports |
| S12 | Pilot UAT (Trivandrum, ~20 vendors), bug fixing, store submission | | |

**Dependencies:** Razorpay account KYC (business entity, GST) — start week 0, takes 2–4 weeks; SMS DLT registration (TRAI) for templates — 1–2 weeks; Google Maps billing; Apple/Google developer accounts; legal T&C, privacy, refund policy, vendor agreement; CA sign-off on tax model.
**Testing:** per 16; concurrency suite mandatory before S8 closes.
**Deliverables:** Customer app (Play Store + App Store), vendor app, admin, API, runbooks, user guides for vendors (Malayalam video).
**Risks:** Razorpay/DLT delays; vendor onboarding slow; scope creep in categories; Malayalam typography QA.

## 23.2 Phase 2 – Complete marketplace (≈ 12 weeks)
Instant booking; multi-vendor cart/checkout groups; ROOM_INVENTORY (hotels/resorts); seasonal/muhurtham pricing rules; site visits & food tasting appointments; WhatsApp notifications; Razorpay Route auto-settlement; saved payment methods; vendor subscriptions + featured listings; 360° tour embeds; vendor staff granular permissions & tasks; booking modifications; admin manual bookings; dispute console; vendor analytics; PostgreSQL RLS.
Dependencies: MVP stable, ≥ 100 active vendors; WhatsApp BSP approval; Route activation.
Risks: cart partial-failure UX; Route onboarding per vendor (KYC of linked accounts).

## 23.3 Phase 3 – Event planning features (≈ 10 weeks)
Checklists (templates per event type), timeline/run-sheet, guest management, RSVP public pages, digital invitations (templates en/ml, share to WhatsApp), referral program, budget analytics, dark mode in apps, calendar export.
Risks: RSVP spam; invitation design quality expectations.

## 23.4 Phase 4 – Advanced business (≈ 12 weeks+)
Loyalty points; AI recommendations (collaborative filtering on bookings/views) & planning assistant (LLM); lead-gen model; advertising placements; multi-state/international (currency, tax engine variants, Stripe adapter); vendor web portal; read replicas, search engine (OpenSearch/Meilisearch) if > 50k services.

## 24. Developer Task Breakdown

### Flutter developers (2) — shared package recommended: `packages/bk_core` (theme, widgets, network, auth, l10n, DynamicForm) used by both apps (Melos workspace)
| Area | Tasks |
|---|---|
| Core | Melos setup; flavors; Dio + interceptors (auth refresh mutex, Idempotency-Key, retry, error mapping); secure storage; GoRouter with auth redirects & deep links; Riverpod codegen conventions; ARB en/ml; theme tokens; Sentry; FCM; analytics (Firebase) |
| Shared widgets | ServiceCard, MoneyBreakdown (en_IN), DateSlotPicker, GuestStepper, FilterSheet, DynamicForm (all attr types), MediaGallery (cached_network_image + blurhash), StatusChip, EmptyState/ErrorBanner/Skeletons |
| Customer | Auth flows; Home aggregate; city picker (geolocator); search/results/map (google_maps_flutter, clustering); detail; availability sheet per booking_model; compare; events CRUD; budget planner (fl_chart); checkout + razorpay_flutter; bookings list/detail; cancel/refund; RFQ; chat (socket_io_client, offline queue); reviews; notifications; support; profile/addresses; account deletion |
| Vendor | Onboarding wizard with document capture (image_picker, file_picker, compression); verification status; dashboard; bookings inbox/detail/actions; calendar (table_calendar / syncfusion community); availability rules editor; service/package/resource editors; menu catalogue; finance & payouts; staff; RFQ quote builder; chat; reviews reply |
| Quality | Widget & golden tests; integration tests (Patrol); performance profiling; accessibility; store listings |

### NestJS developers (2) — split: Dev A *identity, catalogue, vendors, search, notifications, chat*; Dev B *booking engine, availability, payments, ledger, refunds, payouts, reports*
| Area | Tasks |
|---|---|
| Platform | Project scaffold, config (Zod), Prisma + raw SQL migrations, error filter, request id, Pino, throttler (Redis), Helmet, Swagger, health, BullMQ setup, outbox relay, idempotency interceptor, audit interceptor, storage service (pre-signed URLs), Testcontainers harness, seed |
| Dev A | Auth (OTP provider adapter, Google, JWT ES256, refresh rotation), users/addresses, RBAC tables & guards, vendor + KYC + verification state machine, categories & attribute JSON Schema compiler (Ajv), services/packages/media pipeline (sharp, ClamAV), search (tsvector, trigram, PostGIS, facets), favourites, home aggregation, notifications (templates, FCM, SMS, email, preferences), chat (Socket.IO + Redis adapter, masking), reviews, tickets |
| Dev B | Resources & availability rules; strategies (SLOT, CAPACITY, TEAM, VEHICLE, later ROOM); calendar read model + cache; pricing & quotes; booking engine state machine, holds, sweeper, expiry jobs; accept/reject/cancel/complete; RFQ; payments (Razorpay adapter, orders, verify, webhooks), ledger & commission resolution, tax calc (GST/TCS/TDS), invoices PDF, refunds, payouts (RazorpayX), reconciliation job, finance reports, concurrency test suite |
| Shared | Events & budget module; admin endpoints; reports/materialized views; load tests |

### Next.js developer (1)
| Area | Tasks |
|---|---|
| Foundation | App Router layout, auth (cookie + CSRF + TOTP), RBAC menu & `can()` guard, OpenAPI client generation (orval) + TanStack Query hooks, DataTable kit (server pagination, URL filters, export), form kit (RHF + Zod + shadcn), toasts, error boundaries, next-intl |
| Modules | Dashboard (Recharts); customers; vendors + verification review (document viewer); categories tree + attribute builder + form preview; service moderation with diff; bookings + detail timeline + actions; disputes; payments/recon; refunds; payouts batches (2-approver); reports/exports; coupons/banners (mobile preview); templates; settings; admin users/roles; audit logs (JSON diff) |
| Quality | Vitest + MSW tests, Playwright E2E for critical admin flows, accessibility (axe) |

### QA (1) & Designer
QA: test plans per FR, automation of API suite with backend devs, E2E Patrol/Playwright, UAT coordination, release checklist. Designer: design system in Figma (tokens matching 14 §19.0), all screens in 14, Malayalam layouts, app store assets, vendor onboarding guide visuals.
