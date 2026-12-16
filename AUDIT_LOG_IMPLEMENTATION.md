# Audit Logging — Current State & Implementation Plan

**Status:** PARTIAL (inspected 2026-11-13). Extend the existing mechanism — do **not** add a second one.

## 1. What exists today (evidence)

| Piece | Where | Notes |
|---|---|---|
| Table `audit_logs` | `prisma/schema.prisma` (model `AuditLog`), migration `20261111000000_init` | columns: `id` bigint identity, `actor_id`, `actor_type` (CUSTOMER/VENDOR/ADMIN/SYSTEM), `action`, `entity`, `entity_id`, `before` jsonb, `after` jsonb, `ip` inet, `user_agent`, `request_id`, `created_at`; indexes `(entity, entity_id)` and `(actor_id, created_at desc)` |
| Writer | `src/infra/audit/audit.service.ts` (`AuditService.record(actor, action, entity, entityId, {before, after}, tx?)`) | global module; supports writing inside the business transaction (pass `tx`) |
| Usage | 76 call sites | admin & vendor mutations (see list below) |
| Security use | `admin-auth.service.ts` | admin lockout (5 failures / 15 min) is computed from `admin.login_failed` rows |
| Related trails (not audit logs) | `booking_status_history`, `payment_events`, `vendor_verification_logs`, `outbox_events`, `ledger_*` | business history; kept as is |
| Permission | `audit:read` in `src/common/auth/permissions.ts` (granted to SUPER_ADMIN, OPERATIONS_ADMIN, FINANCE_ADMIN) | **no endpoint uses it** |

**Actions currently recorded:** `admin.login`, `admin.login_failed`, `admin.mfa_enrolled`, `admin_user.create|update|reset_mfa`, `role.create|update`, `category.*`, `category_attribute.*`, `capacity_range.*`, `event_type.*`, `commission_rule.create`, `coupon.create|update|activate|deactivate`, `customer.suspend|reactivate|anonymize`, `vendor.register|update|submit|activate|commission_override|<verification action>`, `vendor_document.add|remove|view`, `vendor_bank.add`, `vendor_staff.invite|update`, `service.create|update|delete|resources|<moderation>`, `service_media.add|remove`, `package.*`, `addon.*`, `cancellation_policy.*`, `resource.*` (create/update/delete/rules/override/inventory/block/unblock), `review.reply|report|<moderation>`, `ticket.update`, `dispute.review|resolve`, `payout.request|batch|paid|<transition>`, `reconciliation.resolve`.

## 2. Gaps (verified)

| Gap | Evidence |
|---|---|
| `ip`, `user_agent`, `request_id` never populated | live DB 2026-11-13: 0 of 4 rows have `ip`; `AuditService.record` doesn't accept request context (admin login stores IP inside `after` JSON instead) |
| No success/failure columns | outcome only implied by action name (`*_failed`) |
| No actor role / actor roles snapshot | only `actor_type` |
| Not audited: customer/vendor login, logout, registration, failed customer/vendor logins, OTP abuse, refresh-token reuse | `auth.service.ts` has no audit calls |
| Not audited: booking create/cancel/status changes, payment initiation/success/failure, refunds | covered only by `booking_status_history` / `payment_events` (not in the unified trail, no IP/actor context) |
| Not audited: admin booking cancel with refund override, invoices issued, reports exported, admin data exports | |
| No viewer (API or UI) | no controller for `audit:read`; no admin page |
| Not append-only at DB level | app DB user owns the table → can `UPDATE`/`DELETE`; no trigger/REVOKE |
| No retention/partitioning policy | table will grow unbounded |
| Sensitive-data guard is by convention only | callers choose what goes into `before/after` |

## 3. Implementation plan

### 3.1 Schema (migration + `docs/09-database.md` update)
- Add columns: `actor_roles text[]`, `outcome varchar(10) not null default 'SUCCESS'` (SUCCESS|FAILURE), `failure_reason text`, `app varchar(10)` (CUSTOMER|VENDOR|ADMIN|SYSTEM), `vendor_id uuid null` (vendor-scoped events).
- Indexes: `(created_at desc)`, `(action, created_at desc)`, `(actor_type, created_at desc)`, `(vendor_id, created_at desc)`; BRIN on `created_at` if partitioned later.
- **Append-only enforcement:** trigger `audit_logs_no_update_delete` raising on UPDATE/DELETE; `REVOKE UPDATE, DELETE, TRUNCATE ON audit_logs FROM app_role` once the app connects with a non-owner role (production plan: separate migration role vs runtime role).
- Optional later: monthly partitions + archival to object storage (retention decision needed — suggest 7 years for money actions per tax law, 1–2 years for others).

### 3.2 Request context
- `AsyncLocalStorage` request context set by a Nest middleware: `request_id` (reuse the id the exception filter already puts in error envelopes), `ip` (`req.ip`, trust proxy already on), `user_agent` (truncated 500), actor from JWT.
- `AuditService.record` reads the context automatically → every existing call site gains IP/UA/request id with no signature change. Add optional `{ outcome, failureReason, vendorId }`.

### 3.3 Redaction (never store secrets)
- Central `redact()` applied to `before/after`: drop keys matching `password|pass_hash|token|secret|otp|code|authorization|cookie|account_no|pan|card|cvv|signature|mfa`; keep last4 where useful.
- Unit test asserting redaction on representative payloads.

### 3.4 New events to record

| Domain | Actions |
|---|---|
| Auth | `auth.login` / `auth.login_failed` (customer & vendor; phone/email/google), `auth.logout`, `auth.register`, `auth.refresh_reuse_detected`, `auth.otp_rate_limited`, `admin.logout` |
| Users | `user.profile_update`, `user.phone_change`, `user.delete_request`, admin `admin_user.*` (exists) |
| Bookings | `booking.create`, `booking.<state event>` (accept/reject/start/complete/cancel/expire), `booking.admin_cancel` (with refund override amount) — write in the same transaction as `booking_status_history` |
| Payments | `payment.order_created`, `payment.captured`, `payment.failed`, `payment.offline_recorded`, `refund.created`, `refund.processed`, `refund.failed`, `webhook.signature_invalid` |
| Vendors | approval/rejection (exists), bank changes (exists), staff (exists) |
| Config | commission rules (exists), coupons (exists), roles (exists), notification templates, banners/settings (when built), `report.export`, `invoice.issue` |

Reliability: business change + audit row in **one transaction** where a transaction exists (pattern already supported via `tx`). For auth events outside transactions, write synchronously; failures to write audit must log an error and alert but not block sign-in.

### 3.5 Admin viewer (`audit:read`)
- API `GET /admin/audit-logs?actor_id&actor_type&action&entity&entity_id&outcome&from&to&cursor&limit` — keyset pagination on `(created_at, id)`; max range 92 days; `GET /admin/audit-logs/{id}` detail with before/after diff.
- Admin page `/audit-logs`: filters (user, role, action, entity, outcome, date range), table, detail drawer with JSON diff; CSV export (itself audited).
- Vendor-facing slice later: vendors see their own `vendor_id` events only.
- Viewing audit logs is itself audited (`audit.view` for exports).

### 3.6 Tests
- Unit: context capture, redaction, outcome/failure.
- DB test: UPDATE/DELETE on `audit_logs` fails.
- E2E: login success/failure rows; booking cancel writes status history + audit atomically; viewer requires `audit:read` (403 otherwise).

## 4. Task checklist
- [ ] Request-context middleware (ALS) + `AuditService` reads context — **M**
- [ ] Redaction helper + tests — **S**
- [ ] Migration: new columns, indexes, append-only trigger; update docs/09 — **S** (dep: approval to change schema)
- [ ] Auth events (customer/vendor/admin login/logout/register/failures) — **M**
- [ ] Booking & payment/refund events in-transaction — **M**
- [ ] Remaining config events (templates, exports, invoices) — **S**
- [ ] Admin API + page for audit logs — **M**
- [ ] Runtime DB role without UPDATE/DELETE on audit_logs (prod) — **S** (dep: deployment setup)
- [ ] Retention/archival policy decision + job — **M** (dep: business decision)
