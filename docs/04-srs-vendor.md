# 04 – Vendor App SRS (Flutter, one app for all categories)

> §19 item 7. Package `bk_events_vendor_app/`. Same tech & folder pattern as customer app (03 §6.1). Category-specific screens are **driven by category metadata** (booking_model + attribute definitions), not hardcoded per category.

## 7.1 Dynamic UI principle
- `GET /categories/{id}/schema` returns attribute definitions → vendor app renders forms via a `DynamicFormBuilder` widget (text, number+unit, boolean, select, multiselect, range, time, media).
- `booking_model` selects which resource/availability editor is shown:

| booking_model | Resource editor | Availability editor |
|---|---|---|
| SLOT | Venues (halls) | Slot templates per weekday + blocks + buffers |
| CAPACITY | Kitchens/service units (optional) | Daily capacity (plates) + blocked dates |
| TEAM | Teams/crew (count, members) | Team calendar, max events/day, travel buffer |
| VEHICLE | Vehicles + drivers | Vehicle calendar, maintenance |
| ROOM_INVENTORY | Properties → room types (count) | Nightly inventory & rates calendar |
| QUOTE_ONLY | none | Blocked dates only |

## 7.2 Requirements

### B1 Registration & KYC (MVP)
Steps (resumable wizard, saved as DRAFT):
1. Phone OTP login (same auth service).
2. Business: owner name, business name, type (individual/partnership/company), categories (multi), description, years in business.
3. Location: address, map pin, service areas (cities/radius km).
4. Tax: GSTIN (validated format + checksum; optional if unregistered, then declare turnover < threshold), PAN.
5. Documents: owner ID (Aadhaar masked/Passport/DL), PAN card, GST cert, business licence (e.g. FSSAI for caterers — **required for catering**), cancelled cheque/bank proof.
6. Bank: account holder, number (entered twice), IFSC (validated via IFSC lookup) — penny-drop verification via RazorpayX/Fund Account Validation (P2; MVP manual check).
7. Portfolio: ≥ 3 images.
8. Submit → `PENDING`.

Verification states: `DRAFT → PENDING → UNDER_REVIEW → APPROVED → ACTIVE` plus `REJECTED` (with reasons per field) → `RESUBMITTED → UNDER_REVIEW`; `SUSPENDED ↔ ACTIVE` (reactivation); `DEACTIVATED` (vendor-closed). `APPROVED → ACTIVE` happens when at least one service is published and bank verified.

### B2 Dashboard (MVP)
KPI cards (period selector: 7d/30d/FY): new requests (with SLA timer), upcoming events (next 7 days), confirmed, completed, cancelled, gross bookings ₹, net earnings ₹, pending customer balances ₹, commission ₹, rating. Lists: "Action needed" (requests expiring, balance overdue, unanswered chats), today's schedule. Analytics (P2): views → enquiries → bookings funnel per service.

### B3 Service management (MVP)
- Services list (status chips). Create wizard: category → basic info (name en/ml, description) → attributes (dynamic) → location/service area → media (≤ 30 images, ≤ 3 videos ≤ 100 MB each, P2: 360 tour URL) → resources link → packages → pricing rules → policies (cancellation template or custom within admin bounds, advance %, balance due days, instant book on/off P2, min lead time, offline balance allowed) → preview → submit for review.
- Edits to price/policy on published service apply to *new* bookings only (bookings snapshot terms).
- Deactivate (hidden from search; existing bookings unaffected). Delete only if no bookings (else soft-delete).

### B4 Category-specific management
| Category | Specifics |
|---|---|
| Auditorium | Multiple halls per vendor; each hall: seating, dining, floating capacity, area sq ft, AC, facilities; slot templates (e.g. Morning 06:00–14:00 ₹60k, Evening 15:00–23:00 ₹70k, Full day ₹1.2L); setup/cleaning buffer; maintenance blocks |
| Catering | Menu catalogue (items, course, veg flag, photo), packages (item set, ₹/plate, min/max plates), extras, daily plate capacity, max events/day, service area radius, delivery/serving time windows, FSSAI no. |
| Photography | Packages (hours, photographers count, deliverables: edited photos, album pages, film length, drone), crew/teams, equipment list, portfolio albums, extra hour charge, travel charge/km beyond radius |
| Decoration | Themes with photos, package by stage size, flowers type (real/artificial), set-up time required |
| Travel | Vehicles (type, seats, AC, reg no., permit expiry, insurance expiry), drivers (name, licence, expiry, phone), pricing (per km, per day, min km, driver bata, night charge, tolls extra), pickup/drop |
| Accommodation | Properties, room types (count, max occupancy, amenities, photos), nightly base rate, seasonal rates, check-in/out times, extra bed |
| Others | Generic: packages + TEAM or QUOTE_ONLY model |

### B5 Availability (MVP)
Calendar month/week/day views per resource; colour legend (available, held, requested, confirmed, blocked, maintenance). Actions: block range (reason), weekly rules, slot templates, capacity overrides per date, bulk block. Conflict warning when blocking a date with pending/confirmed bookings (cannot block over confirmed; can over requested → auto-reject those with reason).

### B6 Bookings (MVP)
Inbox: New requests (countdown to expiry), Awaiting payment, Confirmed, In progress, Completed, Cancelled. Request detail: customer first name (full contact after confirm per R-14), event details, guests, package, add-ons, notes, price breakdown, conflicts with other requests. Actions: Accept, Reject (reason required), Request clarification (opens chat), Propose changes (alt price/date → customer accepts, P2), Assign staff/team, Mark started/completed, Record offline balance received (with proof), Cancel (penalty warning), Download booking sheet PDF.

### B7 Finance (MVP)
Earnings overview: gross, commission, GST on commission, TCS, TDS, refunds, net payable, paid out, pending (by eligibility date). Ledger list per booking. Payout requests (MVP: request → admin approves → bank transfer; P2: automated Route schedule). Statements: monthly PDF/CSV. Tax reports: TCS/TDS certificates download (quarterly). Bank account change requires OTP + re-verification + 24 h cooling period.

### B8 Staff (MVP basic, P2 full)
Owner invites staff by phone; roles: `MANAGER` (all except finance & bank), `COORDINATOR` (bookings + calendar + chat), `CREW` (assigned bookings only, read-only details, mark checklist), `ACCOUNTANT` (finance read). Custom permission toggles (P2). Assign booking to staff/team; staff availability (leave) blocks team capacity. Task list per booking (P2).

## 7.3 Vendor validations
- At least one package per published service; price > 0 unless QUOTE_ONLY.
- Advance % within admin bounds [10, 50]; cancellation tiers monotonic (more days → more refund).
- Slot times must not overlap within the same template unless one is "Full day" (which conflicts with both).
- Capacity: seating ≤ 20,000; dining ≤ seating.
- Vehicle registration format `KL-01-AB-1234` (state code configurable).
