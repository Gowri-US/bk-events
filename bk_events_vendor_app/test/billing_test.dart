import 'package:bk_events_vendor_app/core/providers.dart';
import 'package:bk_events_vendor_app/core/theme.dart';
import 'package:bk_events_vendor_app/features/billing/billing_banner.dart';
import 'package:bk_events_vendor_app/features/billing/billing_repository.dart';
import 'package:bk_events_vendor_app/features/billing/billing_screen.dart';
import 'package:bk_events_vendor_app/features/profile/profile_repository.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';

import 'unit_test.dart' show MemTokens;

Map<String, dynamic> money(int minor) => {'amount_minor': minor, 'formatted': '₹${minor ~/ 100}', 'currency': 'INR'};
Map<String, dynamic> sub(String status, {DateTime? ends}) => {
      'id': 's1', 'plan': {'id': 'p1', 'name': 'Growth'}, 'status': status, 'amount': money(249900), 'method': 'CASH',
      'paid_at': ends == null ? null : '2026-11-01T00:00:00Z', 'starts_at': ends == null ? null : '2026-11-01T00:00:00Z', 'ends_at': ends?.toUtc().toIso8601String(),
    };

Map<String, dynamic> billing({String mode = 'SUBSCRIPTION', DateTime? paidUntil, DateTime? expiredAt, bool online = true}) => {
      'mode': mode,
      'visible_to_customers': paidUntil != null,
      'current': paidUntil == null ? null : sub('ACTIVE', ends: paidUntil),
      'pending': null,
      'paid_until': paidUntil?.toUtc().toIso8601String(),
      'expired_at': expiredAt?.toUtc().toIso8601String(),
      'online_available': online,
      'plans': [{'id': 'p1', 'name': 'Growth', 'price': money(249900), 'interval': 'QUARTERLY', 'commission_bps': 0, 'features': ['Up to 25 listings']}],
      'history': [if (expiredAt != null) sub('EXPIRED', ends: expiredAt)],
    };

Future<void> show(WidgetTester t, Map<String, dynamic> json, Widget child, {String role = 'OWNER', bool dark = false}) async {
  t.view.physicalSize = const Size(1080, 2340);
  t.view.devicePixelRatio = 3;
  addTearDown(t.view.reset);
  await t.pumpWidget(ProviderScope(
    overrides: [
      tokenStoreProvider.overrideWithValue(MemTokens()),
      billingProvider.overrideWith((ref) async => Billing.fromJson(json)),
      profileProvider.overrideWith((ref) async => VendorProfile({'status': 'ACTIVE', 'role': role})),
    ],
    child: MaterialApp(theme: dark ? AppTheme.dark() : AppTheme.light(), home: child),
  ));
  await t.pumpAndSettle();
}

void main() {
  final past = DateTime.now().subtract(const Duration(days: 3));

  for (final dark in [false, true]) {
    testWidgets('expired: says customers cannot see the listings and offers to pay (dark: $dark)', (t) async {
      await show(t, billing(expiredAt: past), const BillingScreen(), dark: dark);
      expect(find.textContaining('Expired on'), findsOneWidget);
      expect(find.textContaining('cannot see your listings'), findsOneWidget);
      expect(find.text('Up to 25 listings'), findsOneWidget);
      expect(find.text('per 3 months'), findsOneWidget);
      expect(t.widget<FilledButton>(find.widgetWithText(FilledButton, 'Pay ₹2,499')).onPressed, isNotNull);
    });
  }

  testWidgets('only the owner can pay; without Razorpay it explains how to pay', (t) async {
    await show(t, billing(expiredAt: past), const BillingScreen(), role: 'MANAGER');
    expect(find.text('Only the business owner can pay.'), findsOneWidget);
    expect(find.byType(FilledButton), findsNothing);
    await t.pumpWidget(const SizedBox());
    await show(t, billing(expiredAt: past, online: false), const BillingScreen());
    expect(find.textContaining('Pay BK Events directly'), findsOneWidget);
  });

  testWidgets('home banner: shown when expired or ending soon, silent otherwise', (t) async {
    Future<void> banner(Map<String, dynamic> j) async {
      await t.pumpWidget(const SizedBox());
      await show(t, j, const Scaffold(body: BillingBanner()));
    }

    await banner(billing(expiredAt: past));
    expect(find.text('Your subscription has expired'), findsOneWidget);
    await banner(billing(paidUntil: DateTime.now().add(const Duration(days: 2))));
    expect(find.textContaining('Your plan ends on'), findsOneWidget);
    await banner(billing(paidUntil: DateTime.now().add(const Duration(days: 20))));
    expect(find.textContaining('plan'), findsNothing);
    await banner(billing(mode: 'COMMISSION'));
    expect(find.textContaining('subscription'), findsNothing);
  });
}
