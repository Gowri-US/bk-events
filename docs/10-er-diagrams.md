# 10 – ER Diagrams (Mermaid)

> §19 item 15. Split by domain for readability; columns limited to keys + defining fields. Full columns in 09.

## 15.1 Identity, vendors, catalogue
```mermaid
erDiagram
  users ||--o{ user_identities : has
  users ||--o{ auth_sessions : has
  users ||--o{ user_roles : has
  roles ||--o{ user_roles : grants
  roles ||--o{ role_permissions : has
  permissions ||--o{ role_permissions : in
  users ||--o{ addresses : saves
  users ||--o{ device_tokens : registers
  users ||--o| vendors : owns
  vendors ||--o{ vendor_staff : employs
  users ||--o{ vendor_staff : is
  vendors ||--o{ vendor_documents : uploads
  vendors ||--o{ vendor_verification_logs : tracked
  vendors ||--o{ vendor_bank_accounts : has
  vendors ||--o{ vendor_categories : approved_in
  categories ||--o{ vendor_categories : includes
  vendors ||--o{ vendor_service_areas : serves
  subscription_plans ||--o{ vendor_subscriptions : sold_as
  vendors ||--o{ vendor_subscriptions : buys
  categories ||--o{ categories : parent_of
  categories ||--o{ category_attributes : defines
  categories ||--o{ capacity_ranges : defines
  countries ||--o{ cities : has
  cities ||--o{ localities : has
  users { uuid id PK; varchar phone UK; citext email UK; user_status status }
  vendors { uuid id PK; uuid owner_user_id FK; vendor_status status; varchar gstin; uuid city_id FK }
  categories { uuid id PK; uuid parent_id FK; booking_model booking_model; int default_commission_bps }
  category_attributes { uuid id PK; uuid category_id FK; varchar key; attr_type data_type; bool is_filterable }
```

## 15.2 Services, resources, availability
```mermaid
erDiagram
  vendors ||--o{ services : lists
  categories ||--o{ services : classifies
  services ||--o{ service_media : shows
  services ||--o{ service_packages : offers
  service_packages ||--o{ package_items : contains
  menu_items ||--o{ package_items : referenced_by
  vendors ||--o{ menu_items : owns
  services ||--o{ service_addons : offers
  services ||--o{ pricing_rules : priced_by
  cancellation_policies ||--o{ services : governs
  vendors ||--o{ resources : owns
  services ||--o{ service_resources : uses
  resources ||--o{ service_resources : used_by
  resources ||--o{ availability_rules : scheduled_by
  resources ||--o{ availability_overrides : overridden_by
  resources ||--o{ resource_allocations : allocated
  resources ||--o{ resource_inventory : counted
  resource_inventory ||--o{ inventory_reservations : reserved
  services { uuid id PK; uuid vendor_id FK; uuid category_id FK; jsonb attributes; service_status status; geography location }
  resources { uuid id PK; uuid vendor_id FK; resource_type resource_type; capacity_mode capacity_mode; varchar group_key }
  resource_allocations { uuid id PK; uuid resource_id FK; uuid booking_id FK; alloc_status status; tstzrange blocked_range }
  resource_inventory { uuid id PK; uuid resource_id FK; date inv_date; int total_qty; int held_qty; int confirmed_qty }
```

## 15.3 Events & bookings
```mermaid
erDiagram
  users ||--o{ events : plans
  event_types ||--o{ events : types
  events ||--o{ event_budget_allocations : budgets
  events ||--o{ event_expenses : tracks
  events ||--o{ event_tasks : checklist
  events ||--o{ event_timeline_items : timeline
  events ||--o{ guest_groups : groups
  events ||--o{ event_guests : invites
  events ||--o{ invitations : publishes
  events ||--o{ bookings : contains
  users ||--o{ bookings : books
  vendors ||--o{ bookings : fulfils
  services ||--o{ bookings : booked
  service_packages ||--o{ bookings : selected
  checkout_groups ||--o{ bookings : groups
  bookings ||--o{ booking_items : lines
  bookings ||--o{ booking_status_history : history
  bookings ||--o{ booking_holds : holds
  bookings ||--o{ resource_allocations : consumes
  bookings ||--o{ inventory_reservations : consumes
  bookings ||--o{ booking_assignments : staffed
  vendor_staff ||--o{ booking_assignments : assigned
  users ||--o{ rfqs : requests
  rfqs ||--o{ rfq_vendors : sent_to
  rfqs ||--o{ rfq_quotes : receives
  rfq_quotes ||--o| bookings : becomes
  users ||--o{ price_quotes : gets
  bookings { uuid id PK; varchar code UK; uuid customer_id FK; uuid vendor_id FK; uuid event_id FK; booking_status status; payment_status payment_status; bigint total_minor }
  events { uuid id PK; uuid customer_id FK; timestamptz starts_at; int guest_count; bigint budget_minor }
  booking_holds { uuid id PK; uuid booking_id FK; hold_kind kind; timestamptz expires_at }
```

## 15.4 Money
```mermaid
erDiagram
  bookings ||--o{ payments : paid_by
  payments ||--o{ refunds : refunded_by
  bookings ||--o{ refunds : has
  ledger_accounts ||--o{ ledger_entries : posts
  bookings ||--o{ ledger_entries : generates
  payments ||--o{ ledger_entries : generates
  refunds ||--o{ ledger_entries : generates
  payouts ||--o{ ledger_entries : settles
  vendors ||--o{ payouts : receives
  vendor_bank_accounts ||--o{ payouts : to
  payouts ||--o{ payout_items : includes
  bookings ||--o{ payout_items : settled_in
  coupons ||--o{ coupon_redemptions : used
  bookings ||--o| coupon_redemptions : applies
  bookings ||--o{ invoices : documented
  commission_rules }o--|| categories : "scope (logical)"
  payments { uuid id PK; uuid booking_id FK; payment_kind kind; bigint amount_minor; pay_status status; varchar gateway_payment_id UK }
  ledger_entries { bigint id PK; uuid txn_id; uuid account_id FK; char direction; bigint amount_minor; timestamptz eligible_at }
  payouts { uuid id PK; uuid vendor_id FK; bigint amount_minor; payout_status status }
```

## 15.5 Engagement, support, platform
```mermaid
erDiagram
  bookings ||--o| reviews : reviewed
  reviews ||--o{ review_media : has
  users ||--o{ tickets : opens
  tickets ||--o{ ticket_messages : thread
  bookings ||--o{ disputes : disputed
  tickets ||--o| disputes : backs
  users ||--o{ conversations : customer
  vendors ||--o{ conversations : vendor
  conversations ||--o{ messages : contains
  users ||--o{ notifications : receives
  users ||--o{ notification_preferences : sets
  users ||--o{ favourites : saves
  services ||--o{ favourites : saved
  users ||--o{ audit_logs : acts
```
Standalone: `platform_settings`, `notification_templates`, `banners`, `outbox_events`, `idempotency_keys`, `payment_events`, `media_files`, `otp_requests`.
