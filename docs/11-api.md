# 11 – REST API Specification (`/api/v1`)

> §19 item 16. OpenAPI generated from NestJS (`@nestjs/swagger`) at `/api/docs` (non-prod). Admin & Flutter clients generated from it.

## 16.0 Conventions
| Topic | Rule |
|---|---|
| Base | `https://api.bkevents.in/api/v1` |
| Auth | `Authorization: Bearer <access JWT>` (apps); admin uses httpOnly cookies + `X-CSRF-Token` |
| Auth column codes | **P** public, **C** customer, **V** vendor (with vendor permission), **A** admin (with permission), **S** signature (webhook) |
| Idempotency | `Idempotency-Key: <uuid>` **required** on POSTs marked ⓘ; same key + same body → same response (24 h); different body → `422 IDEMPOTENCY_MISMATCH` |
| Locale | `Accept-Language: en|ml`; i18n fields returned resolved unless `?raw_i18n=true` (admin) |
| Pagination | Cursor: `?limit=20&cursor=<opaque>` → `{ "data": [...], "page": { "next_cursor": "...", "has_more": true } }`. Admin lists: `?page=&page_size=` + `total` |
| Money | `{ "amount_minor": 3540000, "currency": "INR", "formatted": "₹35,400" }` |
| Time | ISO-8601 with offset; dates `YYYY-MM-DD` interpreted in event/service timezone |
| Validation | class-validator DTOs, whitelist + forbidNonWhitelisted; Zod in admin |
| Versioning | URI `/v1`; breaking changes → `/v2`; app force-update via `/app/config` min versions |

### Error format
```json
{ "error": { "code": "SLOT_UNAVAILABLE", "message": "This slot was just booked.",
  "details": [{ "field": "slot", "issue": "conflict" }], "request_id": "req_01HF..." } }
```
| HTTP | Codes (examples) |
|---|---|
| 400 | VALIDATION_FAILED |
| 401 | UNAUTHENTICATED, TOKEN_EXPIRED, REFRESH_REUSED |
| 403 | FORBIDDEN, VENDOR_NOT_ACTIVE, ACCOUNT_SUSPENDED |
| 404 | NOT_FOUND (also used instead of 403 for other users' resources) |
| 409 | SLOT_UNAVAILABLE, CAPACITY_UNAVAILABLE, INVALID_STATE_TRANSITION, QUOTE_EXPIRED, HOLD_EXPIRED |
| 422 | BUSINESS_RULE (e.g. GUESTS_BELOW_MIN, LEAD_TIME), IDEMPOTENCY_MISMATCH, COUPON_INVALID |
| 429 | RATE_LIMITED (`Retry-After`) |
| 5xx | INTERNAL, GATEWAY_ERROR |

## 16.1 Auth
| Method | Path | Auth | Purpose / body | Errors |
|---|---|---|---|---|
| POST | /auth/otp/send | P | `{phone, purpose: LOGIN|CHANGE_PHONE|DELETE_ACCOUNT, app}` | 429 (3/10min/phone, 10/h/IP) |
| POST | /auth/otp/verify | P | `{phone, code, app, device{id,name,platform}}` → tokens, `is_new_user` | 400 OTP_INVALID, 410 OTP_EXPIRED, 429 |
| POST | /auth/email/register | P | `{email, password(≥10, zxcvbn≥3), full_name}` | 409 EMAIL_TAKEN |
| POST | /auth/email/login | P | `{email, password, app, device}` | 401 |
| POST | /auth/email/forgot · /auth/email/reset | P | token via email (30 min) | |
| POST | /auth/google | P | `{id_token, app, device}` | 401 |
| POST | /auth/refresh | P (refresh) | `{refresh_token}` → new pair (rotation) | 401 REFRESH_REUSED (family revoked) |
| POST | /auth/logout | C/V | `{all_devices?:bool}` | |
| GET | /auth/sessions · DELETE /auth/sessions/{id} | C/V | list/revoke | |
| POST | /auth/admin/login · /auth/admin/mfa | P | email+pwd then TOTP | 401 |

Example `POST /auth/otp/verify` → 200
```json
{ "access_token": "eyJ...", "expires_in": 900, "refresh_token": "rt_3f9c...", 
  "user": { "id": "0b6e...", "full_name": null, "phone": "+919847012345", "locale": "en", "roles": ["CUSTOMER"] },
  "is_new_user": true }
```

## 16.2 Users / customers
| Method | Path | Auth | Purpose |
|---|---|---|---|
| GET/PATCH | /me | C/V | profile (name, email, avatar, locale, default_city_id) |
| POST | /me/phone | C/V | change phone `{phone, otp}` |
| DELETE | /me | C/V | `{otp, reason}` → 409 HAS_ACTIVE_BOOKINGS |
| GET/POST/PATCH/DELETE | /me/addresses[/{id}] | C | addresses |
| POST/DELETE | /me/devices | C/V | FCM token register/unregister |
| GET/PUT | /me/notification-preferences | C/V | |
| GET / PUT / DELETE | /me/favourites[/{serviceId}] | C | PUT adds (idempotent) |

## 16.3 Catalogue & discovery
| Method | Path | Auth | Purpose / params |
|---|---|---|---|
| GET | /app/config | P | min versions, feature flags, support contacts |
| GET | /cities · /cities/{id}/localities | P | |
| GET | /event-types | P | |
| GET | /categories | P | tree with booking_model, icons |
| GET | /categories/{id}/schema | P | attributes, filters, capacity ranges, package template |
| GET | /home | P/C | `city_id` → banners, sections |
| GET | /search | P/C | `q, category_id, city_id, lat, lng, radius_km, date, slot, start_time, end_time, guests, price_min, price_max, rating_min, verified, available_only, attrs[seating_capacity][gte]=300, attrs[ac]=true, sort=relevance|distance|price_asc|price_desc|rating|popularity, cursor, limit` |
| GET | /search/suggest | P | `q` → categories, services, localities |
| GET | /services/{idOrSlug} | P | detail incl. packages, addons, media, policy, rating summary |
| GET | /services/{id}/reviews | P | cursor |
| GET | /search/compare | P | `ids=a,b,c&date=&slot=&lat=&lng=` (2–4, same main category) — moved from /services/compare to avoid clashing with /services/{slug} |
| GET | /services/{id}/calendar | P | `month=2026-12&resource_id=` → per-day/slot states |

`GET /search?category_id=aud&city_id=tvm&date=2026-12-20&slot=EVENING&guests=300&sort=distance&lat=8.52&lng=76.94` → 200
```json
{ "data": [{
   "id": "8f1a...", "slug": "lotus-convention-centre-kazhakkoottam", "title": "Lotus Convention Centre",
   "vendor": { "id": "v_12", "name": "Lotus Events Pvt Ltd", "verified": true },
   "cover_url": "https://cdn.bkevents.in/s/8f1a/cover_w640.webp", "locality": "Kazhakkoottam", "distance_km": 6.4,
   "rating": { "avg": 4.6, "count": 128 }, "price_from": { "amount_minor": 6000000, "currency": "INR", "formatted": "₹60,000" },
   "chips": ["AC", "Seats 800", "Parking 150"], "availability": { "date": "2026-12-20", "slot": "EVENING", "status": "AVAILABLE" } }],
  "page": { "next_cursor": "eyJvIjoyMH0", "has_more": true }, "facets": { "price": {"min": 2500000, "max": 30000000} } }
```

## 16.4 Availability & quotes
| Method | Path | Auth | Purpose |
|---|---|---|---|
| POST | /availability/check | P/C | Body by model: `{service_id, package_id?, date, slot? | start_at,end_at, guests?, qty?, location?, check_in?, check_out?, vehicle_type?}` → `{available, reasons[], alternatives[]}` |
| POST | /quotes | C | Same body + `addons[], coupon_code?, payment_option` → quote with breakdown, `expires_at` (10 min) |

`POST /quotes` → 201
```json
{ "quote_id": "q_7c2e...", "expires_at": "2026-11-11T10:40:00+05:30", "available": true,
  "lines": [
    { "type": "PACKAGE", "name": "Evening slot – Wedding", "qty": 1, "amount_minor": 12000000, "tax_rate_bps": 1800, "tax_minor": 2160000 },
    { "type": "FEE", "name": "Convenience fee", "amount_minor": 19900, "tax_minor": 3582 } ],
  "discount_minor": 0, "tax_minor": 2163582, "total_minor": 14183482,
  "schedule": [ { "kind": "ADVANCE", "amount_minor": 3563482, "due": "on_acceptance" },
                { "kind": "BALANCE", "amount_minor": 10620000, "due_at": "2026-12-13T00:00:00+05:30" } ],
  "policy": { "tiers": [{"min_days":30,"refund_pct":75},{"min_days":7,"refund_pct":25},{"min_days":0,"refund_pct":0}] } }
```

## 16.5 Events
| Method | Path | Auth | Purpose |
|---|---|---|---|
| GET/POST | /events | C | list/create `{name, event_type_id, starts_at, ends_at, guest_count(1–10000), city_id, address?, location?, budget_minor?, description?, special_requirements?}` |
| GET/PATCH/DELETE | /events/{id} | C (owner) | delete only if no active bookings |
| GET | /events/{id}/summary | C | bookings by category, budget totals |
| GET/PUT | /events/{id}/budget | C | allocations `[{category_id, allocated_minor}]` |
| CRUD | /events/{id}/expenses | C | manual expenses |
| GET/PUT/DELETE | /events/{id}/invitation | C (owner) | digital invitation `{template: marigold|peacock|rose|midnight, title, intro, hosts, message, venue}` → `url` |
| GET | /invite/{slug} (no /api/v1 prefix) | P | invitation page; card and video are made in the guest's browser |
| CRUD | /events/{id}/tasks · /timeline · /guests · /guest-groups | C | P3 |
| GET/POST | /public/rsvp/{token} | P | P3 RSVP page data/submit |

## 16.6 Bookings (customer)
| Method | Path | Auth | Purpose / errors |
|---|---|---|---|
| POST ⓘ | /bookings | C | `{quote_id, event_id?, customer_notes?, service_address?}` → 201 PENDING_VENDOR_APPROVAL (or AWAITING_PAYMENT if instant). 409 QUOTE_EXPIRED/SLOT_UNAVAILABLE, 422 rules |
| GET | /bookings | C | `status_group=upcoming|requests|past|cancelled, event_id` |
| GET | /bookings/{id} | C (owner) | detail + history + payments |
| GET | /bookings/{id}/cancellation-preview | C | refund breakdown |
| POST ⓘ | /bookings/{id}/cancel | C | `{reason}` → refund rows |
| POST | /bookings/{id}/dispute | C | `{reason_code, description, attachments[]}` |
| GET | /bookings/{id}/invoices/{invoiceId} | C | signed PDF URL |
| POST | /rfqs · GET /rfqs | C | `{category_id (QUOTE_ONLY), event_id?, brief (20–4000), budget_minor?, needed_on, guests?, vendor_ids[1..5]}` (vendors ACTIVE + approved for the category); RFQ open 14 days or until needed_on |
| GET | /rfqs/{id} (vendors + latest quote each with `price` preview: tax, fee, total, pay_now) · POST /rfqs/{id}/cancel · POST /rfqs/{id}/quotes/{quoteId}/accept ⓘ `{customer_notes?, service_address?}` · POST …/decline | C | accept → booking AWAITING_PAYMENT, HARD hold 24 h, other quotes DECLINED_BY_CUSTOMER, RFQ CLOSED |
| POST ⓘ | /checkout-groups | C | P2 multi-vendor |

`POST /bookings` → 201
```json
{ "id": "b_51d0...", "code": "BKE-2026-004213", "status": "PENDING_VENDOR_APPROVAL", "payment_status": "UNPAID",
  "vendor_response_due_at": "2026-11-13T10:30:00+05:30", "event_id": "e_9a1...",
  "service": { "id": "8f1a...", "title": "Lotus Convention Centre" }, "starts_at": "2026-12-20T15:00:00+05:30",
  "ends_at": "2026-12-20T23:00:00+05:30", "guest_count": 300, "total": { "amount_minor": 14183482, "currency": "INR" } }
```

## 16.7 Payments & refunds
| Method | Path | Auth | Purpose |
|---|---|---|---|
| POST ⓘ | /bookings/{id}/payments | C | `{kind: ADVANCE|BALANCE|FULL}` → Razorpay order `{payment_id, gateway_order_id, amount_minor, key_id}`; 409 HOLD_EXPIRED / INVALID_STATE |
| POST | /payments/{id}/verify | C | `{razorpay_payment_id, razorpay_order_id, razorpay_signature}` → current booking state (idempotent) |
| GET | /payments/{id} | C | status |
| POST | /webhooks/razorpay | S | `X-Razorpay-Signature` HMAC-SHA256; events: payment.authorized, payment.captured, payment.failed, order.paid, refund.processed, refund.failed, transfer.processed, payout.* ; always 200 after persisting `payment_events` |
| GET | /bookings/{id}/refunds | C | refund tracker |

## 16.8 Coupons, reviews, chat, notifications, support
| Method | Path | Auth | Purpose |
|---|---|---|---|
| GET | /coupons/available | C | `service_id?` |
| POST | /coupons/validate | C | `{code, quote_id}` |
| POST | /bookings/{id}/review | C | `{rating 1–5, sub_ratings{quality,value,punctuality,communication}, title?, body?(≤2000), media_ids[]}`; 422 NOT_COMPLETED / WINDOW_CLOSED |
| POST | /vendor/reviews/{id}/reply | V | `{reply}` |
| GET/POST | /conversations | C/V | start `{vendor_id, service_id?}` |
| GET/POST | /conversations/{id}/messages | C/V | `{kind, body, media_id?}` |
| WS | /ws (Socket.IO) | C/V | events: `message:new`, `message:read`, `booking:updated`, `typing` |
| GET | /notifications · POST /notifications/read | C/V | inbox |
| GET/POST | /support/tickets · /support/tickets/{id}/messages | C/V | |
| POST | /media/upload-url | C/V/A | `{purpose, mime, size_bytes}` → `{upload_url, media_id, expires_in}`; 422 for type/size |
| POST | /media/{id}/confirm | C/V/A | after upload; triggers scan + variants |

## 16.9 Vendor APIs (`/vendor/*`, all **V**, vendor resolved from token + `X-Vendor-Id` if user has many)
| Method | Path | Purpose |
|---|---|---|
| POST | /vendor/register | create vendor DRAFT `{business_name, legal_type, category_ids[], ...}` |
| GET/PATCH | /vendor/profile | profile, address, service areas |
| POST/GET | /vendor/documents | `{doc_type, media_id}` |
| POST | /vendor/submit-verification | DRAFT/REJECTED → PENDING/RESUBMITTED; 422 missing docs |
| GET/POST/PATCH | /vendor/bank-accounts | add (OTP), set primary |
| GET | /vendor/dashboard | `period=7d|30d|fy` KPIs |
| CRUD | /vendor/services · /vendor/services/{id}/packages · /addons · /media · /pricing-rules | |
| POST | /vendor/services/{id}/submit | → PENDING_REVIEW |
| POST | /vendor/services/{id}/deactivate · /activate | |
| CRUD | /vendor/resources · /vendor/resources/{id}/rules · /overrides | |
| GET | /vendor/calendar | `from, to, resource_ids[]` |
| POST/DELETE | /vendor/blocks | `{resource_id, start_at, end_at, reason}` (409 if confirmed overlap) |
| PUT | /vendor/resources/{id}/inventory | `{date, total_qty}` bulk |
| CRUD | /vendor/menu-items · /vendor/cancellation-policies | |
| GET | /vendor/bookings | `status, from, to, service_id, q` |
| GET | /vendor/bookings/{id} | detail (contact masked until CONFIRMED) |
| POST ⓘ | /vendor/bookings/{id}/accept | `{note?}` → AWAITING_PAYMENT; 409 SLOT_UNAVAILABLE |
| POST ⓘ | /vendor/bookings/{id}/reject | `{reason_code, note}` |
| POST | /vendor/bookings/{id}/assign | `{staff_ids[]}` |
| POST | /vendor/bookings/{id}/start · /complete | |
| POST ⓘ | /vendor/bookings/{id}/offline-payment | `{amount_minor, method, reference, proof_media_id}` |
| POST ⓘ | /vendor/bookings/{id}/cancel | `{reason}` penalty preview first via GET …/cancellation-preview |
| GET/POST | /vendor/rfqs?status=NEW|QUOTED|CLOSED · GET /vendor/rfqs/{id} · POST /{id}/quotes `{service_id, lines[{name,qty,unit_price_minor}], starts_at, ends_at, valid_until (≤14 d, before event), terms?}` (new version on revise) · POST /{id}/quotes/{qid}/withdraw · POST /{id}/decline `{reason?}` | respond to RFQ |
| GET | /vendor/finance/summary · /ledger · /statements?month= · /tax-reports | |
| GET/POST | /vendor/payouts | request `{amount_minor?}` (default all eligible) |
| GET | /vendor/billing | mode, visibility + reasons, current/pending subscription, history, plans, `online_available` |
| POST ⓘ | /vendor/billing/checkout | OWNER; `{plan_id?}` → Razorpay order |
| POST | /vendor/billing/subscriptions/{id}/verify | OWNER; `{razorpay_payment_id, razorpay_order_id, razorpay_signature}` |
| CRUD | /vendor/staff | invite `{phone, role}`; owner cannot be removed |

`POST /vendor/bookings/{id}/accept` → 200
```json
{ "id": "b_51d0...", "status": "AWAITING_PAYMENT", "hold": { "kind": "HARD", "expires_at": "2026-11-11T11:05:00+05:30" },
  "conflicting_requests": [{ "id": "b_77aa...", "code": "BKE-2026-004219" }] }
```

## 16.10 Admin APIs (`/admin/*`, **A** + permission)
| Method | Path | Permission |
|---|---|---|
| GET | /admin/dashboard | dashboard:read |
| GET/PATCH | /admin/customers[/{id}] · POST …/suspend · /reactivate · /anonymize | customer:read/write |
| GET | /admin/vendors · /admin/vendors/{id} | vendor:read |
| POST | /admin/vendors/{id}/verification | vendor:verify `{action: START_REVIEW|APPROVE|REJECT|SUSPEND|REACTIVATE, field_issues?, note}` |
| PATCH | /admin/vendors/{id}/commission | commission:write `{rate_bps, valid_from}` |
| CRUD | /admin/categories (list includes capacity_ranges + counts) · /{id}/attributes (effective incl. parent; POST/PATCH; /{attrId}/deprecate) · /{id}/capacity-ranges · /{id}/validate-attributes · /event-types; changing booking_model also needs category:booking_model | category:write |
| GET/POST | /admin/services · GET /{id} (full listing incl. drafts, resources, moderation trail) · POST /{id}/moderate {APPROVE/REJECT/HIDE/REMOVE, reason} · /{id}/feature {until or null} | service:moderate |
| GET | /admin/bookings | booking:read (filters: code, date range, category, vendor, customer, status, city) |
| POST | /admin/bookings | booking:create (P2 manual) |
| POST | /admin/bookings/{id}/cancel | booking:cancel `{policy: AUTO|OVERRIDE, refund_minor?, reason}` |
| POST | /admin/bookings/{id}/extend-hold | booking:write |
| GET/POST | /admin/disputes · GET /{id} · /{id}/review · /{id}/resolve | dispute:resolve |
| GET/POST/PATCH | /admin/tickets (status, priority, assignee=me/unassigned, overdue) · GET /{id} · POST /{id}/messages {body, internal, status} · PATCH /{id} {status, priority, assignee_id (must be support staff)} · GET /admin/support/agents | support:manage |
| GET | /admin/payments (completed payments) · /admin/reconciliation | payment:read |
| GET/POST/PATCH | /admin/billing/plans · /billing/subscriptions · /{id}/mark-paid · /{id}/cancel · /billing/commissions · /{bookingId}/mark-paid · /billing/vendors/{id} (mode) | see `billing.module.ts` |
| GET/POST | /admin/vendors/{id}/listing-options · /admin/vendors/{id}/services · /admin/services/{id}/photos · /{id}/publish | add a listing for a vendor; see `admin-listings.module.ts` |
| GET/POST | /admin/refunds · /{id}/approve | refund:approve |
| GET/POST | /admin/payouts/batches · /{id}/approve · /execute | payout:approve / payout:execute |
| GET | /admin/reports/{key} · POST /admin/exports | report:read |
| GET | /admin/reports/tax?month=YYYY-MM[&format=csv] · /admin/reports/bookings.csv?from&to&city_id | report:read |
| GET/POST | /admin/invoices?kind&month&number&booking_id&vendor_id&page&page_size (paged register: seller, buyer, taxable, GST, total) · GET /{id}/pdf (payment:read) · POST /admin/invoices/commission {month} (commission:write) | payment:read |
| CRUD | /admin/coupons · /banners · /notification-templates | content:write |
| GET/POST | /admin/push-campaigns `{title, body, image_media_id?, deep_link?, audience, city_id?}` (POST needs Idempotency-Key) · GET /admin/push-campaigns/reach | content:write |
| GET/PATCH | /admin/settings/push (which automatic notifications go out, and the IST hour of reminders) | content:write |
| GET/POST | /admin/coupons (list adds title_i18n, starts_at, per_user_limit, funded) · PATCH /{id} · POST /{id}/activate (coupon:fund_approve) · /{id}/deactivate | content:write |
| GET/POST | /admin/commission-rules (list adds scope_name for CATEGORY/VENDOR) | commission:write |
| GET/PATCH | /admin/settings `{online_payments}` | settings:write |
| CRUD | /admin/users · /admin/roles | admin:manage |
| GET | /admin/audit-logs | audit:read |

`POST /admin/vendors/{id}/verification` (reject)
```json
{ "action": "REJECT", "note": "Please re-upload documents",
  "field_issues": [ { "field": "documents.GST_CERT", "issue": "Name mismatch with PAN" },
                    { "field": "bank.ifsc", "issue": "IFSC does not match bank proof" } ] }
```
