# 16 – Testing & QA Strategy

> §19 item 21 + prompt §15.

## 21.1 Pyramid & tooling
| Layer | Scope | Tools | Gate |
|---|---|---|---|
| Unit (backend) | Domain services, strategies, pricing, commission, refund calc, state machine | Jest, ts-mockito | 90% lines in booking-engine, payments, commissions, refunds; 70% others |
| Integration (backend) | Module + real PostgreSQL/Redis (Testcontainers), Prisma migrations applied, raw SQL constraints | Jest + Testcontainers | All green on PR |
| API / contract | HTTP-level against running app; OpenAPI schema validation; auth & permission matrix tests | Supertest, `jest-openapi`, Schemathesis (fuzz, nightly) | PR |
| Concurrency | Parallel booking/payment races on real DB | Custom Jest harness with `Promise.all` over N connections + k6 | PR (fast set), nightly (heavy) |
| Flutter unit/widget | ViewModels (Riverpod `ProviderContainer` overrides), widgets, golden tests for key screens (en+ml, light) | flutter_test, mocktail, golden_toolkit | 70% VM coverage |
| Flutter integration/E2E | Critical journeys on emulator vs staging | `integration_test` + Patrol (native dialogs, permissions) | Nightly + release |
| Admin | Components & hooks; E2E flows | Vitest + Testing Library + MSW; Playwright | PR (unit), nightly (E2E) |
| Security | SAST, deps, DAST, authZ matrix | Semgrep, npm audit, Trivy, OWASP ZAP baseline, gitleaks | PR / nightly |
| Load | Search, availability, booking write, webhook burst | k6 | Pre-release |
| DB | Migration up on prod snapshot copy, constraint tests, backup restore drill | pg_dump restore, `prisma migrate deploy` | Release / quarterly |
| Payments | Razorpay test mode + webhook simulator | Razorpay test keys, recorded fixtures | PR (mocked), staging (real test mode) |

## 21.2 Critical scenario: two customers, same auditorium, same slot
Setup: Hall H (EXCLUSIVE, buffers 120/90), slot Evening 2026-12-20 15:00–23:00. Customers A and B.

| # | Scenario | Steps | Expected |
|---|---|---|---|
| T1 | Both request simultaneously | A & B `POST /bookings` in parallel (50 iterations) | Both 201 PENDING_VENDOR_APPROVAL (SOFT holds, no allocation); vendor sees conflict banner on both |
| T2 | Vendor accepts both concurrently (two devices) | Parallel `accept(A)` and `accept(B)` | Exactly one 200 AWAITING_PAYMENT; other 409 SLOT_UNAVAILABLE; exactly 1 row in `resource_allocations` status HELD |
| T3 | Instant-book race (P2) | 100 parallel instant bookings for same slot | Exactly 1 HELD; 99 × 409; no 5xx; DB constraint violations counted = 99 |
| T4 | Overlap via buffer | A has Evening 15–23 confirmed; B requests Morning 06–14 with buffer_after 90 for B → blocked range ends 15:30 overlaps A's blocked start 13:00 | B accept → 409; check shows Morning unavailable |
| T5 | Full day vs half-day | Full day held; Morning accept | 409 |
| T6 | Hold expiry then other accept | A accepted, does not pay 30 min; sweeper releases; vendor accepts B | B gets HELD; A booking EXPIRED; notification sent |
| T7 | Late payment after expiry, slot free | A pays at 31 min | Webhook re-reserves → CONFIRMED |
| T8 | Late payment after expiry, slot taken by B | A pays after B HELD | A CANCELLED LATE_PAYMENT_CONFLICT, full auto refund, B unaffected |
| T9 | Confirm auto-rejects others | A confirmed; B still pending | B → REJECTED reason SLOT_TAKEN, B notified with alternatives |
| T10 | Vendor block vs pending accept race | Vendor blocks date while accepting A | One wins; never both |
| T11 | Customer cancel vs vendor accept race | Parallel | Booking row lock → deterministic final state, no orphan HELD allocation (invariant query) |

Harness sketch:
```ts
const results = await Promise.allSettled(range(100).map(() => api.post(`/vendor/bookings/${ids[i]}/accept`)));
expect(results.filter(ok).length).toBe(1);
expect(await db.$queryRaw`SELECT count(*) FROM resource_allocations WHERE resource_id=${hall} AND status IN ('HELD','CONFIRMED')`).toBe(1);
```
Invariant checks after every concurrency test: no overlapping active allocations (query with `&&`), inventory counters ≥ 0 and ≤ total, every CONFIRMED booking has allocations, ledger balanced.

## 21.3 Other real-world scenarios
| Area | Scenarios |
|---|---|
| Catering capacity | Capacity 1,000 plates; 3 concurrent bookings of 400 → exactly 2 succeed; override day to 1,500 → third succeeds |
| Rooms | 10 deluxe rooms; booking 2 nights × 6 rooms and another 3 nights × 5 rooms overlapping one night → second fails atomically (no partial nights reserved) |
| Team pool | 2 photo teams; 3 events same evening different locations → 2 succeed; travel buffer causes 4th at nearby time to fail |
| Vehicle | Vehicle free but driver busy → unavailable |
| Payments | Webhook duplicated 5× → single capture, single ledger txn; webhook before verify; verify before webhook; signature invalid → 400 + no state change; amount mismatch → alert & hold |
| Refunds | Tier boundaries (exactly 30 days / 29d23h in IST); multiple payments partial refunds; Razorpay refund failure retry |
| Commission | Category vs vendor override vs plan; platform vs vendor coupon effects; rounding to paise |
| Auth | Refresh reuse detection revokes family; customer A requests B's booking → 404; vendor staff CREW sees only assigned; suspended vendor's listings hidden |
| OTP | Rate limits; expired; 3 attempts lock |
| Upload | Wrong MIME disguised (.jpg with PDF bytes) rejected; 11 MB image rejected; EXIF stripped |
| i18n | Malayalam long strings don't overflow (golden tests); numbers formatted `en_IN` |
| Time | Event at 23:30 IST stored correctly in UTC; slot crossing midnight |
| Offline | Mobile shows cached bookings; chat queue sends on reconnect |

## 21.4 E2E journeys (release blocking)
1. Customer: register → create wedding event → search halls for date → compare → request → (vendor accepts) → pay advance → confirmed → pay balance → completed → review.
2. Vendor: register → KYC → admin approves → create hall service → slots → publish → accept request → offline balance → complete → payout received.
3. Cancellation with refund to completion of `refund.processed`.
4. Admin: verify vendor, moderate service, resolve dispute with partial refund, run payout batch.

## 21.5 Load targets (k6, staging sized like prod)
| Scenario | Target |
|---|---|
| Search mixed filters | 100 rps, p95 < 500 ms, error < 0.1% |
| Availability check | 50 rps, p95 < 300 ms |
| Booking writes (accept/pay) | 20 rps contended on 10 resources, p95 < 800 ms, 0 double bookings |
| Webhook burst | 200 events in 10 s processed < 60 s |
| WebSocket | 2,000 concurrent connections, message latency p95 < 300 ms |

## 21.6 QA process
Environments dev → staging (prod-like, Razorpay test) → prod. Test cases in a TCMS (Qase/TestRail) linked to FR IDs. Bug severity S1–S4; release blocked on open S1/S2. UAT with 5 pilot vendors (2 halls, 1 caterer, 1 photographer, 1 travel) in Trivandrum before public launch.
