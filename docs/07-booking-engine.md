# 07 – Booking Engine Architecture

> §19 item 11 + prompt §6 and §18 decisions 1–9. **Most critical component.** Tables referenced are defined in 09-database.md.

## 11.1 Goals
1. One engine, one `bookings` table, one state machine for every category.
2. Category-specific **availability strategies** plugged in by `categories.booking_model`.
3. Zero double bookings guaranteed by **database constraints**, not application checks alone.
4. Holds with expiry, idempotent payments, full history.

## 11.2 Core abstractions

| Concept | Meaning | Table |
|---|---|---|
| Service | Sellable listing (e.g. "Grand Hall – Wedding package") | `services` |
| Package | Priced variant of a service | `service_packages` |
| Resource | Physical/human unit that gets consumed: hall, kitchen, team, vehicle, driver, room type | `resources` |
| Capacity mode | `EXCLUSIVE` (one booking per time range) or `QUANTITY` (N units per day/night) | `resources.capacity_mode` |
| Allocation | Consumption of an EXCLUSIVE resource over a `tstzrange` | `resource_allocations` |
| Inventory | Per-day (or per-night) counters for QUANTITY resources | `resource_inventory` |
| Hold | Temporary allocation/inventory reservation with `expires_at` | `booking_holds` (+ HELD rows in the two tables above) |
| Quote | Server-computed price + availability snapshot, 10 min TTL | `price_quotes` |

### Booking models → strategy
| booking_model | Categories (default) | Resource(s) consumed | Mode | Conflict key |
|---|---|---|---|---|
| SLOT | Auditorium, convention centre, banquet | Hall | EXCLUSIVE | hall × [start−buffer, end+buffer) |
| CAPACITY | Catering | Kitchen unit (plates/day) + optional "events/day" | QUANTITY | service_date × plates; events count |
| TEAM | Photo, video, decor, sound/light, DJ, anchor, planners | One team from vendor's team pool | EXCLUSIVE per team | team × [start−travel, end+travel) |
| VEHICLE | Car, bus, tempo traveller, airport pickup | Vehicle + driver | EXCLUSIVE (both) | vehicle × range AND driver × range |
| ROOM_INVENTORY | Hotel, resort | Room type (count) | QUANTITY per night | room_type × each night in [check-in, check-out) |
| QUOTE_ONLY | Wedding planning, bespoke decor | Optional TEAM after quote | per resulting model | as resolved |

Strategy interface (NestJS):
```ts
interface AvailabilityStrategy {
  model: BookingModel;
  // read path: fast, used for search & calendars (may use cache)
  check(q: AvailabilityQuery): Promise<AvailabilityResult>;
  // write path: MUST run inside the caller's DB transaction (Prisma $transaction)
  reserve(tx: Tx, req: ReserveRequest, kind: 'HELD'|'CONFIRMED', expiresAt?: Date): Promise<ReservationRef[]>;
  confirm(tx: Tx, refs: ReservationRef[]): Promise<void>;   // HELD → CONFIRMED
  release(tx: Tx, refs: ReservationRef[], reason: ReleaseReason): Promise<void>;
  price(q: AvailabilityQuery, pkg: Package): Promise<PriceBreakdown>;
}
```
`BookingEngineService` resolves the strategy from the service's category, orchestrates: quote → create → hold → accept → pay → confirm → release, and owns the state machine (`BookingStateMachine.transition(booking, event, actor)` writes `booking_status_history`).

## 11.3 Double-booking prevention (decision #5)

### EXCLUSIVE resources — PostgreSQL exclusion constraint
```sql
CREATE EXTENSION IF NOT EXISTS btree_gist;
ALTER TABLE resource_allocations
  ADD CONSTRAINT no_overlap EXCLUDE USING gist (
    resource_id WITH =,
    blocked_range WITH &&
  ) WHERE (status IN ('HELD','CONFIRMED','BLOCKED'));
```
- `blocked_range = tstzrange(start - buffer_before, end + buffer_after, '[)')`; `service_range` kept separately for display.
- Vendor blocks/maintenance are rows with `status='BLOCKED'` → same constraint protects them.
- Insert conflict raises SQLSTATE `23P01` → engine maps to `409 SLOT_UNAVAILABLE`.
- Works under any concurrency and any number of API instances. No distributed lock needed.

### QUANTITY resources — conditional atomic update
```sql
-- rows pre-created lazily: INSERT ... ON CONFLICT DO NOTHING
UPDATE resource_inventory
   SET held_qty = held_qty + $qty, version = version + 1
 WHERE resource_id = $r AND inv_date = $d
   AND total_qty - held_qty - confirmed_qty - blocked_qty >= $qty
RETURNING id;
-- 0 rows ⇒ insufficient ⇒ 409 CAPACITY_UNAVAILABLE
```
Plus `CHECK (held_qty + confirmed_qty + blocked_qty <= total_qty)` as a safety net. For ROOM_INVENTORY loop nights in ascending date order (consistent lock order prevents deadlocks); any night failing aborts the whole TX.

### Alternatives considered
| Option | Verdict |
|---|---|
| Frontend check only | Rejected – unsafe |
| App check then insert (READ COMMITTED) | Rejected – race window |
| SERIALIZABLE isolation everywhere | Works but high retry rate, harder reasoning; not needed with constraints |
| Redis distributed lock (Redlock) | Adds failure modes; DB still must be authoritative. Used only as optional "fast-fail" for hot slots |
| `SELECT … FOR UPDATE` on a per-resource-day row | Good for QUANTITY (equivalent to above); for ranges it can't lock rows that don't exist yet |
| **Exclusion constraint + conditional updates** | **Chosen**: correctness enforced by DB, simple, testable |

## 11.4 Holds (decision #6)

### Policy
| Situation | Hold type | Duration | Blocks others? |
|---|---|---|---|
| Customer submits **request** | `SOFT` (no allocation row; `booking_holds.kind=SOFT`) | Until vendor responds (≤ 48 h) | No. Others can also request; vendor sees "2 other requests for this slot" |
| Vendor **accepts** | `HARD` (HELD allocation / held_qty) | 30 min payment window (configurable) | Yes |
| **Instant book** (P2) | HARD | 15 min | Yes |
| Accepted **quote** | HARD | 24 h **[D]** | Yes |
| Admin extension | HARD | +24 h max, audited | Yes |

*Why soft for requests:* Kerala venues receive many enquiries per auspicious date; letting a request lock a hall for 48 h invites abuse (fake requests) and loses vendor revenue. Vendor chooses among competing requests. When one becomes CONFIRMED, overlapping PENDING requests are auto-rejected (`reason=SLOT_TAKEN`) and those customers get alternatives.

Anti-abuse: max 5 open requests per customer per date; max 3 accepted-unpaid in 24 h.

### Expiry
- On creating a HARD hold: enqueue BullMQ delayed job `hold.expire(holdId)` at `expires_at`.
- Sweeper cron every 60 s: `SELECT id FROM booking_holds WHERE status='ACTIVE' AND expires_at < now() FOR UPDATE SKIP LOCKED LIMIT 200` → release. Survives Redis loss.
- Release TX: allocations `HELD→RELEASED` (excluded from constraint), inventory `held_qty -= qty`, hold `EXPIRED`, booking `EXPIRED` (if still AWAITING_PAYMENT), history row, notify.
- **Late payment edge case:** payment captured after expiry → webhook handler tries `reserve(..., CONFIRMED)`; success ⇒ confirm normally; conflict ⇒ booking `CANCELLED` with reason `LATE_PAYMENT_CONFLICT`, auto full refund, apology coupon. Razorpay order also created with `expire_by` close to hold expiry to reduce this.

## 11.5 Transaction blueprint (create / accept / confirm)

```ts
// Accept (vendor)
await prisma.$transaction(async tx => {
  const b = await tx.$queryRaw`SELECT * FROM bookings WHERE id=${id} FOR UPDATE`;
  assert(b.status === 'PENDING_VENDOR_APPROVAL' && b.vendor_id === actor.vendorId);
  const refs = await strategy.reserve(tx, toReserveReq(b), 'HELD', addMinutes(now, cfg.paymentWindow));
  await tx.bookingHold.create({ kind:'HARD', refs, expiresAt });
  await stateMachine.transition(tx, b, 'VENDOR_ACCEPT', actor);   // → AWAITING_PAYMENT
  await outbox.add(tx, 'booking.accepted', {...});                // transactional outbox
});
```
- **Transactional outbox** (`outbox_events` table) for notifications/jobs so side effects happen only if TX commits; a worker publishes to BullMQ.
- Row lock on the booking (`FOR UPDATE`) serializes concurrent actions on the same booking (vendor accept vs customer cancel).
- Lock order rule: booking → holds → allocations/inventory (ordered by resource_id, date) → payments → ledger.

## 11.6 Category specifics (decision #2)

### SLOT (auditorium)
- Slots from `availability_rules` (weekday templates: name, start, end, price) and `availability_overrides` (date-specific). Custom time allowed if service enables it (min 4 h).
- Full-day slot is just a longer range → overlaps morning/evening automatically.
- Buffer: `resources.buffer_before_min / buffer_after_min` (e.g. 120/90 for decoration & cleaning).
- Multiple halls under one vendor = multiple resources; combined halls (Hall A+B) = service linked to both resources; reserve both in one TX.
- Calendar read: `SELECT` allocations overlapping month + rules → computed slot states; cached in Redis `avail:{resource}:{yyyy-mm}` 60 s, invalidated on write.

### CAPACITY (catering)
- Resource "kitchen" with `total_qty` = plates/day (date override allowed); optional second resource "events/day" (QUANTITY, e.g. 3).
- Reserve = plates (guests × package multiplier) on `service_date` + 1 event unit.
- Service area: event location must be within `service_area_km` of vendor base (PostGIS `ST_DWithin`) or listed city.
- Min lead time (e.g. 3 days), min/max guests per package.

### TEAM (photo, decor, sound…)
- Each team/crew is an EXCLUSIVE resource in a `resource_group` (vendor's pool).
- Reserve: iterate free candidate teams ordered by (preferred, least-loaded) and attempt insert; on `23P01` try next (SAVEPOINT per attempt). No team ⇒ unavailable.
- Travel buffer: `travel_min = clamp(distance_km / 40 kmph × 60, 30, 240)` before & after (Google Distance Matrix P2; haversine×1.3 MVP), computed from previous/next allocation locations.
- Staff leave (vendor staff) creates BLOCKED allocations on affected teams (P2 granular staff scheduling).

### VEHICLE
- Reserve vehicle (EXCLUSIVE) and driver (EXCLUSIVE) both; range includes pickup lead + return estimate (`est_hours` + return buffer).
- Customer may request vehicle *type* → engine picks any free vehicle of that type (like TEAM pool).
- Pricing: max(min_km, est_km) × ₹/km + driver bata/day + night charge; tolls/parking extra (post-trip adjustment invoice P2).

### ROOM_INVENTORY (P2)
- Resource per room type, `total_qty` = room count; inventory row per night.
- Reserve rooms × nights; seasonal rate per night from `pricing_rules`.
- Group blocks for weddings (e.g. 20 rooms, 2 nights) single booking with qty 20.

## 11.7 Pricing & quote
1. `price(q)`: base (package price model × qty/hours/nights/km) + add-ons + pricing rules (weekend/muhurtham surcharge %, seasonal) − vendor discount.
2. Platform: coupon (validated), convenience fee, GST per SAC on each component (vendor GST if registered), totals.
3. Persist `price_quotes` (JSON breakdown, hash, expires 10 min). Booking creation must reference a valid quote → price shown = price charged.
4. Booking stores immutable `price_snapshot`, `policy_snapshot`, `commission_snapshot`.

## 11.8 Multi-vendor events & checkout (decision #4)
- `events` 1–N `bookings`; each booking single vendor. Different vendors' services never share a booking → independent lifecycles, refunds, payouts.
- Cart checkout (P2): `checkout_groups` holds N bookings; one Razorpay order for the total of *accepted/instant* bookings; on capture, allocate amounts to each booking's payment rows (split recorded in `payment_allocations`). If one booking's hold fails at confirm, that portion is auto-refunded; others confirm (no all-or-nothing — **[D]** confirm with business).

## 11.9 Vendor acceptance & payments (decisions #7, #8)
- Request mode default; vendor SLA 48 h (reminders at 12 h, 36 h).
- Payment schedule rows created on acceptance: `ADVANCE` (due now), `BALANCE` (due event − N days). Full payment option merges them.
- `payment_status` derived: sum(captured) vs total → UNPAID / PARTIALLY_PAID / PAID.
- Offline balance: vendor records amount + proof; booking shows PAID (offline). Commission on offline portion is debited from vendor's next payout (ledger `commission_receivable_offline`); if vendor's payable balance insufficient → invoice to vendor.

## 11.10 Cancellation & refunds (decision #9)
- Policy snapshot: tiers `[{min_days_before: 30, refund_pct: 75}, {7, 25}, {0, 0}]` applied to *amount paid* (excluding non-refundable convenience fee).
- Engine computes refund preview (`GET /bookings/{id}/cancellation-preview`) and executes in one TX: status, release reservations, create `refunds` rows (split across payments newest-first), ledger reversals; Razorpay refund API called by worker after commit (outbox) with idempotency on `refunds.id`.
- Vendor cancellation: 100% refund + penalty (e.g. 10% of booking value, capped ₹10,000 **[D]**) debited to vendor ledger.

## 11.11 History & audit
- `booking_status_history(booking_id, from, to, event, actor_type, actor_id, reason, metadata, created_at)` — append-only.
- `booking_events` (optional) not needed; outbox + history suffice.

## 11.12 Failure matrix
| Failure | Handling |
|---|---|
| Two customers pay for same accepted slot | Impossible: only one HARD hold can exist (constraint) |
| Vendor accepts two overlapping requests concurrently | Second accept gets 409; UI suggests reject |
| Webhook delivered twice / out of order | `payment_events` unique (`gateway_event_id`); state transitions are guarded (`WHERE status=...`) |
| Client verify + webhook race | Both call same idempotent `markCaptured(paymentId)` under `FOR UPDATE` on payment row |
| Redis down | Holds still expire via sweeper; caches bypassed; queues pause → outbox retains events |
| Worker crash mid-refund | Refund row `PENDING` retried with same Razorpay idempotency header |
| Clock skew | All expiry comparisons use DB `now()` |
| DST/timezone | Store UTC; event tz on `events.timezone` (Asia/Kolkata default) |
