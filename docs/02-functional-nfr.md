# 02 – Functional & Non-Functional Requirements

> §19 items 4–5. Phase tags: **MVP**, **P2**, **P3**, **P4**. Detailed per-app behaviour lives in 03/04/05 SRS; this file is the cross-cutting catalogue.

## 4. Functional Requirements

### FR-AUTH – Identity
| ID | Requirement | Phase |
|---|---|---|
| FR-AUTH-01 | Register/login with mobile + OTP (6 digits, 5 min TTL, 3 verify attempts) | MVP |
| FR-AUTH-02 | Email + password login, email verification link | MVP |
| FR-AUTH-03 | Google sign-in (ID token verified server-side) | MVP |
| FR-AUTH-04 | Link multiple identities (phone, email, Google) to one user | MVP |
| FR-AUTH-05 | Session list + revoke per device; logout all | MVP |
| FR-AUTH-06 | Account deletion: soft delete, PII anonymized after 30 days, financial records retained 8 yrs (Indian tax law) | MVP |
| FR-AUTH-07 | Same user can be customer and vendor (role per app) | MVP |

### FR-CAT – Catalogue & Categories
| ID | Requirement | Phase |
|---|---|---|
| FR-CAT-01 | Admin CRUD categories (2 levels: main → sub), icons, images, sort order, active flag, translations | MVP |
| FR-CAT-02 | Each category has `booking_model` (SLOT, CAPACITY, TEAM, VEHICLE, ROOM_INVENTORY, QUOTE_ONLY) | MVP |
| FR-CAT-03 | Admin defines category attributes (type, unit, required, filterable, options) | MVP |
| FR-CAT-04 | Admin defines capacity ranges per category (e.g. 50–100) used as filters | MVP |
| FR-CAT-05 | Package templates per category (e.g. catering = per-person; auditorium = per-slot) | MVP |

### FR-SVC – Vendor Services
| ID | Requirement | Phase |
|---|---|---|
| FR-SVC-01 | Vendor creates services in categories it is approved for | MVP |
| FR-SVC-02 | Service has attributes (from category), media, packages, policies, location, service area | MVP |
| FR-SVC-03 | Service status: DRAFT → PENDING_REVIEW → PUBLISHED / REJECTED; INACTIVE | MVP |
| FR-SVC-04 | Resources (halls, vehicles, teams, room types) owned by vendor, linked to services | MVP |
| FR-SVC-05 | Packages with items, price model (FLAT, PER_PERSON, PER_HOUR, PER_DAY, PER_KM, PER_NIGHT), min/max qty | MVP |
| FR-SVC-06 | Add-ons (e.g. drone +₹15,000) | MVP |
| FR-SVC-07 | Seasonal / date-specific pricing rules (muhurtham dates, weekends) | P2 |

### FR-AVL – Availability
| ID | Requirement | Phase |
|---|---|---|
| FR-AVL-01 | Weekly recurring rules (open hours / slots per weekday) per resource | MVP |
| FR-AVL-02 | Date overrides & blocks (maintenance, private, holiday) | MVP |
| FR-AVL-03 | Named slots for auditoriums (Morning 6–14, Evening 15–23, Full day) | MVP |
| FR-AVL-04 | Buffer before/after (setup/cleaning) per resource | MVP |
| FR-AVL-05 | Daily capacity (guests/plates) per catering service | MVP |
| FR-AVL-06 | Team count per photo/decor vendor; travel buffer | MVP |
| FR-AVL-07 | Room inventory per room type per night | P2 |
| FR-AVL-08 | Calendar sync (Google Calendar export ICS) | P3 |

### FR-SRCH – Discovery
| ID | Requirement | Phase |
|---|---|---|
| FR-SRCH-01 | Global text search (name, category, locality) with Malayalam transliteration tolerance via trigram | MVP |
| FR-SRCH-02 | Filters: category, city/locality, radius, date+slot availability, guests, price range, rating, verified, attributes flagged filterable | MVP |
| FR-SRCH-03 | Sort: relevance, distance, price asc/desc, rating, popularity | MVP |
| FR-SRCH-04 | Compare up to 4 services in same category | MVP |
| FR-SRCH-05 | Favourites, recently viewed | MVP |
| FR-SRCH-06 | Personalized recommendations | P4 |

### FR-EVT – Events & planning
| ID | Requirement | Phase |
|---|---|---|
| FR-EVT-01 | Create event (name, type, date(s), times, guests, location, budget, notes) | MVP |
| FR-EVT-02 | Bookings link to event; event dashboard shows all vendors and payments | MVP |
| FR-EVT-03 | Budget planner: allocation per category, committed vs paid vs remaining | MVP |
| FR-EVT-04 | Checklist with templates per event type | P3 |
| FR-EVT-05 | Timeline (run-sheet) | P3 |
| FR-EVT-06 | Guests, groups, RSVP, digital invites (share link/WhatsApp) | P3 |

### FR-BKG – Booking
| ID | Requirement | Phase |
|---|---|---|
| FR-BKG-01 | Quote → hold → request → vendor accept/reject → pay → confirm | MVP |
| FR-BKG-02 | Instant book for services that opt in | P2 |
| FR-BKG-03 | Multi-vendor checkout (cart) per event | P2 |
| FR-BKG-04 | Custom quotation flow (customer RFQ, vendor quotes, customer accepts → booking) | MVP for QUOTE_ONLY categories |
| FR-BKG-05 | Modification request (date/guest change) re-checks availability, price diff | P2 |
| FR-BKG-06 | Cancel per policy; vendor cancel; admin cancel | MVP |
| FR-BKG-07 | Full status history with actor + reason | MVP |
| FR-BKG-08 | Site visit / food tasting appointments | P2 |
| FR-BKG-09 | Admin manual booking (phone orders) | P2 |

### FR-PAY – Payments & finance
| ID | Requirement | Phase |
|---|---|---|
| FR-PAY-01 | Razorpay checkout: UPI, cards, netbanking, wallets | MVP |
| FR-PAY-02 | Advance, balance, full payment; offline balance marking | MVP |
| FR-PAY-03 | Coupons (platform-funded or vendor-funded) | MVP (platform), P2 (vendor) |
| FR-PAY-04 | Invoices: platform fee invoice + vendor service invoice (on behalf) PDF | MVP |
| FR-PAY-05 | Refunds via Razorpay, partial, tracked | MVP |
| FR-PAY-06 | Commission & ledger, vendor earnings, payout requests, statements | MVP |
| FR-PAY-07 | Auto split payouts (Razorpay Route) | P2 |
| FR-PAY-08 | Saved payment methods (Razorpay tokenization) | P2 |

### FR-COM – Communication
| ID | Requirement | Phase |
|---|---|---|
| FR-COM-01 | Chat per (customer, vendor) with booking context; text + images | MVP |
| FR-COM-02 | Push (FCM), SMS (OTP + critical), email (receipts) | MVP |
| FR-COM-03 | WhatsApp templates (booking confirmed, payment due) | P2 |
| FR-COM-04 | Support tickets + dispute flow | MVP (tickets), P2 (disputes UI) |
| FR-COM-05 | Notification preferences per channel | MVP |

### FR-TRUST – Quality
| ID | Requirement | Phase |
|---|---|---|
| FR-TRUST-01 | Vendor KYC (PAN, GST, Aadhaar-masked/ID, bank proof) | MVP |
| FR-TRUST-02 | Reviews with rating sub-scores, photos, vendor reply, moderation | MVP |
| FR-TRUST-03 | Report listing/review | MVP |

### FR-ENG – Engagement
| Referral (P3), loyalty points (P3), offers & banners (MVP), multi-language (MVP: en, ml). |

## 5. Non-Functional Requirements

| ID | Area | Requirement |
|---|---|---|
| NFR-01 | Performance | p95 API < 300 ms for reads, < 800 ms for booking writes at 50 rps; search p95 < 500 ms |
| NFR-02 | Scale (Y1) | 50k customers, 2k vendors, 200 concurrent users, 3k bookings/month; design to 10× without re-architecture |
| NFR-03 | Availability | 99.5% monthly (single region, single VPS + managed DB); planned maintenance at 02:00–04:00 IST |
| NFR-04 | Consistency | Booking/payment state strongly consistent (PostgreSQL serializable/row locks); search may lag ≤ 60 s |
| NFR-05 | Durability | RPO ≤ 15 min (WAL/PITR), RTO ≤ 4 h |
| NFR-06 | Security | OWASP ASVS L2; see 12-auth-security |
| NFR-07 | Privacy | DPDP Act 2023 compliance: consent, purpose limitation, deletion, breach notice |
| NFR-08 | Mobile | Android 8+ (API 26), iOS 14+; cold start < 3 s on mid-range; APK < 40 MB; works on 3G with image placeholders |
| NFR-09 | Offline | Read-only cache of my bookings & events; queued chat send |
| NFR-10 | Accessibility | WCAG 2.1 AA contrast, font scaling up to 130%, screen-reader labels |
| NFR-11 | i18n | All strings externalized (ARB/next-intl); DB translatable fields as `jsonb {en, ml}`; currency/date via locale |
| NFR-12 | Observability | Structured JSON logs with request id; metrics; error tracking; audit log for all admin and money actions |
| NFR-13 | Maintainability | Module boundaries enforced (lint rule), 70% unit coverage on domain modules, 90% on booking/payments |
| NFR-14 | Portability | Docker images; no vendor-locked services except Razorpay/FCM behind adapters |
| NFR-15 | Cost | Infra ≤ ₹15,000/month at launch (see 17-deployment) |
| NFR-16 | Time | All timestamps stored UTC (`timestamptz`); display in event's timezone (default Asia/Kolkata) |
| NFR-17 | Idempotency | All POSTs creating money/booking state accept `Idempotency-Key` |
| NFR-18 | Retention | Chat 2 yrs, audit 3 yrs, financial 8 yrs, KYC docs 8 yrs after relationship ends |
