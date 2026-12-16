import 'dart:convert';
import 'dart:typed_data';

import 'package:bk_events_vendor_app/core/api/api_client.dart';
import 'package:bk_events_vendor_app/core/api/api_exception.dart';
import 'package:bk_events_vendor_app/core/auth/token_store.dart';
import 'package:bk_events_vendor_app/core/format.dart';
import 'package:bk_events_vendor_app/core/ids.dart';
import 'package:bk_events_vendor_app/features/calendar/calendar_repository.dart';
import 'package:bk_events_vendor_app/features/finance/finance_repository.dart';
import 'package:bk_events_vendor_app/features/listings/dynamic_form.dart';
import 'package:bk_events_vendor_app/features/listings/listing_repository.dart';
import 'package:dio/dio.dart';
import 'package:flutter_test/flutter_test.dart';

/// In-memory token store (no platform channels).
class MemTokens extends TokenStore {
  @override
  Future<void> saveTokens(String a, String r) async {
    access = a;
    refresh = r;
  }
  @override
  Future<void> saveVendor(String? id) async => vendorId = id;
  @override
  Future<void> clear() async {
    access = refresh = vendorId = null;
  }
}

/// Scripted HTTP adapter: each handler gets the request and returns (status, body).
class FakeAdapter implements HttpClientAdapter {
  FakeAdapter(this.handler);
  final (int, Object?) Function(RequestOptions o) handler;
  final calls = <RequestOptions>[];

  @override
  Future<ResponseBody> fetch(RequestOptions o, Stream<Uint8List>? body, Future<void>? cancel) async {
    calls.add(o);
    final (status, data) = handler(o);
    return ResponseBody.fromString(jsonEncode(data), status, headers: {
      Headers.contentTypeHeader: ['application/json'],
    });
  }

  @override
  void close({bool force = false}) {}
}

Money m(int minor) => Money(minor, rupees(minor));

void main() {
  group('format', () {
    test('rupees uses Indian grouping and drops zero paise', () {
      expect(rupees(12345600), '₹1,23,456');
      expect(rupees(19950), '₹199.50');
    });

    test('times render in IST regardless of device zone', () {
      expect(fmtTime(DateTime.utc(2026, 12, 20, 9, 30)), '3:00 PM');
      expect(ymd(toIst(DateTime.utc(2026, 12, 31, 19, 0))), '2027-01-01');
    });

    test('timeLeft countdown', () {
      final now = DateTime.utc(2026, 1, 1, 10);
      expect(timeLeft(now.add(const Duration(hours: 2, minutes: 5)), now: now), '2 h 5 m left');
      expect(timeLeft(now.subtract(const Duration(minutes: 1)), now: now), 'overdue');
      expect(timeLeft(now.add(const Duration(days: 1, hours: 3)), now: now), '1 d 3 h left');
    });

    test('idempotency keys are v4 UUIDs and unique', () {
      final a = newIdempotencyKey(), b = newIdempotencyKey();
      expect(RegExp(r'^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$').hasMatch(a), isTrue);
      expect(a, isNot(b));
    });
  });

  test('istDaysCovered spans midnight and excludes the end instant', () {
    // 18:00–02:00 IST the next day
    final days = istDaysCovered(DateTime.utc(2026, 12, 20, 12, 30), DateTime.utc(2026, 12, 20, 20, 30)).toList();
    expect(days, ['2026-12-20', '2026-12-21']);
    // whole IST day ends exactly at next midnight → one day
    expect(istDaysCovered(DateTime.utc(2026, 12, 19, 18, 30), DateTime.utc(2026, 12, 20, 18, 30)).toList(), ['2026-12-20']);
  });

  group('payout blocker mirrors server rules', () {
    Map<String, dynamic> base({int available = 100000, int inPayout = 0, Map<String, dynamic>? bank}) => {
          for (final k in ['earned', 'deductions', 'refunds', 'penalties', 'paid_out', 'balance', 'pending_release']) k: {'amount_minor': 0, 'formatted': '₹0'},
          'available_now': {'amount_minor': available, 'formatted': rupees(available)},
          'in_payout': {'amount_minor': inPayout, 'formatted': rupees(inPayout)},
          'min_payout': {'amount_minor': 50000, 'formatted': '₹500'},
          'bank': bank,
        };
    test('cases', () {
      expect(FinanceSummary.fromJson(base()).payoutBlocker, contains('Add a bank'));
      final ok = {'account_last4': '1234', 'status': 'VERIFIED', 'cooling_until': null};
      expect(FinanceSummary.fromJson(base(bank: ok)).payoutBlocker, isNull);
      expect(FinanceSummary.fromJson(base(bank: ok, available: 40000)).payoutBlocker, contains('Minimum'));
      expect(FinanceSummary.fromJson(base(bank: ok, inPayout: 1)).payoutBlocker, contains('already'));
      final cooling = {...ok, 'cooling_until': DateTime.now().add(const Duration(hours: 3)).toUtc().toIso8601String()};
      expect(FinanceSummary.fromJson(base(bank: cooling)).payoutBlocker, contains('New bank'));
    });
  });

  group('DynamicForm.validate (same rules as the server schema)', () {
    AttrDef a(String type, {bool required = false, Map<String, dynamic> v = const {}}) => AttrDef.fromJson({
          'key': 'k',
          'label': 'K',
          'data_type': type,
          'applies_to': 'SERVICE',
          'is_required': required,
          'validation': v,
          'options': [
            {'value': 'a', 'label': 'A'},
          ],
        });

    test('number bounds and integer', () {
      final attr = a('NUMBER', v: {'min': 10, 'max': 100, 'integer': true});
      expect(DynamicForm.validate([attr], {'k': 5}), {'k': 'At least 10'});
      expect(DynamicForm.validate([attr], {'k': 10.5}), {'k': 'Whole number'});
      expect(DynamicForm.validate([attr], {'k': 50}), isEmpty);
    });

    test('required only enforced on submit', () {
      final attr = a('TEXT', required: true);
      expect(DynamicForm.validate([attr], {}), isEmpty);
      expect(DynamicForm.validate([attr], {}, enforceRequired: true), {'k': 'Required'});
    });

    test('range, url, multiselect, time', () {
      expect(DynamicForm.validate([a('RANGE')], {'k': {'min': 5, 'max': 2}}), {'k': 'Min must not exceed max'});
      expect(DynamicForm.validate([a('URL')], {'k': 'http://x.in'}), {'k': 'Must start with https://'});
      expect(DynamicForm.validate([a('MULTISELECT', v: {'max_items': 1})], {'k': ['a', 'b']}), {'k': 'Choose at most 1'});
      expect(DynamicForm.validate([a('TIME')], {'k': '25:00'}), {'k': 'HH:MM'});
    });
  });

  test('SlotRule serialises the API shape', () {
    final r = SlotRule(weekday: 6, start: '18:00', end: '01:00', name: 'Night', priceMinor: 5000000, crossesMidnight: true);
    expect(r.toJson(), {'weekday': 6, 'start_time': '18:00', 'end_time': '01:00', 'slot_name': {'en': 'Night'}, 'price_minor': 5000000, 'crosses_midnight': true});
  });

  group('ApiClient', () {
    test('maps the error envelope', () async {
      final tokens = MemTokens()..access = 'a';
      final api = ApiClient(tokens, onSignedOut: () {}, baseUrl: 'http://x');
      api.dio.httpClientAdapter = FakeAdapter((_) => (409, {
            'error': {'code': 'SLOT_TAKEN', 'message': 'Slot taken', 'details': [{'field': 'slot', 'issue': 'held'}]}
          }));
      late ApiException e;
      try {
        await api.get<dynamic>('/vendor/x');
        fail('expected an error');
      } on ApiException catch (err) {
        e = err;
      }
      expect(e.code, 'SLOT_TAKEN');
      expect(e.isConflict, isTrue);
      expect(e.toString(), 'Slot taken (slot: held)');
    });

    test('sends bearer, vendor and idempotency headers; refreshes once on 401 and retries', () async {
      final tokens = MemTokens()
        ..access = 'old'
        ..refresh = 'r1'
        ..vendorId = 'v1';
      var signedOut = false;
      final api = ApiClient(tokens, onSignedOut: () => signedOut = true, baseUrl: 'http://x');
      final adapter = FakeAdapter((o) {
        if (o.path == '/auth/refresh') return (200, {'access_token': 'new', 'refresh_token': 'r2'});
        return o.headers['Authorization'] == 'Bearer new' ? (200, {'ok': true}) : (401, {'error': {'code': 'TOKEN_EXPIRED', 'message': 'expired'}});
      });
      api.dio.httpClientAdapter = adapter;
      final r = await api.post<Map<String, dynamic>>('/vendor/bookings/b1/accept', body: {}, idempotencyKey: 'k1');
      expect(r, {'ok': true});
      expect(tokens.refresh, 'r2');
      expect(signedOut, isFalse);
      final first = adapter.calls.first;
      expect(first.headers['X-Vendor-Id'], 'v1');
      expect(first.headers['Idempotency-Key'], 'k1');
      expect(adapter.calls.where((c) => c.path == '/auth/refresh').single.headers['Authorization'], isNull);
    });

    test('signs out when refresh fails', () async {
      final tokens = MemTokens()
        ..access = 'old'
        ..refresh = 'r1';
      var signedOut = false;
      final api = ApiClient(tokens, onSignedOut: () => signedOut = true, baseUrl: 'http://x');
      api.dio.httpClientAdapter = FakeAdapter((o) => (401, {'error': {'code': 'UNAUTHENTICATED', 'message': 'no'}}));
      await expectLater(api.get<dynamic>('/vendor/x'), throwsA(isA<ApiException>()));
      expect(signedOut, isTrue);
    });
  });
}
