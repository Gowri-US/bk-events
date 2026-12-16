# 03 – Customer App SRS (Flutter)

> §19 item 6. Screen-level UI in 14-ui-ux.md; APIs in 11-api.md. Phase tags as in 02.

## 6.1 Scope & Tech
- Package: `bk_events_app/`. Flutter 3.x, Dart, Riverpod (code-gen), GoRouter, Dio (+ interceptors: auth refresh, idempotency, retry), Freezed/json_serializable, Hive/Isar for cache, firebase_messaging, google_maps_flutter, razorpay_flutter, intl + ARB (en, ml).
- Architecture: feature-first, MVVM per feature:
```
lib/
  core/ (config, network/dio_client, auth/token_store, router, theme, l10n, widgets, utils, error)
  features/<feature>/
    data/ (dto, remote_source, repository_impl)
    domain/ (entities, repository interface)
    presentation/ (view_models = Riverpod Notifiers, screens, widgets)
  main_dev.dart / main_prod.dart (flavors)
```
Features: auth, home, search, service_detail, compare, events, budget, booking, checkout, payments, my_bookings, chat, notifications, reviews, favourites, profile, support, invitations(P3), guests(P3), checklist(P3).

## 6.2 Module requirements

### A1 Authentication (MVP)
| Req | Detail |
|---|---|
| Phone OTP | Enter +91 number → OTP (auto-read Android SMS Retriever) → if new: name, email(optional), language |
| Email | Email+password, forgot password via link |
| Google | `google_sign_in` → ID token → `/auth/google` |
| Session | Access token (15 min) in memory, refresh token (30 d) in `flutter_secure_storage`; silent refresh on 401 once |
| Profile | Name, photo, email, phone (change via OTP), language, default city |
| Addresses | Multiple, label (Home/Venue/Other), map pin, default flag |
| Saved methods | P2 via Razorpay tokens; app stores only token reference |
| Delete account | Confirm with OTP; blocked if active confirmed bookings (must cancel/complete first) |
| Logout | Clears tokens, FCM token unregistered |

### A2 Home (MVP)
Location selector (GPS or city list) · search bar · category grid (from API, admin ordered) · banners carousel (admin) · "Continue planning" card for upcoming event (countdown, budget used %) · Popular auditoriums (city) · Featured catering · Recommended vendors (rule-based MVP: rating × bookings in city) · Trending packages · Recently viewed (local) · Seasonal offers · Nearby (radius 15 km) · Quick links to bookings. Single aggregated API `/home?city=` cached 5 min.

### A3 Events (MVP)
- Fields: name, event_type (category list from admin `event_types`), start/end datetime (multi-day allowed: e.g. Haldi/Wedding/Reception as sub-events P3), guests, city, address+map, budget, description, special requirements.
- Event dashboard: header (date countdown, guests, location), budget bar, "Services" list grouped by category with status chips, "Add service" CTA that opens search pre-filtered by event date/guests/location.
- Editing date/guests after bookings exist → warning listing affected bookings; does not alter bookings automatically (modification request per booking, P2).

### A4 Auditorium booking (MVP)
- Search params: city/locality or map radius, date, slot (Morning/Evening/Full day/custom time), guests → capacity range, price range, facilities (AC, parking, generator, bridal room, dining hall, kitchen, stage, decoration allowed), rating, verified.
- Detail page: gallery (images + videos), name, vendor, rating, address+map+directions, seating & dining capacity, facilities chips, slots & prices calendar (green available / amber requested / grey booked), packages, rules, cancellation policy, reviews, similar halls.
- Actions: favourite, share, compare, chat, request site visit (P2: date/time proposal → vendor confirms), **Check availability → Book**.
- Booking form: event (pick or create), date, slot, guests, package, add-ons, notes → summary → submit request (creates hold).

### A5 Catering (MVP)
- Filters: veg/non-veg, cuisines (Kerala sadya, North Indian, Arabic, Chinese, multi-cuisine), price/plate, min guests, service area covers event location.
- Package view: per-person price, menu items grouped by course, photos, min/max guests, inclusions (serving staff, crockery, transport), extras (₹/plate).
- Custom menu: select items from vendor menu catalogue → request quote.
- Food tasting appointment (P2).
- Availability check = date + guests ≤ remaining daily capacity.

### A6 Other services (MVP for photography, decoration, sound/light, DJ/anchor, travel; P2 accommodation)
Each category uses admin-defined attributes. Booking inputs by model:
| Model | Inputs |
|---|---|
| TEAM (photo, decor, sound, DJ, anchor, planner) | date, start/end time, location, package, add-ons |
| VEHICLE (car, bus, tempo traveller, airport pickup) | vehicle type, date/time, pickup, drop, est. km/hours, passengers |
| ROOM_INVENTORY (hotel/resort) | check-in, check-out, room type, rooms, guests |
| QUOTE_ONLY (wedding planning, complex decor) | brief, budget, date → RFQ |

### A7 Search & discovery (MVP)
Global search with suggestions (categories, services, localities). Filters panel generated from category `filterable` attributes + common filters. "Available only" toggle requires date. Sorting per FR-SRCH-03. Results show card: image, name, locality+distance, rating(count), starting price "from ₹X", key attribute chips, verified badge, availability badge for chosen date.

### A8 Compare (MVP)
Up to 4 same-category services; table rows: price (for selected package/date), rating, distance, capacity, facilities (✓/✗), package inclusions, cancellation tier summary, verified, availability on event date. Sticky "Book" per column.

### A9 Budget planner (MVP simple)
- Total budget; allocations per category (suggested split for event type, editable: e.g. Wedding: venue 25%, catering 35%, decor 10%, photo 12%, travel 5%, stay 5%, entertainment 3%, other 5%).
- Shows per category: allocated, estimated (requests/quotes), committed (confirmed total), paid, pending.
- Totals: estimated total, confirmed cost, pending dues, remaining, utilization % with colour thresholds (≤80 green, ≤100 amber, >100 red).
- Manual expense entries (offline vendors) — MVP.

### A10 Checkout (MVP)
Summary: service, package, date/slot, guests, add-ons, line items, discounts, taxes (GST by HSN/SAC), convenience fee, total, payment schedule (advance now / balance by date). Coupon apply. Payment options per service: Advance / Full. Razorpay sheet. Result screen + receipt. Booking stays `AWAITING_PAYMENT` with countdown if payment fails/pending; retry allowed until hold expiry.

### A11 My bookings (MVP)
Tabs: Upcoming / Requests / Past / Cancelled. Booking detail: status timeline, vendor card (contact after confirm), event link, payment schedule with "Pay balance", invoices/receipts download, cancel (shows refund preview from policy), raise issue, chat, review (after completion). Refund tracker (initiated → processed → credited, with Razorpay ARN).

### A12 Communication (MVP)
Chat list + chat room (WebSocket, fallback polling), quick replies, image attach, booking/quote cards in chat, read receipts. Phone numbers & URLs masked before confirmation (anti-disintermediation). Notifications inbox; preferences. Support: create ticket (category, booking, description, attachments), ticket thread.

### A13 Additional
| Feature | Phase |
|---|---|
| Reviews & ratings | MVP |
| Saved vendors | MVP |
| Coupons wallet | MVP |
| Multi-language en/ml | MVP |
| Digital invitations (template + share link) | P3 |
| Guest list + groups + RSVP (public link, no login) | P3 |
| Checklist (templates) | P3 |
| Timeline / run sheet | P3 |
| Referral (₹ credit after friend's first confirmed booking) | P3 |
| Loyalty points | P4 |

## 6.3 Customer validations (client + server)
- Event date ≥ today + 1 day; ≤ 2 years ahead.
- Guests 1–10,000; must fit service min/max.
- Booking date within service booking window (min lead time, e.g. 3 days for catering).
- Phone E.164; Indian numbers default.
- Upload ≤ 10 MB image (jpg/png/webp/heic).
