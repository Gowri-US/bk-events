import 'package:bk_events_app/core/api/api_exception.dart';
import 'package:bk_events_app/core/widgets/common.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

Widget wrap(Widget child) => MaterialApp(home: Scaffold(body: child));

void main() {
  testWidgets('EmptyState shows title, message and action', (t) async {
    var tapped = false;
    await t.pumpWidget(wrap(EmptyState(icon: Icons.inbox, title: 'Nothing here', message: 'Try later', action: TextButton(onPressed: () => tapped = true, child: const Text('Go')))));
    expect(find.text('Nothing here'), findsOneWidget);
    expect(find.text('Try later'), findsOneWidget);
    await t.tap(find.text('Go'));
    expect(tapped, isTrue);
  });

  testWidgets('ErrorPanel shows the API message and retries', (t) async {
    var retried = 0;
    await t.pumpWidget(wrap(ErrorPanel(error: ApiException(409, 'SLOT_UNAVAILABLE', 'That slot was just booked'), onRetry: () => retried++)));
    expect(find.textContaining('That slot was just booked'), findsOneWidget);
    await t.tap(find.text('Retry'));
    expect(retried, 1);
  });

  testWidgets('StatusChip uses customer-friendly labels', (t) async {
    await t.pumpWidget(wrap(const StatusChip('PENDING_VENDOR_APPROVAL')));
    expect(find.text('PENDING_VENDOR_APPROVAL'), findsNothing);
  });

  testWidgets('runAction reports failure in a snackbar', (t) async {
    late BuildContext ctx;
    await t.pumpWidget(wrap(Builder(builder: (c) {
      ctx = c;
      return const SizedBox();
    })));
    final ok = await runAction(ctx, () async => throw ApiException(422, 'VALIDATION_FAILED', 'Bad input'));
    await t.pump();
    expect(ok, isFalse);
    expect(find.textContaining('Bad input'), findsOneWidget);
  });
}
