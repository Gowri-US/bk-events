# 21 – Plain-language guide: Listings and the admin dashboard

For non-technical readers. Technical detail lives in 04 (vendor app), 05 (admin), 06 (workflows), 07 (booking engine).

## What is a "Listing"?
A **listing** (in code: `service`) is one thing a vendor sells on BK Events — e.g. "Grand Hall, Kochi", "Wedding photography – full day", "Veg buffet per plate". A vendor can have many listings. Each listing belongs to one **category**, and the category decides how it is booked (its *booking model*, set by admins as data, never hard-coded):

| Booking model | Example | What the customer picks |
|---|---|---|
| SLOT | Venue / hall | A date and a session (e.g. Morning, Evening) |
| CAPACITY | Buffet, seats | A date and how many guests |
| TEAM / VEHICLE | Photographers, cars | A start and end time |
| ROOM_INVENTORY | Rooms | Check-in, check-out, number of rooms |
| QUOTE_ONLY | Custom décor | No price up front: customer sends a quote request |

A listing holds: title and description (English/Malayalam), category-specific details (seating, cuisine… defined by admins per category), photos, **packages** (priced options), add-ons, cancellation policy, and its **linked resources** — the real things that get reserved (the hall, a team, a vehicle, room stock). Availability comes from those resources' weekly schedule, date overrides and blocks.

## End-to-end flow
1. **Vendor signs up** (vendor app) → OTP → business details + documents → status *Pending*.
2. **Admin verifies the vendor** (Admin → Vendors): checks documents, approves categories. Rejected sign-ups are hidden from the admin lists; the vendor can fix and resubmit.
3. **Vendor creates a listing** (vendor app → My listings): draft → fills details, photos, packages, links resources and session times → *Submit for review*. The app shows a readiness checklist first.
4. **Admin reviews the listing** (Admin → Listings): approve → *Published* (visible to customers); or reject / hide / remove with a reason. Edits to a live listing stay live and are re-checked afterwards.
5. **Customer finds it** (customer app: home banners & rails, search, category pages) and opens the listing: photos, packages, reviews and a **calendar** that shows free, partly booked and fully booked (grey) dates.
6. **Customer books**: the server prices it (quote), then creates the booking. Request-type listings wait up to 48 h for the vendor to accept (the date is not locked yet); instant-book listings lock straight away.
7. **Vendor accepts** → the date/session is **locked in the database** for a 30-minute payment window. Two customers can never get the same slot: the database itself refuses the second one.
8. **Customer pays** (advance or full) → *Confirmed*. Vendor gets reminders 2 days before, 1 day before and on the day.
9. **Event happens** → vendor marks *Started* / *Completed* → the vendor's share (minus commission and taxes) becomes payable 48 h after the event → paid out in a payout batch.
10. Vendors can also **add their own bookings** (walk-in / phone customers). These go through the same engine and lock the slot the same way; payment is collected offline.

## The admin dashboard, page by page
| Page | Purpose |
|---|---|
| **Dashboard** | Health of the marketplace for a period: new customers/vendors, requests, confirmations, cancellations, booking value (GBV), commission and fee revenue, refunds, conversion; trend charts; top categories and cities; queues (vendors to verify, listings to review, open disputes) and alerts (failed refunds/payouts, webhook errors, overdue tickets). |
| **Vendors** | Sign-up queue and all businesses. Open one to see documents, approve/reject/block, edit details, upload the profile image, set a commission override. Blocked vendors have their own tab. Rejected and unfinished sign-ups are hidden. |
| **Listings** | Review queue (oldest first). Approve / reject / hide / remove with reason; feature a listing until a date. |
| **Categories** | The catalogue: category tree, booking model, allowed price types, commission/GST, required KYC documents, and the custom fields vendors fill in. |
| **Banners** | Promo images for the customer app's home carousel: add, edit, order, enable/disable, optional link and dates. |
| **Bookings** | Every booking with status, money and history. Admin can create a booking for a customer, accept/reject on the vendor's behalf, or cancel with a refund. |
| **Customers** | Customer accounts: suspend/reactivate, privacy erasure (personal data removed, money records kept). |
| **Payouts** | Generate the daily payout batch, approve, mark paid with UTR, or fail/cancel. Large payouts need a second approver. |
| **Reconciliation** | Daily check of Razorpay against our records; lists mismatches to resolve. |
| **Invoices** | All invoices issued (platform fee, service, credit notes, monthly commission invoices); download PDFs. |
| **Commissions** | Commission rules for platform / category / vendor / plan. New rule closes the old one (history is kept). |
| **Coupons** | Platform-funded discount codes: create, then finance activates. |
| **Reports** | Bookings CSV and the monthly per-vendor tax summary. |
| **Disputes / Support** | Customer and vendor tickets with SLA, and disputes with resolution (no action, partial or full refund, vendor penalty). |
| **Admin users / Roles** | Who can use the admin and what each role may do. |

**Overall working flow for admins each day:** check Dashboard alerts → clear the Vendors queue → clear the Listings queue → watch Bookings needing help and Support/Disputes → run Payouts and check Reconciliation → keep Banners/Coupons current for promotions.
