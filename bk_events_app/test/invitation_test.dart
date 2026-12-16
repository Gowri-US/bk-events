import 'package:bk_events_app/core/theme.dart';
import 'package:bk_events_app/features/events/events_screens.dart';
import 'package:bk_events_app/features/events/invitation_screen.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  for (final dark in [false, true]) {
    testWidgets('new invitation starts from the event and fits a small phone (dark: $dark)', (t) async {
      t.view.physicalSize = const Size(1080, 2340);
      t.view.devicePixelRatio = 3;
      addTearDown(t.view.reset);
      await t.pumpWidget(ProviderScope(
        overrides: [
          invitationProvider('e1').overrideWith((ref) async => null),
          eventDetailProvider('e1').overrideWith((ref) async => {'name': 'Priya & Arjun', 'starts_at': '2027-02-13T05:30:00Z'}),
        ],
        child: MaterialApp(theme: dark ? AppTheme.dark() : AppTheme.light(), home: const InvitationScreen(eventId: 'e1')),
      ));
      await t.pumpAndSettle();
      expect(find.text('Priya & Arjun'), findsWidgets);
      expect(find.text('13 Feb 2027'), findsOneWidget);
      await t.tap(find.text('Midnight'));
      await t.pumpAndSettle();
      // A long message shrinks instead of overflowing the card.
      final message = find.widgetWithText(TextField, 'Message (optional)');
      await t.scrollUntilVisible(message, 150, scrollable: find.byType(Scrollable).first);
      await t.enterText(message, 'With great joy we invite you. ' * 13);
      await t.pumpAndSettle();
      await t.scrollUntilVisible(find.text('Copy link'), 200, scrollable: find.byType(Scrollable).first);
      expect(find.text('Open card and video'), findsOneWidget);
    });
  }
}
