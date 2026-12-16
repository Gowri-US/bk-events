import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import 'core/auth/token_store.dart';
import 'core/providers.dart';
import 'core/push.dart';
import 'core/router.dart';
import 'core/theme.dart';

Future<void> main() async {
  WidgetsFlutterBinding.ensureInitialized();
  // Session restore before the first frame: no login flash for signed-in users (C1 splash = native launch screen).
  final tokens = TokenStore();
  await tokens.load();
  runApp(ProviderScope(overrides: [tokenStoreProvider.overrideWithValue(tokens)], child: const CustomerApp()));
}

class CustomerApp extends ConsumerWidget {
  const CustomerApp({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    ref.watch(phonePushProvider); // connects this phone after sign-in
    return MaterialApp.router(
        title: 'BK Events',
        debugShowCheckedModeBanner: false,
        theme: AppTheme.light(),
        darkTheme: AppTheme.dark(),
        routerConfig: ref.watch(routerProvider),
      );
  }
}
