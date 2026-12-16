import 'package:bk_events_app/features/booking/booking_repository.dart';
import 'package:flutter_test/flutter_test.dart';

Map<String, dynamic> slot(String key, String status) =>
    {'key': key, 'name': key, 'start_at': '2026-11-29T04:30:00Z', 'end_at': '2026-11-29T09:30:00Z', 'status': status};

void main() {
  test('morning booked, evening free → partly booked and still selectable', () {
    final d = CalendarDay.fromJson({'date': '2026-11-29', 'status': 'available', 'slots': [slot('morning', 'booked'), slot('evening', 'available')]});
    expect(d.partlyBooked, isTrue);
    expect(d.fullyBooked, isFalse);
    expect(d.selectable, isTrue);
  });

  test('both sessions booked → fully booked, not selectable; next free date is offered', () {
    final full = CalendarDay.fromJson({'date': '2026-11-29', 'status': 'booked', 'slots': [slot('morning', 'booked'), slot('evening', 'booked')]});
    expect(full.fullyBooked, isTrue);
    expect(full.selectable, isFalse);
    final days = [
      full,
      CalendarDay.fromJson({'date': '2026-11-30', 'status': 'booked', 'slots': const []}),
      CalendarDay.fromJson({'date': '2026-12-01', 'status': 'available', 'slots': const []}),
    ];
    expect(nextAvailableAfter(days, '2026-11-29'), '2026-12-01');
    expect(nextAvailableAfter(days, '2026-12-01'), isNull);
  });
}
