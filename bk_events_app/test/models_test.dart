import 'package:bk_events_app/core/format.dart';
import 'package:bk_events_app/core/ids.dart';
import 'package:bk_events_app/features/booking/booking_repository.dart';
import 'package:bk_events_app/features/bookings/bookings_repository.dart';
import 'package:bk_events_app/features/discovery/discovery_repository.dart';
import 'package:bk_events_app/features/notifications/notifications.dart';
import 'package:bk_events_app/features/payments/payment_service.dart';
import 'package:flutter_test/flutter_test.dart';

Map<String, dynamic> m(int minor) => {'amount_minor': minor, 'formatted': rupees(minor)};

Map<String, dynamic> booking({String status = 'CONFIRMED', int due = 0, List<Map<String, dynamic>>? schedule, DateTime? endsAt}) => {
      'id': 'b1',
      'code': 'BK-1',
      'status': status,
      'starts_at': '2026-12-01T12:30:00Z',
      'ends_at': (endsAt ?? DateTime.utc(2026, 12, 1, 18)).toIso8601String(),
      'service': {'id': 's1', 'title': 'Hall'},
      'vendor': {'id': 'v1', 'name': 'Vendor'},
      'lines': [
        {'type': 'BASE', 'name': 'Hall', 'qty': 1, 'amount': m(100000)},
      ],
      'totals': {'total': m(118000), 'paid': m(118000 - due), 'due': m(due)},
      'schedule': schedule ?? [],
      'payments': [],
      'history': [
        {'to': status, 'at': '2026-11-01T00:00:00Z'},
      ],
    };

void main() {
  group('money & time formatting', () {
    test('rupees formats Indian grouping and paise', () {
      expect(rupees(12345600), '₹1,23,456');
      expect(rupees(150), '₹1.50');
    });
    test('timeLeft', () {
      final now = DateTime.utc(2026, 1, 1);
      expect(timeLeft(now.subtract(const Duration(minutes: 1)), now: now), 'overdue');
      expect(timeLeft(now.add(const Duration(hours: 26)), now: now), '1 d 2 h left');
    });
  });

  test('idempotency keys are unique', () {
    final keys = {for (var i = 0; i < 200; i++) newIdempotencyKey()};
    expect(keys.length, 200);
  });

  group('SearchFilters', () {
    test('converts rupees to paise and only sends available_only with a date', () {
      final q = const SearchFilters(priceMinRupees: 500, priceMaxRupees: 2000, availableOnly: true, verified: true).toQuery('c1');
      expect(q['price_min'], 50000);
      expect(q['price_max'], 200000);
      expect(q['available_only'], isNull);
      expect(q['verified'], 'true');
      expect(q['city_id'], 'c1');
      expect(const SearchFilters(date: '2026-12-01', availableOnly: true).toQuery(null)['available_only'], 'true');
    });
    test('equality ignores nothing that changes the query', () {
      expect(const SearchFilters(q: 'hall'), const SearchFilters(q: 'hall'));
      expect(const SearchFilters(q: 'hall') == const SearchFilters(q: 'hall', sort: 'rating'), isFalse);
    });
  });

  group('BookingRequest per booking model', () {
    test('slot model sends date + slot', () {
      final r = BookingRequest(serviceId: 's', model: 'SLOT')
        ..date = '2026-12-01'
        ..slot = '10:00-14:00'
        ..addons['a1'] = 2
        ..addons['a2'] = 0;
      final j = r.toJson();
      expect(j['date'], '2026-12-01');
      expect(j['slot'], '10:00-14:00');
      expect(j['addons'], [
        {'id': 'a1', 'qty': 2},
      ]);
      expect(j.containsKey('start_at'), isFalse);
    });
    test('room model sends check-in/out + qty', () {
      final j = (BookingRequest(serviceId: 's', model: 'ROOM_INVENTORY')
            ..date = '2026-12-01'
            ..checkOut = '2026-12-03')
          .toJson();
      expect(j['check_in'], '2026-12-01');
      expect(j['check_out'], '2026-12-03');
      expect(j['qty'], 1);
    });
    test('team model sends UTC instants', () {
      final j = (BookingRequest(serviceId: 's', model: 'TEAM')
            ..startAt = DateTime.utc(2026, 12, 1, 4, 30)
            ..endAt = DateTime.utc(2026, 12, 1, 8, 30))
          .toJson();
      expect(j['start_at'], '2026-12-01T04:30:00.000Z');
      expect(j.containsKey('date'), isFalse);
    });
  });

  group('BookingDetail actions', () {
    test('awaiting payment with advance schedule pays ADVANCE first', () {
      final b = BookingDetail.fromJson(booking(status: 'AWAITING_PAYMENT', due: 118000, schedule: [
        {'kind': 'ADVANCE', 'amount_minor': 30000},
        {'kind': 'BALANCE', 'amount_minor': 88000},
      ]));
      expect(b.awaitingPayment, isTrue);
      expect(b.firstPaymentKind, 'ADVANCE');
      expect(b.canCancel, isTrue);
      expect(b.canPayBalance, isFalse);
    });
    test('confirmed with dues can pay balance; fully paid cannot', () {
      expect(BookingDetail.fromJson(booking(due: 5000)).canPayBalance, isTrue);
      expect(BookingDetail.fromJson(booking()).canPayBalance, isFalse);
    });
    test('review window is 60 days and dispute window 48 h after completion', () {
      final recent = BookingDetail.fromJson(booking(status: 'COMPLETED', endsAt: DateTime.now().subtract(const Duration(hours: 5))));
      expect(recent.canReview, isTrue);
      expect(recent.canDispute, isTrue);
      final old = BookingDetail.fromJson(booking(status: 'COMPLETED', endsAt: DateTime.now().subtract(const Duration(days: 90))));
      expect(old.canReview, isFalse);
      expect(old.canDispute, isFalse);
      expect(old.canCancel, isFalse);
    });
  });

  test('payment status only counts CAPTURED as paid', () {
    PaymentStatus st(String s) => PaymentStatus.fromJson({
          'payment_id': 'p',
          'status': s,
          'kind': 'ADVANCE',
          'amount': m(30000),
          'booking': {'id': 'b', 'code': 'BK', 'status': 'AWAITING_PAYMENT'},
        });
    expect(st('CAPTURED').captured, isTrue);
    expect(st('AUTHORIZED').captured, isFalse);
    expect(st('FAILED').captured, isFalse);
  });

  test('notification deep links', () {
    InboxItem n(Map<String, dynamic> data) => InboxItem.fromJson({'id': 'n', 'event': 'x', 'title': 't', 'body': 'b', 'data': data, 'read': false, 'at': '2026-11-01T00:00:00Z'});
    expect(n({'type': 'booking', 'id': 'b1', 'event': 'x'}).route, '/booking/b1');
    expect(n({'type': 'conversation', 'id': 'c1'}).route, '/chats/c1');
    expect(n({'type': 'rfq', 'id': 'r1'}).route, '/rfqs/r1');
    expect(n({}).route, isNull);
  });
}
