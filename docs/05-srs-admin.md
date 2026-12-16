# 05 – Admin Web SRS (Next.js)

> §19 item 8. Project `bk_events_admin/` (Next.js App Router, TypeScript, Tailwind, shadcn/ui, TanStack Query + Table, React Hook Form + Zod, next-intl, Recharts). Auth via backend (httpOnly cookie session for admin: access JWT + refresh in secure cookies, CSRF token).

## 8.1 Structure
```
src/
  app/(auth)/login, (dashboard)/layout.tsx  (sidebar + topbar, RBAC-filtered menu)
  app/(dashboard)/{dashboard,customers,vendors,verifications,categories,services,bookings,payments,refunds,payouts,commissions,coupons,banners,reviews,support,disputes,reports,settings,admins,audit-logs}/
  components/ui (shadcn), components/data-table, components/forms
  lib/api (typed client generated from OpenAPI), lib/auth, lib/rbac (can(permission))
  hooks/, schemas/ (zod)
```
Every list page: server-side pagination, filters synced to URL, column visibility, CSV export (permissioned), bulk actions where safe.

## 8.2 Requirements

### C1 Dashboard (MVP)
KPI tiles: customers, vendors (total/active/pending approval), services, bookings (total/confirmed/cancelled), GBV, commission revenue, pending payouts, refund requests open. Charts: bookings per day (30d), GBV & commission per month, bookings by category, top cities. Tables: approvals queue (oldest first), disputes open, failed webhooks/payout failures. Date range + city filter. Data from `reports` module (materialized daily + live today).

### C2 Customers (MVP)
List (search name/phone/email, filters: status, city, signup date, has bookings). Detail tabs: profile, events, bookings, payments, refunds, reviews, tickets/complaints, audit. Actions: edit (limited fields), suspend/reactivate (reason), force logout, anonymize (DPDP request).

### C3 Vendors (MVP)
List with status, categories, city, rating, GBV. Verification queue: side-by-side document viewer (signed URLs, watermark), field-level approve/reject with reason, checklist (GST active per GST portal lookup – manual MVP, PAN-name match, bank proof match, FSSAI for catering). Actions: approve, reject, request resubmission, suspend (hides listings, existing bookings continue unless admin cancels), reactivate, set commission override, assign subscription plan (P2). Detail tabs: profile, documents, services, resources, bookings, finance (ledger, payouts), reviews, staff, audit.

### C4 Categories (MVP)
Tree editor (main → sub), drag sort, icon/image upload, translations (en/ml), `booking_model`, default commission, tax config (SAC code, GST rate), attribute builder (key, label i18n, type, unit, options, required, filterable, searchable, show_on_card, validation min/max/regex, group), capacity ranges, package template (price model allowed, required item fields), default cancellation policy templates. Versioning: attribute changes never delete stored values; deprecated attributes hidden.

### C5 Services (MVP)
Review queue (new + edited published services where changes touch media/name/description — price edits auto-approved). Actions: approve, reject (reason), feature (P2 with date range & slot), hide, remove (policy violation). Performance: views, enquiries, bookings, conversion.

### C6 Bookings (MVP)
Search by booking code (`BKE-2026-000123`), filters date range/event date/category/vendor/customer/status/payment status/city. Detail: full timeline (status history), price snapshot, payments, refunds, chat transcript (read with audit), notes. Actions (permission-gated): cancel with refund override, extend hold, mark dispute, resolve dispute (refund split), add internal note, manual booking creation (P2, flows through same engine with `source=ADMIN`).

### C7 Finance (MVP)
- Transactions (Razorpay payments) with reconciliation status (matched to settlement report).
- Commissions report by vendor/category/period.
- Vendor payable ledger; payout batches: generate → review → approve (finance-admin, 2nd approver above ₹5L **[D]**) → execute → status.
- Refunds queue: auto (policy) and manual (admin override needs reason, finance approval above ₹50k).
- Tax: GST on commission (output), TCS collected, TDS 194-O deducted — monthly reports for filing (GSTR-8 data, 26Q data).
- Payments page: completed payments (online, recorded by vendors, subscriptions) with filters and totals.
- Commission / Subscription page: toggle between the two; commission log (Due/Paid, set as paid), plans, subscription log, add subscription for a vendor (online or cash), set as paid, cancel.
- Settings page: online payment on/off (13 §18.11).
- Listings page: accepted-vendor dropdown filters the list and adds a product for that vendor.
- Reconciliation: daily job imports Razorpay settlements → mismatches list.

### C8 Configuration (MVP)
Commission defaults, booking policies (hold durations, response SLA, advance bounds, balance due days), cancellation templates, refund rules, taxes & fees (GST rates per SAC, convenience fee), coupons (code, type %, flat, cap, min order, validity, usage limits, per-user limit, category/vendor/city scope, funded by), banners (placement, city, schedule, deep link), notification templates (per event × channel × language, variables), languages, general (support phone, emails, maintenance mode, app min versions for force update), event types & budget split templates, cities/localities.

**Push notifications page:** Send (title, message, optional image, customers/vendors/both, optional area, optional app link, log of what was sent) and Settings (phone push, instant in-app alerts, booking and subscription reminders with their time, chat, reviews). Booking and payment updates cannot be switched off. Phones need Firebase: docs/22-push-setup.md. **Banners:** title and area (city) can be changed after creation.

### C9 Admin security (MVP)
Admin users CRUD (super admin only), roles: SUPER_ADMIN, OPERATIONS_ADMIN, FINANCE_ADMIN, VENDOR_SUPPORT_ADMIN, CONTENT_MANAGER, plus custom roles (permission picker). 2FA TOTP mandatory for admins. IP allowlist optional. Audit log viewer: actor, action, entity, before/after diff, IP, UA, time; immutable. Session timeout 30 min idle.

## 8.3 Admin validations
- Commission 0–30%; coupons cap > 0; banner schedule end > start.
- Cannot deactivate a category with published services unless services are migrated or hidden (confirmation lists impact).
- Refund override amount ≤ captured − already refunded.
