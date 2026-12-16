# 14 – UI/UX Screen Specifications

> §19 item 19. Navigation diagrams in 15. Per screen: **Purpose · Layout · Components · Interactions · Nav · States** (L=loading, E=empty, X=error, S=success). Standard states (below) apply unless overridden.

## 19.0 Design system
| Token | Value |
|---|---|
| Brand primary | Deep maroon `#7A1F3D` (Kerala wedding silk) · on-primary white |
| Secondary | Temple gold `#C9A227` (accents, badges, ratings) |
| Neutral | `#1F1F24` text, `#5C5C66` secondary, `#E8E6EA` borders, `#FAF8F5` background (warm off-white) |
| Semantic | success `#1E8E5A`, warning `#D98E04`, error `#C62828`, info `#1565C0` |
| Dark mode | Supported (surface `#141218`), Phase 2 for apps, MVP for admin |
| Type | Apps: "Manrope" (Latin) + "Noto Sans Malayalam"; scale 12/14/16/20/24/32; admin: Inter |
| Spacing | 4-pt grid; screen padding 16; card radius 16 (apps), 8 (admin) |
| Elevation | Cards flat with 1px border; bottom sheets radius 24 |
| Icons | Material Symbols Rounded; category icons from admin (SVG) |
| Imagery | 16:9 cover, 1:1 thumbs, WebP, blurhash placeholders |
| Motion | 200 ms standard, hero transitions card→detail |
| Touch | ≥ 48dp targets; primary CTA in sticky bottom bar |
| Currency | `₹1,20,000` Indian grouping via `intl` `en_IN` |

**Standard states:** L = skeleton shimmer matching layout (no spinners on full screens); E = illustration + one-line message + primary action; X = inline banner "Couldn't load. Retry" with retry button, offline banner when no connectivity, cached data shown if available; S = snackbar (non-blocking) or full success screen for money/booking actions.

**Shared components:** `ServiceCard`, `PriceTag`, `RatingStars`, `VerifiedBadge`, `StatusChip` (colour per booking status), `MoneyBreakdown`, `DateSlotPicker`, `GuestStepper`, `FilterSheet`, `DynamicForm`, `MediaGallery`, `EmptyState`, `ErrorBanner`, `CountdownChip`, `StickyCTA`.

## 19.1 Customer app

Bottom nav (5): **Home · Search · My Events · Bookings · Profile**. Chat & notifications via app-bar icons.

| # | Screen | Purpose · Layout · Components | Interactions · Nav | State notes |
|---|---|---|---|---|
| C1 | Splash | Logo, version check | Force-update dialog if below min; → Onboarding (first run) / Home | X: offline → retry |
| C2 | Onboarding (3 slides) + language pick | Illustrations "Plan · Compare · Book"; EN/മലയാളം toggle | Skip / Next → Login | – |
| C3 | Login | Phone field (+91 prefix), "Continue", divider, Google button, "Use email" link, terms text | Continue → OTP; Google → Home or Profile setup | X: invalid number inline |
| C4 | OTP | 6 boxes, auto-read, 30 s resend timer, change number | Auto-submit on 6 digits → Profile setup (new) / Home | X: wrong code shake + attempts left; 429 shows wait time |
| C5 | Profile setup | Name, email (optional), city picker | Save → Home | – |
| C6 | Home | App bar: location chip (city ▾), bell, chat. Search field (tap → C8). Banners carousel. "Continue planning" event card (name, countdown, budget bar, "3 of 6 services booked"). Category grid (8 + "All"). Horizontal rails: Popular halls, Featured caterers, Recommended, Trending packages, Offers, Nearby, Recently viewed | Tap card → C10; category → C9; event card → C15; pull-to-refresh | L: skeleton rails; E (city has no vendors): "We're coming to {city} soon" + notify me |
| C7 | City selector | "Use current location", search, popular cities list | Select → Home refresh | X: permission denied → manual list |
| C8 | Search | Field with recent searches & suggestions (categories, services, localities) | Select → C9 with query | E: "No matches for 'x'" + suggestions |
| C9 | Results | Top: query chip row (date, guests, slot), filter button with count, sort dropdown, map/list toggle. List of `ServiceCard`s with availability badge. Map view: pins with price | Filter → FilterSheet (dynamic from category schema: price slider, capacity ranges, facilities checkboxes, rating, verified, available-only, distance); compare checkbox on card → floating "Compare (2)" bar → C12 | E: "No venues free on 20 Dec" + "Show nearby dates" (±3 days) + relax filters chips |
| C10 | Service detail | Collapsing gallery (photos/videos, count badge), title, vendor + verified, rating (tap → reviews), location row with distance & map preview; key facts chips (capacity, AC, parking); tabs: Overview · Packages · Availability · Reviews · Policies; sticky bottom: "From ₹60,000" + **Check availability** | Heart, share, compare, chat (→ C26), site-visit request (P2). Package select → bottom sheet details. Availability tab = month calendar with colour states and slot list | X: service unpublished → "No longer available" + similar |
| C11 | Availability & booking options (bottom sheet / screen) | Event selector (existing or "+ New event"), date picker, slot chips / time range / check-in-out / pickup-drop (by booking_model), guests stepper (validated vs min/max), package radio, add-ons checklist, notes | "Check" → server check; available → price → **Continue** → C13; unavailable → alternatives (other slots, dates, similar services) | L: inline spinner on button; X: 409 → message + alternatives |
| C12 | Compare | Horizontal scroll table, sticky first column; rows per 03 A8; best value highlighted gold | Remove column; "Book" per column → C11 | E: needs ≥ 2 |
| C13 | Booking summary / checkout | Sections: Service & event; Date/slot/guests; Line items; Coupon field + "View offers"; `MoneyBreakdown` (subtotal, discount, GST, fee, total); Payment schedule (advance now later / balance due date) toggle Advance/Full (only payable after vendor acceptance for request-mode — shown as "Pay after vendor accepts"); cancellation policy summary; T&C checkbox | **Send request** (request mode) → C14; **Pay ₹X** (instant/accepted) → Razorpay sheet → C14 | Quote expiry countdown; expired → "Prices refreshed" re-quote; X: payment fail → retry sheet with reason |
| C14 | Result | Success: animation, booking code, status text ("Request sent – vendor responds within 48 h" / "Booking confirmed!"), next steps, buttons: View booking, Back to event | → C18 / C15 | Pending payment state: "Confirming your payment…" polling up to 60 s then "We'll notify you" |
| C15 | My events list | Cards per event (cover by type, date, countdown, guests, budget %) + FAB "New event" | Tap → C16; FAB → C17 | E: illustration "Plan your first event" + CTA |
| C16 | Event dashboard | Header (name, date, venue, guests, edit). Tabs: **Services** (category rows: booked vendor card with status chip / "Find {category}" CTA), **Budget** (C19), **Checklist** P3, **Guests** P3, **Timeline** P3 | Find → C9 pre-filtered with event date/guests/city | – |
| C17 | Create/edit event | Form: name, type (chips), date range, start/end time, guests, city + map pin address, budget (₹ formatted), description, special requirements | Save → C16; date change with bookings → warning dialog | Validation inline |
| C18 | Bookings list | Tabs Upcoming/Requests/Past/Cancelled; card: service thumb, code, date, status chip, amount due badge | → C18a | E per tab |
| C18a | Booking detail | Status timeline (stepper), countdown chip (vendor response / payment window), service & vendor card (call/WhatsApp after confirm), details, payment schedule with **Pay balance**, invoices, actions: Cancel (→ preview sheet with refund amount, reason select, confirm), Chat, Help, Review (after completion) | Pay → Razorpay; cancel confirm → refund tracker section appears | X: action 409 → refresh state |
| C19 | Budget planner | Donut chart by category, total budget editable, per-category rows (allocated / committed / paid / remaining bar), add manual expense, utilization % with colour | Edit allocations sheet (sliders/amount; "Suggested split") | E: "Set a budget" CTA |
| C20 | Reviews write | Stars, sub-ratings, text, photos (≤5) | Submit → thanks | – |
| C21 | Favourites | Grid of saved services, grouped by category | – | E |
| C22 | Notifications | Grouped by day; tap deep-links | Mark all read | E |
| C23 | Profile | Avatar, name, phone; list: Addresses, Payment methods (P2), Language, Notifications prefs, Coupons, Refer & earn (P3), Help & support, Terms/Privacy, Delete account, Logout | – | – |
| C24 | Support | Tickets list, New ticket form (category, booking, description, attachments), ticket thread | – | – |
| C25 | Chat list | Conversations (vendor logo, last msg, unread) | → C26 | E |
| C26 | Chat room | Messages, booking/quote cards, image send, masked-number notice, quick replies ("Is this date available?") | Quote card "Accept" → booking flow | Offline: queued messages with clock icon |
| C27 | RFQ create / quotes compare | Brief form; quotes list with totals & validity | Accept quote → C13 | – |
| C28 | Delete account | Warning, blockers list, OTP confirm | → logout | – |

## 19.2 Vendor app

Bottom nav: **Dashboard · Bookings · Calendar · Services · More** (More: Finance, Staff, Chat, Reviews, Profile, Support, Settings).

| # | Screen | Purpose · Layout · Components | Interactions · Nav | States |
|---|---|---|---|---|
| V1 | Login/OTP | Same as customer, vendor branding | New → V2; existing → V4 or status screen | – |
| V2 | Onboarding wizard | Stepper (8 steps per 04 B1), progress saved; each step a form; document capture (camera/gallery/PDF) with preview & re-upload | Save & exit anytime; Submit → V3 | X per field; upload progress bars |
| V3 | Verification status | Status card (Pending/Under review/Rejected with field issues list/Approved), ETA text, "Fix & resubmit" | Rejected → jump to step with issue | – |
| V4 | Dashboard | Greeting + business switcher (multi-vendor users); "Action needed" carousel (requests expiring with countdown, balances overdue, unanswered chats); KPI grid (period chips); Today's schedule list; rating card | Tap KPI → filtered lists | E (new vendor): checklist "Add first service, set calendar, add bank" |
| V5 | Bookings inbox | Segmented tabs (New, Awaiting payment, Confirmed, In progress, Completed, Cancelled); search; card with customer first name, event type, date, guests, amount, SLA countdown | → V6 | E per tab |
| V6 | Booking detail | Header status + code; event & requirements; price breakdown & commission preview ("You'll receive ₹X"); conflicts banner ("2 other requests for this slot"); customer contact (masked until confirmed); payments (online/offline); assigned staff; history. Sticky actions by state: **Accept / Reject** · Assign · Start · Complete · Record offline payment · Cancel | Accept → confirm dialog with hold info; Reject → reason sheet | X: 409 on accept → "Slot no longer free" |
| V7 | Calendar | Resource selector chips; Month view with coloured day dots; Week/Day timeline with blocks; legend | Long-press range → Block sheet (reason, notes); tap booking → V6; tap block → edit/delete | Conflict error on blocking confirmed booking |
| V8 | Availability rules | Weekly template editor per resource (slots per weekday with price), buffers, capacity (plates/day), inventory per date (rooms) | Copy day to others; save | Validation overlaps |
| V9 | Services list | Cards with status chip, views/bookings counts | → V10; FAB new | E: "Create your first listing" |
| V10 | Service editor | Wizard steps (category → info → attributes (DynamicForm) → location → media → resources → packages → policies → preview) | Submit for review | Draft autosave |
| V11 | Package editor | Name, price model, price, min/max, items (menu picker for catering), included hours, attributes | – | – |
| V12 | Resources | List by type (Halls, Teams, Vehicles, Drivers, Room types) + editor (capacity, buffers, attributes, documents for vehicles) | – | Expiry warnings (insurance/permit) |
| V13 | Finance | Summary cards (Net payable, Eligible now, Pending, Paid this month), ledger list, "Request payout", statements (month picker → PDF/CSV), tax docs | Request → confirm sheet (bank last4) | E: no earnings yet |
| V14 | Payout history | List with status & UTR | – | – |
| V15 | Staff | List + invite (phone, role), role permissions view, disable | – | – |
| V16 | Reviews | Rating summary + list, reply | – | – |
| V17 | RFQs | Incoming requests, quote builder (line items, validity) | Send → chat card | – |
| V18 | Chat | Same as customer | – | – |
| V19 | Profile & settings | Business profile, bank accounts (OTP to change), notification prefs, language, logout | – | – |

## 19.3 Admin dashboard (web, responsive ≥ 360px, optimized ≥ 1280px)

Layout: left sidebar (collapsible, RBAC-filtered groups: Overview, Users, Vendors, Catalogue, Bookings, Finance, Marketing, Support, Settings, Admin) · top bar (global search by booking code/phone/email, city filter, notifications, profile) · content with breadcrumb + page header (title, primary action) · data tables (shadcn DataTable: sorting, filters in toolbar, column toggle, row actions menu, bulk bar). Detail pages: header summary card + tabs. Forms in side sheets for small edits, full pages for complex (category attribute builder). Confirmation dialogs for destructive actions with typed reason. Toasts for success.

| # | Screen | Key content & interactions | States |
|---|---|---|---|
| A1 | Login + TOTP | Email/password → 6-digit TOTP; lockout message | X lockout |
| A2 | Dashboard | KPI tiles (with Δ vs previous period), line chart bookings/day, bar GBV & commission per month, category pie, city table, queues (approvals, disputes, failed payouts/webhooks) with "View all" | L skeleton tiles |
| A3 | Customers list/detail | Table (name, phone, city, bookings, GBV, status, joined); detail tabs; actions suspend/reactivate/anonymize (reason dialog) | – |
| A4 | Vendor verification queue | Table sorted by waiting time with SLA colour; review page: left vendor data, right document viewer (zoom/rotate), checklist, per-field reject reason, actions Approve/Reject/Request info | Doc load error → retry; every doc view audited |
| A5 | Vendors list/detail | Tabs: Profile, Documents, Services, Resources, Bookings, Finance, Reviews, Staff, Audit; actions suspend/commission override | – |
| A6 | Categories | Tree (drag sort) + editor panel: basics, booking model (locked after services exist), commission/tax, attributes builder (table with add/edit dialog, preview of generated vendor form), capacity ranges, policy templates | Impact warning on deactivate |
| A7 | Services moderation | Queue with diff view for edits (before/after), media grid, approve/reject/feature (date range) | – |
| A8 | Bookings | Filter toolbar (code, date range, event date, category, vendor, customer, status, payment status, city); detail: status timeline, price snapshot, payments/refunds, allocations, chat transcript (audit), internal notes; actions cancel (policy vs override with amount), extend hold, mark dispute | – |
| A9 | Disputes | Kanban by status; detail with evidence, timeline, resolution form (refund amount, penalty, notes) | – |
| A10 | Payments & reconciliation | Transactions table, recon status filter, mismatch resolver | – |
| A11 | Refunds | Queue; approve/reject with reason; status tracking | – |
| A12 | Payouts | Batches list → batch detail (vendor rows, amounts, bank last4), approve (2nd approver), execute, failures | – |
| A13 | Commission & tax reports | Period filters, export CSV, GSTR-8/TCS & 194-O summaries | Export async → notification when ready |
| A14 | Coupons / Banners | Forms with scope pickers, schedule, preview (mobile frame) | – |
| A15 | Notification templates | Event × channel × language matrix, editor with variables, test send | – |
| A16 | Settings | Grouped forms (booking policies, payments, fees, platform info, app versions, feature flags) with change confirmation & audit | – |
| A17 | Admin users & roles | Users table; role editor (permission checklist grouped by module) | – |
| A18 | Audit logs | Filter by actor/entity/action/date; JSON diff viewer | – |
| A19 | Support tickets | Inbox with SLA, assignment, thread with internal notes | – |
