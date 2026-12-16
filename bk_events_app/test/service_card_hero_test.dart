import 'package:bk_events_app/core/theme.dart';
import 'package:bk_events_app/features/discovery/discovery_repository.dart';
import 'package:bk_events_app/features/discovery/service_card.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:go_router/go_router.dart';

void main() {
  testWidgets('the same listing twice on a screen opens without a duplicate hero error', (t) async {
    t.view.physicalSize = const Size(1080, 4000);
    t.view.devicePixelRatio = 3;
    addTearDown(t.view.reset);
    final card = ServiceCard.fromJson({'id': 's1', 'title': 'Lakeview'});
    Object? extra;
    final router = GoRouter(routes: [
      GoRoute(path: '/', builder: (_, _) => Scaffold(body: ListView(children: [for (var i = 0; i < 2; i++) ServiceCardView(card: card, compact: true)]))),
      GoRoute(
        path: '/service/:id',
        builder: (_, s) {
          extra = s.extra;
          return Scaffold(body: Hero(tag: s.extra! as String, child: const SizedBox(height: 200, child: Text('detail'))));
        },
      ),
    ]);
    await t.pumpWidget(ProviderScope(
      overrides: [favouriteIdsProvider.overrideWith((ref) => <String>{})],
      child: MaterialApp.router(theme: AppTheme.light(), routerConfig: router),
    ));
    await t.pumpAndSettle();
    expect(find.text('Lakeview'), findsNWidgets(2));
    await t.tap(find.text('Lakeview').first);
    await t.pumpAndSettle();
    expect(t.takeException(), isNull);
    expect(extra, isA<String>());
    expect(find.text('detail'), findsOneWidget);
    router.pop();
    await t.pumpAndSettle();
    expect(t.takeException(), isNull);
    expect(find.text('Lakeview'), findsNWidgets(2));
  });
}
