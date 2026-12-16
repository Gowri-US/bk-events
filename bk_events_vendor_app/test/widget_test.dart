import 'package:bk_events_vendor_app/core/providers.dart';
import 'package:bk_events_vendor_app/features/auth/login_screen.dart';
import 'package:bk_events_vendor_app/features/bookings/booking_detail_screen.dart';
import 'package:bk_events_vendor_app/features/bookings/booking_repository.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';

import 'unit_test.dart' show MemTokens;

Map<String, dynamic> money(int minor) => {'amount_minor': minor, 'formatted': '₹${minor ~/ 100}', 'currency': 'INR'};

BookingDetail detail(String status, {String? phone, int paid = 0}) => BookingDetail.fromJson({
      'id': 'b1',
      'code': 'BKE-2026-000001',
      'status': status,
      'payment_status': paid == 0 ? 'UNPAID' : 'PARTIALLY_PAID',
      'starts_at': '2026-12-20T09:30:00Z',
      'ends_at': '2026-12-20T17:30:00Z',
      'guests': 250,
      'customer_notes': null,
      'service_address': null,
      'service': {'title': 'Lotus Hall', 'booking_model': 'SLOT'},
      'package': null,
      'event': null,
      'customer': {'id': 'c1', 'name': phone == null ? 'Anu' : 'Anu Thomas', 'phone': phone},
      'lines': [
        {'type': 'BASE', 'name': 'Evening slot', 'qty': 1, 'amount': money(12000000), 'tax': money(0)},
      ],
      'totals': {
        for (final k in ['subtotal', 'total']) k: money(12000000),
        'tax': money(0),
        'fee': money(0),
        'discount': money(0),
        'paid': money(paid),
        'refunded': money(0),
        'due': money(12000000 - paid),
      },
      'hold': null,
      'respond_by': DateTime.now().add(const Duration(hours: 5)).toUtc().toIso8601String(),
      'payments': <dynamic>[],
      'history': [
        {'from': null, 'to': status, 'event': 'CREATE', 'actor': 'CUSTOMER', 'reason': null, 'at': '2026-11-12T10:00:00Z'},
      ],
    });

Widget host(BookingDetail d) => ProviderScope(
      overrides: [
        tokenStoreProvider.overrideWithValue(MemTokens()),
        bookingDetailProvider('b1').overrideWith((ref) async => d),
      ],
      child: const MaterialApp(home: BookingDetailScreen(id: 'b1')),
    );

void main() {
  testWidgets('new request offers Accept / Reject and hides customer contact', (t) async {
    await t.pumpWidget(host(detail('PENDING_VENDOR_APPROVAL')));
    await t.pumpAndSettle();
    expect(find.text('Accept'), findsOneWidget);
    expect(find.text('Reject'), findsOneWidget);
    expect(find.text('Complete'), findsNothing);
    expect(find.textContaining('Contact details appear once'), findsOneWidget);
    expect(find.textContaining('Respond within'), findsOneWidget);
  });

  testWidgets('confirmed booking offers Start / Complete, offline payment and shows contact', (t) async {
    await t.pumpWidget(host(detail('CONFIRMED', phone: '+919847012345', paid: 3000000)));
    await t.pumpAndSettle();
    expect(find.text('Start'), findsOneWidget);
    expect(find.text('Complete'), findsOneWidget);
    expect(find.text('Accept'), findsNothing);
    expect(find.text('+919847012345'), findsOneWidget);
    await t.tap(find.byTooltip('More actions'));
    await t.pumpAndSettle();
    expect(find.text('Record offline payment'), findsOneWidget);
    expect(find.text('Cancel booking'), findsOneWidget);
  });

  testWidgets('cancelled booking has no actions', (t) async {
    await t.pumpWidget(host(detail('CANCELLED')));
    await t.pumpAndSettle();
    expect(find.text('Accept'), findsNothing);
    expect(find.byTooltip('More actions'), findsNothing);
  });

  testWidgets('login enables Send OTP only for a valid Indian mobile number', (t) async {
    await t.pumpWidget(ProviderScope(overrides: [tokenStoreProvider.overrideWithValue(MemTokens())], child: const MaterialApp(home: LoginScreen())));
    final button = find.widgetWithText(FilledButton, 'Send OTP');
    expect(t.widget<FilledButton>(button).onPressed, isNull);
    await t.enterText(find.byType(TextField), '12345');
    await t.pump();
    expect(t.widget<FilledButton>(button).onPressed, isNull);
    await t.enterText(find.byType(TextField), '9847012345');
    await t.pump();
    expect(t.widget<FilledButton>(button).onPressed, isNotNull);
  });
}
