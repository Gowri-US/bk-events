import 'package:bk_events_vendor_app/core/format.dart';
import 'package:bk_events_vendor_app/features/bookings/add_booking_screen.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  test('amounts are one total in Indian ₹ style, from paise', () {
    expect(Money.fromJson({'amount_minor': 3050000, 'formatted': 'ignored'})!.formatted, '₹30,500');
    expect(Money.fromJson({'amount_minor': 1234567800})!.formatted, '₹1,23,45,678');
    expect(Money.fromJson({'amount_minor': '4300000'})!.formatted, '₹43,000');
  });

  test('offline booking form needs listing, date, session and a 10-digit mobile', () {
    final f = OfflineBookingForm();
    expect(f.problem, 'Choose a listing');
    f
      ..serviceId = 's1'
      ..model = 'SLOT';
    expect(f.problem, 'Choose a date');
    f.date = '2026-11-29';
    expect(f.problem, 'Choose a session');
    f.slot = 'morning';
    expect(f.problem, isNull);
    expect(f.quoteBody(), {'service_id': 's1', 'date': '2026-11-29', 'slot': 'morning'});

    f.name = 'Anu';
    f.phone = '98765';
    expect(f.customerProblem, 'Mobile number must be exactly 10 digits');
    f.phone = '9876543210';
    expect(f.customerProblem, isNull);
    expect(f.bookingBody()['customer_phone'], '9876543210');
  });

  test('team/vehicle times are sent as UTC from IST', () {
    final f = OfflineBookingForm()
      ..serviceId = 's2'
      ..model = 'TEAM'
      ..date = '2026-11-29'
      ..start = const TimeOfDay(hour: 10, minute: 0)
      ..end = const TimeOfDay(hour: 9, minute: 0);
    expect(f.problem, 'End time must be after start time');
    f.end = const TimeOfDay(hour: 18, minute: 30);
    expect(f.quoteBody()['start_at'], '2026-11-29T04:30:00.000Z');
    expect(f.quoteBody()['end_at'], '2026-11-29T13:00:00.000Z');
  });
}
