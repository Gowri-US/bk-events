import 'package:bk_events_vendor_app/core/providers.dart';
import 'package:bk_events_vendor_app/features/chat/chat_repository.dart';
import 'package:bk_events_vendor_app/features/chat/chat_screens.dart';
import 'package:bk_events_vendor_app/features/reviews/reviews_screen.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';

import 'unit_test.dart' show MemTokens;

Map<String, dynamic> review({String? reply, DateTime? repliedAt}) => {
      'id': 'r1',
      'rating': 4,
      'sub_ratings': {'quality': 5, 'punctuality': 3},
      'title': 'Lovely hall',
      'body': 'Spacious and clean.',
      'status': 'PUBLISHED',
      'service': 'Lotus Hall',
      'booking_code': 'BKE-2026-000001',
      'author': 'Anu T.',
      'reply': reply,
      'replied_at': repliedAt?.toUtc().toIso8601String(),
      'at': '2026-12-22T10:00:00Z',
    };

void main() {
  group('parsing', () {
    test('conversation from the vendor side', () {
      final c = Conversation.fromJson({
        'id': 'c1',
        'counterpart': {'name': 'Anu', 'avatar_url': null},
        'last_message': {'kind': 'TEXT', 'preview': 'Is 20 Dec free?', 'from': 'customer', 'at': '2026-11-12T09:00:00Z'},
        'unread': 2,
      });
      expect((c.name, c.preview, c.lastFromMe, c.unread), ('Anu', 'Is 20 Dec free?', false, 2));
    });

    test('message: our side is "vendor", masked flag and booking card payload survive', () {
      final m = ChatMessage.fromJson({
        'id': 'm1',
        'from': 'vendor',
        'kind': 'BOOKING_CARD',
        'body': null,
        'payload': {'booking_id': 'b1', 'code': 'BKE-1', 'status': 'CONFIRMED'},
        'masked': true,
        'read_at': null,
        'at': '2026-11-12T09:00:00Z',
      });
      expect(m.fromMe, isTrue);
      expect(m.masked, isTrue);
      expect(m.payload!['code'], 'BKE-1');
    });

    test('websocket origin strips the API path', () {
      expect(ChatSocket.wsOrigin, 'http://10.0.2.2:3000');
    });

    test('reply editable for 7 days after the first reply', () {
      expect(VendorReview.fromJson(review()).canEditReply, isTrue);
      expect(VendorReview.fromJson(review(reply: 'Thanks', repliedAt: DateTime.now().subtract(const Duration(days: 2)))).canEditReply, isTrue);
      expect(VendorReview.fromJson(review(reply: 'Thanks', repliedAt: DateTime.now().subtract(const Duration(days: 8)))).canEditReply, isFalse);
    });
  });

  Widget wrap(Widget child) => ProviderScope(
        overrides: [tokenStoreProvider.overrideWithValue(MemTokens())],
        child: MaterialApp(home: Scaffold(body: SingleChildScrollView(child: child))),
      );

  testWidgets('review card: stars are labelled, reply button opens the reply sheet', (t) async {
    final semantics = t.ensureSemantics();
    await t.pumpWidget(wrap(ReviewCard(review: VendorReview.fromJson(review()), onReplied: () async {})));
    expect(find.bySemanticsLabel('4 out of 5 stars'), findsOneWidget);
    expect(find.text('Quality 5/5'), findsOneWidget);
    await t.tap(find.text('Reply'));
    await t.pumpAndSettle();
    expect(find.text('Public reply'), findsOneWidget);
    expect(t.widget<FilledButton>(find.widgetWithText(FilledButton, 'Post reply')).onPressed, isNull);
    await t.enterText(find.byType(TextField), 'Thank you, Anu!');
    await t.pump();
    expect(t.widget<FilledButton>(find.widgetWithText(FilledButton, 'Post reply')).onPressed, isNotNull);
    semantics.dispose();
  });

  testWidgets('existing reply past the edit window shows no edit button', (t) async {
    await t.pumpWidget(wrap(ReviewCard(
      review: VendorReview.fromJson(review(reply: 'Thanks for choosing us', repliedAt: DateTime.now().subtract(const Duration(days: 10)))),
      onReplied: () async {},
    )));
    expect(find.text('Thanks for choosing us'), findsOneWidget);
    expect(find.text('Edit reply'), findsNothing);
  });

  testWidgets('conversations list shows unread badge and opens nothing when empty', (t) async {
    await t.pumpWidget(ProviderScope(
      overrides: [
        tokenStoreProvider.overrideWithValue(MemTokens()),
        conversationsProvider.overrideWith((ref) async => [
              Conversation.fromJson({
                'id': 'c1',
                'counterpart': {'name': 'Anu'},
                'last_message': {'preview': 'Hello', 'from': 'customer', 'at': DateTime.now().toUtc().toIso8601String()},
                'unread': 3,
              }),
            ]),
      ],
      child: const MaterialApp(home: ConversationsScreen()),
    ));
    await t.pumpAndSettle();
    expect(find.text('Anu'), findsOneWidget);
    expect(find.text('Hello'), findsOneWidget);
    expect(find.text('3'), findsOneWidget);
  });
}
