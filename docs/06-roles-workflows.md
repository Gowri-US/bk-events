# 06 – Roles & Permissions, Business Workflows

> §19 items 9–10. Enforcement design in 12-auth-security.md.

## 9. Roles & Permissions

### 9.1 Role catalogue
| Scope | Role | Description |
|---|---|---|
| Customer app | CUSTOMER | Any registered user; owns events, bookings, reviews |
| Vendor app | VENDOR_OWNER | Created vendor; full rights on own vendor org |
| | VENDOR_MANAGER | All operational rights, no bank/payout/staff-owner changes |
| | VENDOR_COORDINATOR | Bookings, calendar, chat |
| | VENDOR_CREW | Assigned bookings only (read + status/task updates) |
| | VENDOR_ACCOUNTANT | Finance read, statements |
| Admin | SUPER_ADMIN | Everything incl. admin users, roles, settings |
| | OPERATIONS_ADMIN | Customers, bookings, services, disputes, support |
| | FINANCE_ADMIN | Payments, refunds, payouts, commissions, tax reports |
| | VENDOR_SUPPORT_ADMIN | Vendor verification, vendor tickets, service review |
| | CONTENT_MANAGER | Categories (presentation), banners, coupons (create, not fund-approve), templates, CMS |
| System | SYSTEM | Background jobs, webhooks (actor in audit) |

### 9.2 Permission naming
`<resource>:<action>[:scope]` e.g. `booking:read:own`, `booking:accept:vendor`, `refund:approve`, `payout:execute`, `vendor:verify`, `category:write`, `settings:write`, `audit:read`. Roles = permission sets stored in DB (`roles`, `permissions`, `role_permissions`); vendor staff roles are vendor-scoped (`vendor_staff.role` + optional overrides).

### 9.3 Permission matrix (key actions)
| Action | Cust | V-Owner | V-Mgr | V-Coord | V-Crew | V-Acct | SA | Ops | Fin | VSup | Content |
|---|---|---|---|---|---|---|---|---|---|---|---|
| Create event / booking request | own | – | – | – | – | – | ✓ | ✓(manual P2) | – | – | – |
| Cancel booking | own | own vendor | own vendor | – | – | – | ✓ | ✓ | – | – | – |
| Accept/reject request | – | ✓ | ✓ | ✓ | – | – | – | ✓ | – | – | – |
| View customer phone | own | after confirm | after confirm | after confirm | assigned | – | ✓ | ✓ | – | – | – |
| Manage services/packages | – | ✓ | ✓ | – | – | – | ✓ | hide only | – | review | – |
| Manage calendar/blocks | – | ✓ | ✓ | ✓ | – | – | ✓ | ✓ | – | – | – |
| View earnings | – | ✓ | – | – | – | ✓ | ✓ | – | ✓ | – | – |
| Payout request / bank change | – | ✓ | – | – | – | – | ✓ | – | approve | – | – |
| Manage staff | – | ✓ | ✓(not owner) | – | – | – | ✓ | – | – | – | – |
| Verify vendors | – | – | – | – | – | – | ✓ | – | – | ✓ | – |
| Refund override | – | – | – | – | – | – | ✓ | request | approve | – | – |
| Payout execute | – | – | – | – | – | – | ✓ | – | ✓ | – | – |
| Categories/attributes | – | – | – | – | – | – | ✓ | – | – | – | ✓ (no booking_model change) |
| Commission/tax settings | – | – | – | – | – | – | ✓ | – | ✓ | – | – |
| Coupons/banners | – | own coupons P2 | – | – | – | – | ✓ | – | approve funding | – | ✓ |
| Admin users / roles | – | – | – | – | – | – | ✓ | – | – | – | – |
| Audit logs | – | – | – | – | – | – | ✓ | own module | own module | own module | – |

## 10. Business Workflows

### 10.1 Booking status model (decision)
Prompt lists 13 statuses mixing *fulfilment* and *money*. Decision: two orthogonal fields.

- `bookings.status`: `DRAFT, PENDING_VENDOR_APPROVAL, REJECTED, EXPIRED, AWAITING_PAYMENT, CONFIRMED, IN_PROGRESS, COMPLETED, CANCELLED, DISPUTED`
- `bookings.payment_status`: `UNPAID, PARTIALLY_PAID, PAID, REFUND_PENDING, PARTIALLY_REFUNDED, REFUNDED`

UI label mapping: "Accepted" = AWAITING_PAYMENT right after vendor accept; "Partially paid" = CONFIRMED + PARTIALLY_PAID; "Refund pending/Refunded" = CANCELLED + REFUND_PENDING/REFUNDED. *Why:* avoids state explosion (a confirmed booking can be partially paid, then in progress, then disputed); alternative single enum rejected.

```mermaid
stateDiagram-v2
  [*] --> DRAFT
  DRAFT --> PENDING_VENDOR_APPROVAL: submit (hold created)
  DRAFT --> AWAITING_PAYMENT: submit instant-book (P2)
  PENDING_VENDOR_APPROVAL --> AWAITING_PAYMENT: vendor accepts
  PENDING_VENDOR_APPROVAL --> REJECTED: vendor rejects
  PENDING_VENDOR_APPROVAL --> EXPIRED: no response 48h
  PENDING_VENDOR_APPROVAL --> CANCELLED: customer withdraws
  AWAITING_PAYMENT --> CONFIRMED: advance captured
  PENDING_VENDOR_APPROVAL --> CONFIRMED: vendor accepts, online payment off (13 §18.11)
  DRAFT --> CONFIRMED: submit instant-book, online payment off
  AWAITING_PAYMENT --> EXPIRED: payment window lapsed
  AWAITING_PAYMENT --> CANCELLED: customer cancels
  CONFIRMED --> IN_PROGRESS: event start (job) / vendor starts
  CONFIRMED --> CANCELLED: cancel per policy
  IN_PROGRESS --> COMPLETED: vendor marks / auto at end+24h
  IN_PROGRESS --> DISPUTED: issue raised
  COMPLETED --> DISPUTED: issue within 48h
  DISPUTED --> COMPLETED: resolved (with/without partial refund)
  DISPUTED --> CANCELLED: resolved full refund
  REJECTED --> [*]
  EXPIRED --> [*]
  CANCELLED --> [*]
  COMPLETED --> [*]
```

### 10.2 Request-to-book (primary MVP flow)
```mermaid
sequenceDiagram
  participant C as Customer App
  participant API as Backend
  participant DB as PostgreSQL
  participant V as Vendor App
  participant RP as Razorpay
  C->>API: GET /availability (service, date, slot, guests)
  API->>DB: strategy.check()
  API-->>C: available + price quote (quoteId, 10 min)
  C->>API: POST /bookings (quoteId, eventId, Idempotency-Key)
  API->>DB: TX: re-check, insert booking(PENDING_VENDOR_APPROVAL), SOFT hold (no lock, expires 48h)
  API-->>C: 201 booking
  API->>V: push "New request"
  V->>API: POST /vendor/bookings/{id}/accept
  API->>DB: TX: HARD hold (exclusion constraint), status=AWAITING_PAYMENT, expires now+30m
  API->>C: push "Accepted – pay advance within 30 min"
  C->>API: POST /bookings/{id}/payments (type=ADVANCE)
  API->>RP: create order (amount, receipt=paymentId)
  API-->>C: order_id
  C->>RP: checkout
  RP->>API: webhook payment.captured (signed)
  API->>DB: TX: idempotent insert payment event, payment=CAPTURED, convert hold→allocation, status=CONFIRMED, ledger entries
  API->>C: push/SMS/email confirmation + invoice
  API->>V: push "Booking confirmed"
```
Client also calls `POST /payments/{id}/verify` with Razorpay signature for fast UI; webhook remains source of truth; both paths are idempotent.

### 10.3 Vendor onboarding
```mermaid
flowchart LR
  A[Register OTP] --> B[Wizard: business, docs, bank] --> C[PENDING]
  C --> D[UNDER_REVIEW by Vendor Support]
  D -->|ok| E[APPROVED] --> F[Create service → admin review → PUBLISHED] --> G[ACTIVE]
  D -->|issues| H[REJECTED with field reasons] --> I[Resubmit] --> D
  G -->|policy breach| J[SUSPENDED] -->|cleared| G
```

### 10.4 Custom quotation (QUOTE_ONLY & custom menus)
1. Customer creates RFQ (category, event, brief, budget, attachments) → sent to 1–5 chosen vendors.
2. Vendor responds with quote (line items, validity ≤ 14 days, terms) — status `QUOTED`.
3. Customer may negotiate in chat; vendor can revise (versioned).
4. Customer accepts → system runs availability check → booking created directly in `AWAITING_PAYMENT` (vendor pre-accepted) with hold 30 min… extended to 24 h for quotes **[D]**.
5. Other vendors' quotes auto-closed (`DECLINED_BY_CUSTOMER`).

### 10.5 Balance payment
- Reminder schedule: D-14, D-10, D-7 (due), D-5, D-3 (escalate to vendor + support).
- If unpaid at D-3: vendor may (a) accept offline payment at venue, (b) cancel with customer-at-fault policy. Never auto-cancelled by system **[D]**.

### 10.6 Cancellation
```mermaid
flowchart TD
  S[Cancel request] --> W{Who?}
  W -->|Customer| P[Compute refund via snapshot policy tiers on days_to_event]
  W -->|Vendor| V[Full refund to customer + vendor penalty ledger entry + rating impact]
  W -->|Admin| A[Choose policy or override amount + reason]
  P & V & A --> T[TX: status=CANCELLED, release allocations, create refund rows, reverse ledger]
  T --> R[Razorpay refund per original payment, newest first]
  R -->|webhook refund.processed| D[payment_status=REFUNDED/PARTIALLY_REFUNDED]
```
Snapshot rule: policy stored in `bookings.policy_snapshot` at creation; later vendor edits don't affect it.

### 10.7 Completion, review, payout
`CONFIRMED → IN_PROGRESS` (job at event start) → vendor marks completed or auto 24 h after end → 48 h dispute window → ledger `vendor_payable` becomes eligible → payout batch → review request push to customer (day +1, reminder day +7).

### 10.8 Dispute
Customer/vendor raises dispute (reason codes: no-show, quality, overcharge, damage) → `DISPUTED`, payouts for this booking frozen → Ops collects evidence via ticket → resolution: none / partial refund / full refund / vendor penalty → audit + both notified. SLA: first response 24 h, resolution 7 days.

### 10.9 Hold expiry & release (system)
BullMQ delayed job per hold at `expires_at` + a sweeper every minute (`UPDATE booking_holds SET status='EXPIRED' WHERE status='ACTIVE' AND expires_at < now()` with `FOR UPDATE SKIP LOCKED`). Both are idempotent. Bookings moved to `EXPIRED`, notifications sent.
