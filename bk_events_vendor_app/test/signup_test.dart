import 'package:bk_events_vendor_app/core/providers.dart';
import 'package:bk_events_vendor_app/features/auth/login_screen.dart';
import 'package:bk_events_vendor_app/features/auth/signup_screen.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'unit_test.dart' show MemTokens;

Widget host(Widget child) => ProviderScope(overrides: [tokenStoreProvider.overrideWithValue(MemTokens())], child: MaterialApp(home: child));

Future<void> fill(WidgetTester t, String label, String value) async {
  await t.enterText(find.widgetWithText(TextField, label), value);
  await t.pump();
}

FilledButton continueButton(WidgetTester t) => t.widget<FilledButton>(find.widgetWithText(FilledButton, 'Continue'));

void main() {
  group('SignupForm', () {
    test('toJson sends +91 phone and trims fields', () {
      final f = SignupForm(fullName: '  Anu V ', phone: '98470 12345', email: ' Anu@Example.com ', address: ' 12 MG Road ', password: 'SuperSecret#1');
      expect(f.toJson(), {
        'full_name': 'Anu V',
        'phone': '+919847012345',
        'email': 'anu@example.com',
        'address': '12 MG Road',
        'password': 'SuperSecret#1',
      });
    });

    test('validates Indian mobile, email, address and password length', () {
      final ok = SignupForm(fullName: 'Anu', phone: '9847012345', email: 'a@b.co', address: '12 MG Road', password: 'SuperSecret#1');
      expect(ok.errors(confirm: 'SuperSecret#1'), isEmpty);
      final bad = SignupForm(fullName: 'A', phone: '5847012345', email: 'nope', address: 'x', password: 'short');
      expect(bad.errors(confirm: 'short').keys, containsAll(['fullName', 'phone', 'email', 'address', 'password']));
      expect(ok.errors(confirm: 'different')['confirm'], 'Passwords do not match');
    });
  });

  testWidgets('Continue stays disabled until every field is valid', (t) async {
    await t.pumpWidget(host(const SignupScreen()));
    expect(continueButton(t).onPressed, isNull);
    await fill(t, 'Full name', 'Anu V');
    await fill(t, 'Mobile number', '9847012345');
    await fill(t, 'Email', 'anu@example.com');
    await fill(t, 'Address', '12 MG Road, Kochi');
    await fill(t, 'Password', 'SuperSecret#1');
    expect(continueButton(t).onPressed, isNull);
    await fill(t, 'Confirm password', 'SuperSecret#1');
    expect(continueButton(t).onPressed, isNotNull);
  });

  testWidgets('shows "Passwords do not match" when confirmation differs', (t) async {
    await t.pumpWidget(host(const SignupScreen()));
    await fill(t, 'Password', 'SuperSecret#1');
    await fill(t, 'Confirm password', 'SuperSecret#2');
    expect(find.text('Passwords do not match'), findsOneWidget);
  });

  testWidgets('login screen offers Sign up and email login', (t) async {
    await t.pumpWidget(host(const LoginScreen()));
    expect(find.text('New partner? Sign up'), findsOneWidget);
    await t.tap(find.text('Email'));
    await t.pump();
    expect(find.widgetWithText(TextField, 'Email'), findsOneWidget);
    expect(find.widgetWithText(TextField, 'Password'), findsOneWidget);
    expect(find.widgetWithText(FilledButton, 'Log in'), findsOneWidget);
  });
}
