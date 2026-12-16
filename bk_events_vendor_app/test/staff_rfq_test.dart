import 'package:bk_events_vendor_app/core/providers.dart';
import 'package:bk_events_vendor_app/features/profile/profile_repository.dart';
import 'package:bk_events_vendor_app/features/profile/staff_screen.dart';
import 'package:bk_events_vendor_app/features/rfqs/rfq_repository.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';

import 'unit_test.dart' show MemTokens;

void main() {
  group('validateQuote mirrors the server', () {
    final now = DateTime.utc(2026, 11, 12, 6);
    final start = DateTime.utc(2026, 12, 20, 4, 30);
    final end = start.add(const Duration(hours: 8));
    String? v({List<QuoteLine>? lines, DateTime? s, DateTime? e, DateTime? valid, String? service = 's1'}) => validateQuote(
          lines: lines ?? [QuoteLine(name: 'Planning', qty: 1, unitMinor: 5000000)],
          start: s ?? start,
          end: e ?? end,
          validUntil: valid ?? now.add(const Duration(days: 7)),
          serviceId: service,
          now: now,
        );

    test('valid quote', () => expect(v(), isNull));
    test('rules', () {
      expect(v(service: null), contains('listing'));
      expect(v(lines: [QuoteLine(name: '', qty: 1, unitMinor: 100)]), contains('description'));
      expect(v(lines: [QuoteLine(name: 'Free', qty: 1, unitMinor: 0)]), contains('more than'));
      expect(v(e: start), contains('End must be after'));
      expect(v(valid: now.add(const Duration(days: 15))), contains('14 days'));
      final soon = now.add(const Duration(days: 2));
      expect(v(s: soon, e: soon.add(const Duration(hours: 4)), valid: now.add(const Duration(days: 3))), contains('before the event'));
    });
  });

  test('RFQ detail: open quote and whether we can still quote', () {
    Map<String, dynamic> quote(String status, int v) => {
          'id': 'q$v', 'version': v, 'service_id': 's1',
          'lines': [{'name': 'Planning', 'qty': 1, 'unit_price': {'amount_minor': 5000000, 'formatted': '₹50,000'}, 'amount': {'amount_minor': 5000000, 'formatted': '₹50,000'}}],
          'starts_at': '2026-12-20T04:30:00Z', 'ends_at': '2026-12-20T12:30:00Z', 'subtotal': {'amount_minor': 5000000, 'formatted': '₹50,000'},
          'valid_until': '2026-11-19T00:00:00Z', 'terms': null, 'status': status,
        };
    RfqDetail d(String status, String mine, List<Map<String, dynamic>> quotes) => RfqDetail.fromJson({
          'id': 'r1', 'status': status, 'my_status': mine, 'category': 'Wedding planning', 'category_id': 'c1', 'brief': 'Full planning',
          'budget': null, 'needed_on': '2026-12-20', 'customer': 'Anu', 'expires_at': '2026-11-26T00:00:00Z', 'quotes': quotes, 'booking': null,
        });
    final r = d('OPEN', 'QUOTED', [quote('SENT', 2), quote('REVISED', 1)]);
    expect(r.openQuote!.version, 2);
    expect(r.canQuote, isTrue);
    expect(r.quotes.first.lines.single.unitMinor, 5000000);
    expect(d('OPEN', 'DECLINED', []).canQuote, isFalse);
    expect(d('CLOSED', 'ACCEPTED', [quote('ACCEPTED', 1)]).canQuote, isFalse);
  });

  Future<void> pumpStaff(WidgetTester t, String myRole) async {
    await t.pumpWidget(ProviderScope(
      overrides: [
        tokenStoreProvider.overrideWithValue(MemTokens()),
        profileProvider.overrideWith((ref) async => VendorProfile({'status': 'ACTIVE', 'role': myRole})),
        staffProvider.overrideWith((ref) async => [
              StaffMember.fromJson({'id': 'o', 'name': 'Owner Person', 'phone': '+919800000001', 'role': 'OWNER', 'status': 'ACTIVE'}),
              StaffMember.fromJson({'id': 'm', 'name': 'Maya', 'phone': '+919800000002', 'role': 'MANAGER', 'status': 'ACTIVE'}),
              StaffMember.fromJson({'id': 'c', 'name': 'Cyril', 'phone': '+919800000003', 'role': 'COORDINATOR', 'status': 'DISABLED'}),
            ]),
      ],
      child: const MaterialApp(home: StaffScreen()),
    ));
    await t.pumpAndSettle();
  }

  testWidgets('owner can manage managers; nobody can manage the owner', (t) async {
    await pumpStaff(t, 'OWNER');
    expect(find.byTooltip('Manage Maya'), findsOneWidget);
    expect(find.byTooltip('Manage Cyril'), findsOneWidget);
    expect(find.byTooltip('Manage Owner Person'), findsNothing);
    expect(find.text('Disabled'), findsOneWidget);
  });

  testWidgets('a manager cannot manage other managers or offer the manager role', (t) async {
    await pumpStaff(t, 'MANAGER');
    expect(find.byTooltip('Manage Maya'), findsNothing);
    await t.tap(find.byTooltip('Manage Cyril'));
    await t.pumpAndSettle();
    expect(find.text('Make manager'), findsNothing);
    expect(find.text('Make crew'), findsOneWidget);
    expect(find.text('Restore access'), findsOneWidget);
  });
}
