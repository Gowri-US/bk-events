-- Raw-SQL-only parts of docs/09-database.md. Appended after the Prisma-generated DDL.

-- ── Double-booking guard for EXCLUSIVE resources (docs/07 §11.3) ──
ALTER TABLE resource_allocations
  ADD CONSTRAINT resource_allocations_no_overlap EXCLUDE USING gist (
    resource_id WITH =,
    blocked_range WITH &&
  ) WHERE (status IN ('HELD', 'CONFIRMED', 'BLOCKED'));
ALTER TABLE resource_allocations
  ADD CONSTRAINT resource_allocations_range_valid CHECK (NOT isempty(blocked_range) AND blocked_range @> service_range);
CREATE INDEX resource_allocations_held_expiry_idx ON resource_allocations (expires_at) WHERE status = 'HELD';

-- ── QUANTITY resources: counters can never exceed total ──
ALTER TABLE resource_inventory
  ADD CONSTRAINT resource_inventory_qty_valid CHECK (
    held_qty >= 0 AND confirmed_qty >= 0 AND blocked_qty >= 0
    AND held_qty + confirmed_qty + blocked_qty <= total_qty);

-- ── Holds sweeper ──
CREATE INDEX booking_holds_active_expiry_idx ON booking_holds (expires_at) WHERE status = 'ACTIVE';
CREATE INDEX bookings_pending_due_idx ON bookings (vendor_response_due_at) WHERE status = 'PENDING_VENDOR_APPROVAL';

-- ── Partial uniques honouring soft delete ──
CREATE UNIQUE INDEX users_phone_active_uq ON users (phone) WHERE deleted_at IS NULL AND phone IS NOT NULL;
CREATE UNIQUE INDEX users_email_active_uq ON users (email) WHERE deleted_at IS NULL AND email IS NOT NULL;
CREATE UNIQUE INDEX vendor_bank_primary_uq ON vendor_bank_accounts (vendor_id) WHERE is_primary AND deleted_at IS NULL;
CREATE UNIQUE INDEX disputes_open_per_booking_uq ON disputes (booking_id) WHERE status IN ('OPEN', 'UNDER_REVIEW');
CREATE UNIQUE INDEX localities_city_name_uq ON localities (city_id, (name->>'en'));

-- ── Business checks ──
ALTER TABLE bookings ADD CONSTRAINT bookings_time_valid CHECK (ends_at > starts_at);
ALTER TABLE bookings ADD CONSTRAINT bookings_money_valid CHECK (total_minor >= 0 AND paid_minor >= 0 AND refunded_minor >= 0 AND refunded_minor <= paid_minor);
ALTER TABLE services ADD CONSTRAINT services_advance_pct_valid CHECK (advance_pct BETWEEN 0 AND 100);
ALTER TABLE service_packages ADD CONSTRAINT service_packages_price_valid CHECK (price_minor >= 0);
ALTER TABLE capacity_ranges ADD CONSTRAINT capacity_ranges_valid CHECK (max_guests IS NULL OR max_guests > min_guests);
ALTER TABLE vendor_service_areas ADD CONSTRAINT vendor_service_areas_valid CHECK (city_id IS NOT NULL OR radius_km IS NOT NULL);
ALTER TABLE availability_rules ADD CONSTRAINT availability_rules_weekday_valid CHECK (weekday BETWEEN 0 AND 6);
ALTER TABLE reviews ADD CONSTRAINT reviews_rating_valid CHECK (rating BETWEEN 1 AND 5);
ALTER TABLE coupons ADD CONSTRAINT coupons_usage_valid CHECK (usage_limit IS NULL OR used_count <= usage_limit);
ALTER TABLE ledger_entries ADD CONSTRAINT ledger_entries_direction_valid CHECK (direction IN ('D', 'C'));
ALTER TABLE ledger_entries ADD CONSTRAINT ledger_entries_amount_positive CHECK (amount_minor > 0);

-- ── Ledger: every txn balanced (checked at commit) ──
CREATE OR REPLACE FUNCTION ledger_txn_balanced() RETURNS trigger AS $$
DECLARE diff bigint;
BEGIN
  SELECT COALESCE(SUM(CASE WHEN direction = 'D' THEN amount_minor ELSE -amount_minor END), 0)
    INTO diff FROM ledger_entries WHERE txn_id = NEW.txn_id;
  IF diff <> 0 THEN
    RAISE EXCEPTION 'Ledger txn % unbalanced by %', NEW.txn_id, diff USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END $$ LANGUAGE plpgsql;
CREATE CONSTRAINT TRIGGER ledger_entries_balanced
  AFTER INSERT ON ledger_entries DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION ledger_txn_balanced();

-- ── Search & geo ──
CREATE INDEX services_location_gist ON services USING gist (location);
CREATE INDEX services_attributes_gin ON services USING gin (attributes jsonb_path_ops);
CREATE INDEX services_search_vector_gin ON services USING gin (search_vector);
CREATE INDEX vendors_location_gist ON vendors USING gist (location);
CREATE INDEX vendors_business_name_trgm ON vendors USING gin (business_name gin_trgm_ops);

-- ── Misc ──
CREATE SEQUENCE booking_code_seq;
CREATE INDEX outbox_unpublished_idx ON outbox_events (id) WHERE published_at IS NULL;

-- Booking reminder dedupe lookup (BookingRemindersService). Migration 20261127000000.
CREATE INDEX IF NOT EXISTS outbox_events_booking_reminder_idx ON outbox_events (aggregate_id) WHERE event_type = 'booking.reminder';
