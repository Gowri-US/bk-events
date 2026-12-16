-- Vendor's own offline / walk-in bookings (POST /vendor/bookings).
ALTER TYPE "BookingSource" ADD VALUE IF NOT EXISTS 'VENDOR';

-- Booking reminder dedupe lookup (BookingRemindersService: one booking.reminder per booking x days_before).
CREATE INDEX IF NOT EXISTS outbox_events_booking_reminder_idx ON outbox_events (aggregate_id) WHERE event_type = 'booking.reminder';
