# 09 – Database Schema (PostgreSQL 16)

> §19 item 14. ER diagrams in 10. DDL below is the **source of truth for the Prisma schema**; raw-SQL-only parts (exclusion constraints, partial indexes, checks, triggers) go into `prisma/sql/` migrations.

## 14.0 Conventions
- Extensions: `pgcrypto` (gen_random_uuid), `citext`, `pg_trgm`, `btree_gist`, `postgis`.
- Every table (unless noted) has: `id uuid PK DEFAULT gen_random_uuid()`, `created_at timestamptz NOT NULL DEFAULT now()`, `updated_at timestamptz NOT NULL DEFAULT now()` (trigger). Omitted below as `‹std›`.
- Soft delete: `deleted_at timestamptz NULL` where marked `‹sd›`; unique indexes are partial `WHERE deleted_at IS NULL`.
- Money: `*_minor bigint` (paise) + `currency char(3) DEFAULT 'INR'`.
- Translatable text: `jsonb` like `{"en":"..","ml":".."}` marked `‹i18n›`.
- Enums are PostgreSQL enums (Prisma enums) unless admin-configurable (then lookup tables).
- `FK→t` = foreign key to `t(id)`; default `ON DELETE RESTRICT` unless stated.
- Actor columns (`reviewer_id`, `approved_by`, `resolved_by`, `initiated_by`, `recorded_by`, …) are plain uuids without FK (audit-style), as implemented in Prisma.
- Human codes: `bookings.code` = `BKE-YYYY-NNNNNN` from sequence.

### Category-specific data strategy (decision)
`category_attributes` (admin-defined: key, type, unit, options, required, filterable) → values stored in `services.attributes jsonb` / `service_packages.attributes jsonb` / `resources.attributes jsonb`, validated on write by Ajv against a JSON Schema compiled from attribute definitions (cached). Filterable attrs indexed via `GIN (attributes jsonb_path_ops)`; hot numeric filters (capacity, price) promoted to real columns (`seating_capacity` on resources, `price_from_minor` on services). This avoids per-category tables and EAV joins while staying queryable.

## 14.1 Identity & access
```sql
users ‹std› ‹sd›
  phone varchar(16) NULL UNIQUE*, email citext NULL UNIQUE*, password_hash text NULL,   -- argon2id
  full_name varchar(120) NULL, avatar_url text NULL, locale varchar(5) NOT NULL DEFAULT 'en',
  status user_status NOT NULL DEFAULT 'ACTIVE',  -- ACTIVE, SUSPENDED, DELETED
  phone_verified_at timestamptz NULL, email_verified_at timestamptz NULL,
  default_city_id uuid NULL FK→cities, last_login_at timestamptz NULL,
  mfa_secret_enc bytea NULL                       -- admins (TOTP), encrypted
  -- *partial unique WHERE deleted_at IS NULL
user_identities ‹std›  user_id FK→users ON DELETE CASCADE, provider identity_provider (PHONE, EMAIL, GOOGLE),
  provider_uid varchar(255) NOT NULL, UNIQUE(provider, provider_uid)
roles ‹std›  key varchar(50) UNIQUE NOT NULL, name varchar(100), scope role_scope (CUSTOMER, VENDOR, ADMIN), is_system bool DEFAULT false
permissions ‹std›  key varchar(100) UNIQUE NOT NULL, description text
role_permissions  role_id FK→roles CASCADE, permission_id FK→permissions CASCADE, PK(role_id, permission_id)
user_roles  user_id FK→users CASCADE, role_id FK→roles, PK(user_id, role_id), granted_by uuid NULL, created_at
auth_sessions ‹std›  user_id FK→users CASCADE, app app_kind (CUSTOMER, VENDOR, ADMIN), device_id varchar(100),
  device_name varchar(120), platform varchar(10) NULL (android | ios | web, from the sign-in request; admin "platform used"),
  ip inet, user_agent text, refresh_token_hash char(64) UNIQUE NOT NULL,
  family_id uuid NOT NULL, expires_at timestamptz NOT NULL, revoked_at timestamptz NULL, replaced_by uuid NULL
  INDEX(user_id), INDEX(family_id)
otp_requests ‹std›  phone varchar(16) NOT NULL, purpose otp_purpose (LOGIN, CHANGE_PHONE, DELETE_ACCOUNT, BANK_CHANGE), code_hash char(64), attempts smallint DEFAULT 0,
  expires_at timestamptz, consumed_at timestamptz NULL, ip inet   INDEX(phone, created_at DESC)
device_tokens ‹std›  user_id FK→users CASCADE, app app_kind, fcm_token text UNIQUE NOT NULL, platform varchar(10), last_seen_at timestamptz
addresses ‹std› ‹sd›  user_id FK→users CASCADE, label varchar(30), line1 varchar(200), line2 varchar(200) NULL,
  locality_id uuid NULL FK→localities, city_id FK→cities, postal_code varchar(12), location geography(Point,4326) NULL, is_default bool DEFAULT false
```

## 14.2 Geography & reference
```sql
countries  code char(2) PK, name ‹i18n›, currency char(3), phone_prefix varchar(5), tax_regime varchar(20), is_active bool
cities ‹std›  country_code char(2) FK→countries, state varchar(60), name ‹i18n›, slug varchar(80) UNIQUE,
  timezone varchar(40) DEFAULT 'Asia/Kolkata', center geography(Point), is_active bool DEFAULT true
localities ‹std›  city_id FK→cities, name ‹i18n›, center geography(Point), UNIQUE(city_id, (name->>'en'))
event_types ‹std›  key varchar(40) UNIQUE, name ‹i18n›, icon_url text, budget_template jsonb, checklist_template jsonb, sort int, is_active bool
```

## 14.3 Categories
```sql
categories ‹std› ‹sd›  parent_id uuid NULL FK→categories, slug varchar(80) UNIQUE, name ‹i18n›, description ‹i18n› NULL,
  icon_url text, image_url text, booking_model booking_model NOT NULL,  -- SLOT, CAPACITY, TEAM, VEHICLE, ROOM_INVENTORY, QUOTE_ONLY
  allowed_price_models price_model[] NOT NULL,   -- FLAT, PER_PERSON, PER_HOUR, PER_DAY, PER_KM, PER_NIGHT
  default_commission_bps int NOT NULL DEFAULT 1000, sac_code varchar(10), gst_rate_bps int DEFAULT 1800,
  instant_book_allowed bool DEFAULT false, required_doc_types doc_type[] DEFAULT '{}', -- KYC docs vendors in this category must upload (e.g. FSSAI)
  sort int DEFAULT 0, is_active bool DEFAULT true
  INDEX(parent_id, sort)
category_attributes ‹std›  category_id FK→categories CASCADE, key varchar(50), label ‹i18n›,
  data_type attr_type (TEXT, NUMBER, BOOLEAN, SELECT, MULTISELECT, RANGE, TIME, DATE, URL),
  applies_to attr_target (SERVICE, PACKAGE, RESOURCE), unit varchar(20) NULL, options jsonb NULL,
  is_required bool DEFAULT false, is_filterable bool DEFAULT false, show_on_card bool DEFAULT false,
  validation jsonb NULL, group_name varchar(40) NULL, sort int, is_deprecated bool DEFAULT false,
  UNIQUE(category_id, applies_to, key)
capacity_ranges ‹std›  category_id FK→categories CASCADE, label ‹i18n›, min_guests int NOT NULL, max_guests int NULL, sort int
  CHECK (max_guests IS NULL OR max_guests > min_guests)
```

## 14.4 Vendors
```sql
vendors ‹std› ‹sd›  owner_user_id FK→users, business_name varchar(150), slug varchar(160) UNIQUE, legal_type vendor_legal_type,
  description ‹i18n›, logo_url text, cover_url text, phone varchar(16), email citext, website text NULL,
  address jsonb, city_id FK→cities, location geography(Point), gstin varchar(15) NULL, pan_enc bytea, pan_last4 char(4),
  fssai_no varchar(20) NULL, aadhaar_last4 char(4) NULL (last 4 only — never the full Aadhaar; card image = ID_PROOF document),
  working_hours jsonb NULL ({mon..sun: {open,close} | null}, set at self sign-up), status vendor_status NOT NULL DEFAULT 'DRAFT',
    -- DRAFT, PENDING, UNDER_REVIEW, APPROVED, ACTIVE, REJECTED, RESUBMITTED, SUSPENDED, DEACTIVATED
  verified_at timestamptz NULL, rating_avg numeric(3,2) DEFAULT 0, rating_count int DEFAULT 0,
  commission_override_bps int NULL, response_rate numeric(5,2) NULL, subscription_plan_id uuid NULL FK→subscription_plans,
  billing_mode vendor_billing_mode NOT NULL DEFAULT 'COMMISSION' (COMMISSION, SUBSCRIPTION)   -- docs/13 §18.10
  INDEX(status), INDEX(city_id), GIST(location), GIN(business_name gin_trgm_ops)
vendor_categories  vendor_id FK→vendors CASCADE, category_id FK→categories, status vendor_cat_status (PENDING, APPROVED, REJECTED), PK(vendor_id, category_id)
vendor_service_areas ‹std›  vendor_id FK→vendors CASCADE, city_id FK→cities NULL, radius_km int NULL, CHECK (city_id IS NOT NULL OR radius_km IS NOT NULL)
vendor_documents ‹std›  vendor_id FK→vendors CASCADE, doc_type doc_type (ID_PROOF, PAN, GST_CERT, FSSAI, TRADE_LICENSE, BANK_PROOF, OTHER),
  storage_key text NOT NULL, mime varchar(60), size_bytes int, sha256 char(64), status doc_status DEFAULT 'PENDING',
  reviewer_id uuid NULL FK→users, review_note text NULL, reviewed_at timestamptz NULL, expires_on date NULL
  INDEX(vendor_id, doc_type)
vendor_verification_logs ‹std›  vendor_id FK→vendors CASCADE, from_status vendor_status, to_status vendor_status, actor_id uuid, note text, field_issues jsonb
vendor_bank_accounts ‹std› ‹sd›  vendor_id FK→vendors, holder_name varchar(120), account_no_enc bytea, account_last4 char(4),
  ifsc varchar(11), bank_name varchar(80), status bank_status (PENDING, VERIFIED, FAILED), is_primary bool,
  razorpay_fund_account_id varchar(40) NULL, razorpay_linked_account_id varchar(40) NULL, cooling_until timestamptz NULL
  UNIQUE(vendor_id) WHERE is_primary AND deleted_at IS NULL
vendor_staff ‹std› ‹sd›  vendor_id FK→vendors CASCADE, user_id FK→users, role vendor_staff_role (OWNER, MANAGER, COORDINATOR, CREW, ACCOUNTANT),
  permissions_override jsonb NULL, status staff_status (INVITED, ACTIVE, DISABLED), invited_by uuid
  UNIQUE(vendor_id, user_id)
subscription_plans ‹std›  key varchar(30) UNIQUE, name ‹i18n›, price_minor bigint, currency char(3), interval plan_interval, commission_discount_bps int,
  + features text[] (one line each, shown as ticks); plan_interval = MONTHLY|QUARTERLY|YEARLY
  commission_bps int NOT NULL DEFAULT 0 CHECK (0–3000) (commission still charged per booking under the plan), limits jsonb, is_active bool
vendor_subscriptions ‹std›  vendor_id FK→vendors, plan_id FK→subscription_plans, status sub_status (+ PENDING_PAYMENT), starts_at, ends_at, razorpay_subscription_id varchar(40) NULL,
  amount_minor bigint CHECK (>= 0), currency char(3), payment_method billing_pay_method (ONLINE, CASH), payment_reference varchar(80) NULL,
  gateway_order_id varchar(40) UNIQUE NULL, gateway_payment_id varchar(40) UNIQUE NULL, paid_at timestamptz NULL, cancelled_at timestamptz NULL, recorded_by uuid NULL
  UNIQUE(vendor_id) WHERE paid_at IS NULL AND cancelled_at IS NULL   -- one unpaid at a time
  INDEX(vendor_id, ends_at)
```

## 14.5 Services, packages, media
```sql
services ‹std› ‹sd›  vendor_id FK→vendors, category_id FK→categories, title ‹i18n›, slug varchar(180) UNIQUE, description ‹i18n›,
  attributes jsonb NOT NULL DEFAULT '{}', city_id FK→cities, locality_id FK→localities NULL, address jsonb, location geography(Point),
  service_radius_km int NULL, status service_status DEFAULT 'DRAFT', -- DRAFT, PENDING_REVIEW, PUBLISHED, REJECTED, INACTIVE, REMOVED
  rejection_reason text NULL, price_from_minor bigint NULL, currency char(3) DEFAULT 'INR',
  min_guests int NULL, max_guests int NULL, advance_pct smallint NOT NULL DEFAULT 25, balance_due_days smallint DEFAULT 7,
  min_lead_days smallint DEFAULT 1, max_advance_days smallint DEFAULT 730, instant_book bool DEFAULT false,
  allow_offline_balance bool DEFAULT true, cancellation_policy_id FK→cancellation_policies,
  is_featured bool DEFAULT false, featured_until timestamptz NULL, rating_avg numeric(3,2) DEFAULT 0, rating_count int DEFAULT 0,
  popularity_score numeric DEFAULT 0, search_vector tsvector, published_at timestamptz NULL
  INDEX(category_id, city_id, status), GIST(location), GIN(attributes jsonb_path_ops), GIN(search_vector),
  INDEX(vendor_id), INDEX(price_from_minor), CHECK(advance_pct BETWEEN 0 AND 100)
service_media ‹std›  service_id FK→services CASCADE, kind media_kind (IMAGE, VIDEO, TOUR_360), storage_key text, url text,
  thumb_url text, width int, height int, duration_s int NULL, caption ‹i18n› NULL, sort int, status media_status DEFAULT 'PROCESSING'
service_packages ‹std› ‹sd›  service_id FK→services CASCADE, name ‹i18n›, description ‹i18n›, price_model price_model,
  price_minor bigint NOT NULL, min_qty int DEFAULT 1, max_qty int NULL, included_hours numeric(5,2) NULL, attributes jsonb DEFAULT '{}',
  is_active bool DEFAULT true, sort int   CHECK(price_minor >= 0)
package_items ‹std›  package_id FK→service_packages CASCADE, name ‹i18n›, course varchar(30) NULL, is_veg bool NULL, quantity varchar(40) NULL, menu_item_id uuid NULL FK→menu_items, sort int
menu_items ‹std› ‹sd›  vendor_id FK→vendors, name ‹i18n›, course varchar(30), cuisine varchar(30), is_veg bool, image_url text NULL, extra_price_minor bigint NULL
service_addons ‹std› ‹sd›  service_id FK→services CASCADE, name ‹i18n›, price_model price_model, price_minor bigint, max_qty int NULL, is_active bool
pricing_rules ‹std›  service_id FK→services CASCADE, package_id uuid NULL, rule_type pricing_rule_type (DATE_RANGE, WEEKDAY, SPECIFIC_DATES),
  dates daterange NULL, weekdays smallint[] NULL, specific_dates date[] NULL, adjust_type adj_type (PERCENT, FIXED, OVERRIDE),
  adjust_value bigint, priority smallint DEFAULT 0, is_active bool
cancellation_policies ‹std›  vendor_id uuid NULL FK→vendors,  -- NULL = platform template
  name varchar(80), tiers jsonb NOT NULL,  -- [{"min_days":30,"refund_pct":75},...] sorted desc
  vendor_cancel_penalty_pct smallint DEFAULT 10, notes ‹i18n›
service_resources  service_id FK→services CASCADE, resource_id FK→resources CASCADE, qty_per_booking int DEFAULT 1, is_pool bool DEFAULT false, PK(service_id, resource_id)
```

## 14.6 Resources & availability
```sql
resources ‹std› ‹sd›  vendor_id FK→vendors, resource_type resource_type (HALL, KITCHEN, TEAM, VEHICLE, DRIVER, ROOM_TYPE, EVENT_SLOT_UNIT, OTHER),
  name varchar(120), capacity_mode capacity_mode (EXCLUSIVE, QUANTITY), default_qty int DEFAULT 1,
  seating_capacity int NULL, dining_capacity int NULL, buffer_before_min int DEFAULT 0, buffer_after_min int DEFAULT 0,
  group_key varchar(50) NULL,   -- pool, e.g. 'photo-teams', 'tempo-12'
  attributes jsonb DEFAULT '{}', location geography(Point) NULL, timezone varchar(40) DEFAULT 'Asia/Kolkata', is_active bool
  INDEX(vendor_id, resource_type), INDEX(vendor_id, group_key)
availability_rules ‹std›  resource_id FK→resources CASCADE, weekday smallint CHECK(weekday BETWEEN 0 AND 6),
  slot_name ‹i18n› NULL, start_time time, end_time time, crosses_midnight bool DEFAULT false,
  price_minor bigint NULL, qty int NULL, valid_from date NULL, valid_to date NULL
availability_overrides ‹std›  resource_id FK→resources CASCADE, on_date date, is_closed bool DEFAULT false,
  slots jsonb NULL, qty int NULL, note text   UNIQUE(resource_id, on_date)
resource_allocations ‹std›  resource_id FK→resources, booking_id uuid NULL FK→bookings, hold_id uuid NULL FK→booking_holds,
  status alloc_status NOT NULL, -- HELD, CONFIRMED, BLOCKED, RELEASED, CANCELLED
  block_reason varchar(30) NULL, -- MAINTENANCE, PRIVATE, OFFLINE_BOOKING, STAFF_LEAVE
  service_range tstzrange NOT NULL, blocked_range tstzrange NOT NULL, expires_at timestamptz NULL, location geography(Point) NULL
  EXCLUDE USING gist (resource_id WITH =, blocked_range WITH &&) WHERE (status IN ('HELD','CONFIRMED','BLOCKED')),
  INDEX(booking_id), INDEX(status, expires_at) WHERE status='HELD'
resource_inventory ‹std›  resource_id FK→resources, inv_date date NOT NULL, total_qty int NOT NULL,
  held_qty int DEFAULT 0, confirmed_qty int DEFAULT 0, blocked_qty int DEFAULT 0, version int DEFAULT 0,
  UNIQUE(resource_id, inv_date), CHECK(held_qty>=0 AND confirmed_qty>=0 AND blocked_qty>=0
     AND held_qty+confirmed_qty+blocked_qty <= total_qty)
inventory_reservations ‹std›  inventory_id FK→resource_inventory, booking_id FK→bookings, hold_id uuid NULL, qty int, status alloc_status
  INDEX(booking_id)
```

## 14.7 Events & planning
```sql
events ‹std› ‹sd›  customer_id FK→users, event_type_id FK→event_types, name varchar(120), starts_at timestamptz, ends_at timestamptz,
  timezone varchar(40) DEFAULT 'Asia/Kolkata', guest_count int, city_id FK→cities, address jsonb NULL, location geography(Point) NULL,
  budget_minor bigint NULL, currency char(3) DEFAULT 'INR', description text NULL, special_requirements text NULL,
  status event_status DEFAULT 'PLANNING' -- PLANNING, CONFIRMED, COMPLETED, CANCELLED
  INDEX(customer_id, starts_at)
event_budget_allocations ‹std›  event_id FK→events CASCADE, category_id uuid NULL FK→categories, label varchar(60), allocated_minor bigint, UNIQUE(event_id, category_id)
event_expenses ‹std›  event_id FK→events CASCADE, category_id uuid NULL, title varchar(120), amount_minor bigint, paid_minor bigint DEFAULT 0, vendor_name varchar(120) NULL, due_on date NULL
event_tasks ‹std›  event_id FK→events CASCADE, title varchar(160), due_on date NULL, is_done bool DEFAULT false, booking_id uuid NULL, sort int  -- P3
event_timeline_items ‹std›  event_id FK→events CASCADE, starts_at timestamptz, ends_at timestamptz NULL, title varchar(160), booking_id uuid NULL, notes text  -- P3
guest_groups ‹std›  event_id FK→events CASCADE, name varchar(60)  -- P3
event_guests ‹std›  event_id FK→events CASCADE, group_id uuid NULL FK→guest_groups, name varchar(120), phone varchar(16) NULL, email citext NULL,
  party_size smallint DEFAULT 1, rsvp_status rsvp_status DEFAULT 'PENDING', rsvp_token char(22) UNIQUE, responded_at timestamptz NULL  -- P3
invitations ‹std›  event_id FK→events CASCADE UNIQUE, template_key varchar(40), content jsonb, public_slug varchar(40) UNIQUE, published_at timestamptz NULL
favourites  user_id FK→users CASCADE, service_id FK→services CASCADE, created_at, PK(user_id, service_id)
```

## 14.8 Booking
```sql
price_quotes ‹std›  customer_id FK→users, service_id FK→services, package_id FK→service_packages, request jsonb, breakdown jsonb,
  total_minor bigint, currency char(3), hash char(64), expires_at timestamptz   INDEX(expires_at)
checkout_groups ‹std›  customer_id FK→users, event_id uuid NULL FK→events, total_minor bigint, status varchar(20)  -- P2
bookings ‹std›  code varchar(20) UNIQUE NOT NULL, customer_id FK→users, vendor_id FK→vendors, service_id FK→services,
  package_id uuid NULL FK→service_packages, event_id uuid NULL FK→events, checkout_group_id uuid NULL FK→checkout_groups,
  rfq_quote_id uuid NULL FK→rfq_quotes, source booking_source DEFAULT 'APP', -- APP, ADMIN, QUOTE, VENDOR (vendor's own offline/walk-in booking: confirmed at creation, reservation CONFIRMED in the same TX, fee 0, paid offline)
  status booking_status NOT NULL DEFAULT 'DRAFT', payment_status payment_status NOT NULL DEFAULT 'UNPAID',
  starts_at timestamptz NOT NULL, ends_at timestamptz NOT NULL, timezone varchar(40), guest_count int NULL,
  service_location geography(Point) NULL, service_address jsonb NULL, customer_notes text NULL,
  subtotal_minor bigint, discount_minor bigint DEFAULT 0, tax_minor bigint DEFAULT 0, fee_minor bigint DEFAULT 0, total_minor bigint NOT NULL,
  paid_minor bigint DEFAULT 0, refunded_minor bigint DEFAULT 0, currency char(3) DEFAULT 'INR',
  price_snapshot jsonb NOT NULL, policy_snapshot jsonb NOT NULL, commission_snapshot jsonb NULL,
  coupon_id uuid NULL FK→coupons, vendor_response_due_at timestamptz NULL, accepted_at, confirmed_at, completed_at, cancelled_at timestamptz NULL,
  cancelled_by_type actor_type NULL, cancel_reason text NULL, assigned_staff_id uuid NULL FK→vendor_staff, version int DEFAULT 0
  INDEX(customer_id, created_at DESC), INDEX(vendor_id, status, starts_at), INDEX(event_id), INDEX(service_id, starts_at),
  INDEX(status, vendor_response_due_at) WHERE status='PENDING_VENDOR_APPROVAL', CHECK(ends_at > starts_at)
booking_items ‹std›  booking_id FK→bookings CASCADE, item_type item_type (PACKAGE, ADDON, FEE, DISCOUNT, ADJUSTMENT), ref_id uuid NULL,
  name varchar(160), qty numeric(10,2), unit_price_minor bigint, amount_minor bigint, tax_rate_bps int, tax_minor bigint, sac_code varchar(10) NULL
booking_status_history  id bigserial PK, booking_id FK→bookings CASCADE, from_status booking_status NULL, to_status booking_status,
  event varchar(40), actor_type actor_type (CUSTOMER, VENDOR, ADMIN, SYSTEM), actor_id uuid NULL, reason text NULL, metadata jsonb, created_at
  INDEX(booking_id, created_at)
booking_holds ‹std›  booking_id FK→bookings CASCADE, kind hold_kind (SOFT, HARD), status hold_status (ACTIVE, CONVERTED, EXPIRED, RELEASED),
  expires_at timestamptz NOT NULL, released_reason varchar(40) NULL
  INDEX(status, expires_at) WHERE status='ACTIVE'
booking_assignments ‹std›  booking_id FK→bookings CASCADE, staff_id FK→vendor_staff, role_note varchar(60)
rfqs ‹std›  customer_id FK→users, event_id uuid NULL, category_id FK→categories, brief text, budget_minor bigint NULL, needed_on date, status rfq_status, expires_at
rfq_vendors  rfq_id FK→rfqs CASCADE, vendor_id FK→vendors, status varchar(20) (SENT, QUOTED, DECLINED, ACCEPTED, CLOSED), PK(rfq_id, vendor_id)
rfq_quotes ‹std›  rfq_id FK→rfqs, vendor_id FK→vendors, version smallint, service_id uuid NULL, line_items jsonb, total_minor bigint, valid_until timestamptz, terms text, status quote_status
  UNIQUE(rfq_id, vendor_id, version)
  -- line_items = { lines: [{name, qty, unit_price_minor}], starts_at, ends_at } (event window travels with the quote);
  -- total_minor = vendor subtotal before GST/fee; a revision inserts version+1 and marks the previous SENT one REVISED.
  -- Accepting creates bookings(source=QUOTE, rfq_quote_id) priced by the normal engine; price_snapshot.request = {source:'RFQ', rfq_id, quote_id}.
```

## 14.9 Payments, refunds, finance
```sql
payments ‹std›  booking_id FK→bookings, checkout_group_id uuid NULL, kind payment_kind (ADVANCE, BALANCE, FULL, ADJUSTMENT),
  method_type pay_method (ONLINE, OFFLINE), amount_minor bigint, currency char(3), due_at timestamptz NULL,
  status pay_status DEFAULT 'PENDING', -- PENDING, CREATED, AUTHORIZED, CAPTURED, FAILED, CANCELLED
  gateway varchar(20) DEFAULT 'RAZORPAY', gateway_order_id varchar(40) UNIQUE NULL, gateway_payment_id varchar(40) UNIQUE NULL,
  gateway_method varchar(20) NULL, captured_at timestamptz NULL, failure_reason text NULL, offline_proof_key text NULL, recorded_by uuid NULL
  INDEX(booking_id), INDEX(status, due_at)
payment_events  id bigserial PK, gateway varchar(20), gateway_event_id varchar(60) UNIQUE NOT NULL, event_type varchar(60),
  payload jsonb, signature_valid bool, processed_at timestamptz NULL, error text NULL, received_at timestamptz DEFAULT now()
refunds ‹std›  booking_id FK→bookings, payment_id FK→payments, amount_minor bigint, reason refund_reason, status refund_status (PENDING, PROCESSING, PROCESSED, FAILED),
  gateway_refund_id varchar(40) UNIQUE NULL, initiated_by_type actor_type, initiated_by uuid NULL, approved_by uuid NULL, processed_at timestamptz NULL, arn varchar(40) NULL
commission_rules ‹std›  scope comm_scope (PLATFORM, CATEGORY, PLAN, VENDOR), scope_id uuid NULL, rate_bps int, min_minor bigint NULL, max_minor bigint NULL,
  valid_from timestamptz, valid_to timestamptz NULL   INDEX(scope, scope_id, valid_from)
ledger_accounts ‹std›  key varchar(60) UNIQUE, -- e.g. 'customer_clearing', 'vendor_payable:{vendorId}', 'platform_commission', 'gst_output', 'tcs_payable', 'tds_payable', 'gateway_fees'
  type account_type (ASSET, LIABILITY, REVENUE, EXPENSE), vendor_id uuid NULL, currency char(3)
ledger_entries  id bigserial PK, txn_id uuid NOT NULL, account_id FK→ledger_accounts, booking_id uuid NULL, payment_id uuid NULL, refund_id uuid NULL, payout_id uuid NULL,
  direction char(1) CHECK (direction IN ('D','C')), amount_minor bigint CHECK(amount_minor>0), currency char(3), memo varchar(120),
  eligible_at timestamptz NULL, created_at   INDEX(account_id, created_at), INDEX(booking_id), INDEX(txn_id)
  -- trigger/deferred check: SUM(D)=SUM(C) per txn_id
payouts ‹std›  vendor_id FK→vendors, batch_id uuid NULL, amount_minor bigint, currency char(3), status payout_status (REQUESTED, APPROVED, PROCESSING, PAID, FAILED, CANCELLED),
  bank_account_id FK→vendor_bank_accounts, gateway_ref varchar(60) NULL, utr varchar(40) NULL, requested_by uuid, approved_by uuid NULL, paid_at timestamptz NULL, failure_reason text NULL
payout_items  payout_id FK→payouts CASCADE, booking_id FK→bookings, amount_minor bigint, PK(payout_id, booking_id)
invoices ‹std›  number varchar(30) UNIQUE, kind invoice_kind (SERVICE_ON_BEHALF, PLATFORM_FEE, COMMISSION_TO_VENDOR, CREDIT_NOTE), booking_id uuid NULL, vendor_id uuid NULL,
  customer_id uuid NULL, issued_at timestamptz, totals jsonb, pdf_key text
coupons ‹std› ‹sd›  code citext UNIQUE, title ‹i18n›, discount_type disc_type (PERCENT, FLAT), value int, max_discount_minor bigint NULL, min_order_minor bigint DEFAULT 0,
  funded_by funding (PLATFORM, VENDOR), vendor_id uuid NULL, scope jsonb, -- {categories:[],cities:[],services:[]}
  starts_at, ends_at timestamptz, usage_limit int NULL, per_user_limit int DEFAULT 1, used_count int DEFAULT 0, is_active bool
  CHECK (usage_limit IS NULL OR used_count <= usage_limit)
coupon_redemptions ‹std›  coupon_id FK→coupons, user_id FK→users, booking_id FK→bookings UNIQUE, amount_minor bigint, status varchar(15)
idempotency_keys  key varchar(80), user_id uuid, endpoint varchar(120), request_hash char(64), response_status int NULL, response_body jsonb NULL,
  locked_until timestamptz, created_at, PK(user_id, key)  -- purge > 24h
```

## 14.10 Reviews, support, chat, notifications, platform
```sql
reviews ‹std› ‹sd›  booking_id FK→bookings UNIQUE, service_id FK→services, vendor_id FK→vendors, customer_id FK→users,
  rating smallint CHECK(rating BETWEEN 1 AND 5), sub_ratings jsonb, title varchar(120) NULL, body text NULL,
  status review_status DEFAULT 'PUBLISHED', vendor_reply text NULL, replied_at timestamptz NULL   INDEX(service_id, created_at DESC)
review_media ‹std›  review_id FK→reviews CASCADE, storage_key text, url text
tickets ‹std›  code varchar(20) UNIQUE, opened_by FK→users, opener_type actor_type, booking_id uuid NULL, category ticket_category, priority ticket_priority,
  subject varchar(160), status ticket_status (OPEN, PENDING_USER, IN_PROGRESS, RESOLVED, CLOSED), assignee_id uuid NULL, sla_due_at timestamptz
ticket_messages ‹std›  ticket_id FK→tickets CASCADE, author_id uuid, author_type actor_type, body text, attachments jsonb, is_internal bool DEFAULT false
disputes ‹std›  booking_id FK→bookings UNIQUE*, ticket_id FK→tickets, raised_by_type actor_type, reason_code varchar(30), status dispute_status,
  resolution varchar(30) NULL, refund_minor bigint NULL, penalty_minor bigint NULL, resolved_by uuid NULL, resolved_at timestamptz NULL   -- *partial WHERE status open
conversations ‹std›  customer_id FK→users, vendor_id FK→vendors, service_id uuid NULL, last_message_at timestamptz, customer_unread int DEFAULT 0, vendor_unread int DEFAULT 0,
  UNIQUE(customer_id, vendor_id)
messages  id uuid PK, conversation_id FK→conversations CASCADE, sender_id FK→users, sender_type actor_type, kind msg_kind (TEXT, IMAGE, BOOKING_CARD, QUOTE_CARD, SYSTEM),
  body text NULL, payload jsonb NULL, is_masked bool DEFAULT false, read_at timestamptz NULL, created_at   INDEX(conversation_id, created_at DESC)
notification_templates ‹std›  event_key varchar(60), channel notif_channel (PUSH, SMS, EMAIL, WHATSAPP, IN_APP), locale varchar(5),
  subject text NULL, body text, provider_template_id varchar(60) NULL, is_active bool, UNIQUE(event_key, channel, locale)
notifications ‹std›  user_id FK→users, event_key varchar(60), channel notif_channel, title text, body text, data jsonb, status notif_status, sent_at, read_at timestamptz NULL, error text NULL
  INDEX(user_id, created_at DESC)
notification_preferences  user_id FK→users, channel notif_channel, topic varchar(30), enabled bool, PK(user_id, channel, topic)
banners ‹std›  placement varchar(30), city_id uuid NULL, image_url ‹i18n›, deep_link text, starts_at, ends_at timestamptz, sort int, is_active bool — admin CRUD `/admin/banners` (order = sort, enable = is_active; no end date = 2100-01-01); image_url also carries optional `title`
push_campaigns  id, title varchar(80), body varchar(300), image_url text NULL, deep_link varchar(300) NULL, audience push_audience (CUSTOMER|VENDOR|ALL), city_id uuid NULL FK→cities, status campaign_status (QUEUED|SENDING|SENT), last_user_id uuid NULL (resume point), recipients int, push_sent int, created_by uuid, sent_at, created_at, updated_at timestamptz — notifications written by an admin
media_files ‹std›  owner_id uuid, bucket varchar(20) (PUBLIC, PRIVATE), storage_key text UNIQUE, mime varchar(60), size_bytes bigint, sha256 char(64), status varchar(15), variants jsonb
platform_settings  key varchar(80) PK, value jsonb NOT NULL, description text, updated_by uuid, updated_at
outbox_events  id bigserial PK, aggregate varchar(40), aggregate_id uuid, event_type varchar(60), payload jsonb, created_at, published_at timestamptz NULL, attempts int DEFAULT 0; partial index (aggregate_id) WHERE event_type='booking.reminder' (vendor reminders D-2/D-1/day-of, payload.days_before)
  INDEX(published_at) WHERE published_at IS NULL
audit_logs  id bigserial PK, actor_id uuid NULL, actor_type actor_type, action varchar(80), entity varchar(40), entity_id uuid NULL,
  before jsonb NULL, after jsonb NULL, ip inet, user_agent text, request_id varchar(40), created_at
  INDEX(entity, entity_id), INDEX(actor_id, created_at DESC)  -- partition by month (pg_partman) when > 10M rows; app role has INSERT/SELECT only
```

## 14.10b Gateway reconciliation (migration 20261113000000)
```sql
gateway_recon_runs ‹id, started_at›  gateway varchar(20) DEFAULT 'RAZORPAY', run_date date, status varchar(20) (RUNNING|DONE|FAILED), summary jsonb, error text, finished_at
  UNIQUE(gateway, run_date)
gateway_recon_items ‹std›  run_date date, kind varchar(20) (PAYMENT|REFUND|SETTLEMENT_FEE), gateway_entity_id varchar(60), local_id uuid NULL,
  status recon_status (MATCHED, REPAIRED, MISMATCH, RESOLVED, IGNORED), detail jsonb ({reason, …gateway/local values, resolution_note on RESOLVED}), fee_minor bigint, tax_minor bigint,
  settlement_id varchar(40), resolved_by uuid, resolved_at timestamptz
  UNIQUE(kind, gateway_entity_id)  -- makes fee postings exactly-once; INDEX(status, run_date)
```

## 14.10c Invoices (migration 20261114000000)
- `invoices.issuer` ('PLATFORM' or vendor id for invoices issued on the vendor's behalf), UNIQUE(issuer, number) replaces UNIQUE(number); `original_id` links credit notes.
- `invoice_sequences (series varchar(80) PK, last bigint)` — gapless counter per `issuer:prefix:FY`, incremented inside the issuing transaction.
- Prefixes: F (platform fee), S (service, per vendor), C (commission to vendor), CN (credit note); format `PREFIX/YY-YY/000…n` ≤ 16 chars.

## 14.11 Key relationships (summary)
- users 1–1 vendors (owner) / 1–N vendor_staff; users 1–N events, bookings, reviews.
- vendors 1–N services, resources, bank accounts, documents, payouts.
- categories 1–N services, attributes, capacity_ranges; self-ref parent.
- services N–M resources (service_resources); 1–N packages, media, addons, pricing_rules.
- bookings N–1 event, vendor, service, package; 1–N items, status_history, holds, payments, refunds, allocations/inventory_reservations; 1–1 review.
- payments 1–N refunds; ledger_entries reference booking/payment/refund/payout.

## 14.12 Data lifecycle
Account deletion → anonymize `users` (phone/email null, name "Deleted user"), keep bookings/financial. Purge jobs: otp_requests > 30 d, idempotency_keys > 24 h, price_quotes > 7 d, outbox published > 14 d, notifications > 180 d.
