import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../features/auth/login_screens.dart';
import '../features/auth/onboarding_screen.dart';
import '../features/auth/profile_setup_screen.dart';
import '../features/discovery/discovery_repository.dart';
import '../features/discovery/home_screen.dart';
import '../features/discovery/search_screen.dart';
import 'providers.dart';
import 'ui/tokens.dart';
import 'routes_more.dart';

/// First run → onboarding; signed out → login; new account → profile setup; otherwise the 5-tab shell (docs/15 customer flow).
final routerProvider = Provider<GoRouter>((ref) {
  final session = ref.read(sessionProvider.notifier);
  return GoRouter(
    initialLocation: '/home',
    refreshListenable: session.changes,
    redirect: (_, state) {
      final s = ref.read(sessionProvider);
      final at = state.matchedLocation;
      if (!s.onboarded && !s.signedIn) return at == '/welcome' ? null : '/welcome';
      if (!s.signedIn) return at == '/login' ? null : '/login';
      if (s.needsProfile) return at == '/setup' ? null : '/setup';
      if (at == '/welcome' || at == '/login' || at == '/setup') return '/home';
      return null;
    },
    routes: [
      GoRoute(path: '/welcome', builder: (_, _) => const OnboardingScreen()),
      GoRoute(path: '/login', builder: (_, _) => const LoginScreen()),
      GoRoute(path: '/setup', builder: (_, _) => const ProfileSetupScreen()),
      StatefulShellRoute.indexedStack(
        builder: (_, _, shell) => _Shell(shell: shell),
        branches: [
          StatefulShellBranch(routes: [GoRoute(path: '/home', builder: (_, _) => const HomeScreen())]),
          StatefulShellBranch(routes: [
            GoRoute(
              path: '/search',
              builder: (_, s) {
                final p = s.uri.queryParameters;
                return SearchScreen(initial: SearchFilters(q: p['q'], categoryId: p['category_id'], categoryName: p['category_name']));
              },
            ),
          ]),
          StatefulShellBranch(routes: [GoRoute(path: '/events', builder: (_, _) => eventsTab())]),
          StatefulShellBranch(routes: [GoRoute(path: '/bookings', builder: (_, _) => bookingsTab())]),
          StatefulShellBranch(routes: [GoRoute(path: '/profile', builder: (_, _) => profileTab())]),
        ],
      ),
      ...moreRoutes,
    ],
  );
});

class _Shell extends StatelessWidget {
  const _Shell({required this.shell});
  final StatefulNavigationShell shell;

  @override
  Widget build(BuildContext context) => Scaffold(
        // Not keyed by index: keying would remount the branch navigators and lose their stacks.
        body: _TabFade(index: shell.currentIndex, child: shell),
        bottomNavigationBar: DecoratedBox(
          decoration: BoxDecoration(border: Border(top: BorderSide(color: context.tokens.hairline))),
          child: NavigationBar(
            selectedIndex: shell.currentIndex,
            animationDuration: Motion.long,
            onDestinationSelected: (i) => shell.goBranch(i, initialLocation: i == shell.currentIndex),
            destinations: const [
              NavigationDestination(icon: Icon(Icons.home_outlined), selectedIcon: Icon(Icons.home_rounded), label: 'Home'),
              NavigationDestination(icon: Icon(Icons.search_rounded), selectedIcon: Icon(Icons.manage_search_rounded), label: 'Search'),
              NavigationDestination(icon: Icon(Icons.event_note_outlined), selectedIcon: Icon(Icons.event_note_rounded), label: 'My events'),
              NavigationDestination(icon: Icon(Icons.receipt_long_outlined), selectedIcon: Icon(Icons.receipt_long_rounded), label: 'Bookings'),
              NavigationDestination(icon: Icon(Icons.person_outline_rounded), selectedIcon: Icon(Icons.person_rounded), label: 'Profile'),
            ],
          ),
        ),
      );
}

/// Replays a short fade-and-rise when the selected tab changes, without remounting the shell.
class _TabFade extends StatefulWidget {
  const _TabFade({required this.index, required this.child});
  final int index;
  final Widget child;

  @override
  State<_TabFade> createState() => _TabFadeState();
}

class _TabFadeState extends State<_TabFade> with SingleTickerProviderStateMixin {
  late final _c = AnimationController(vsync: this, duration: Motion.medium, value: 1);
  late final _t = CurvedAnimation(parent: _c, curve: Motion.emphasized);

  @override
  void didUpdateWidget(_TabFade old) {
    super.didUpdateWidget(old);
    if (old.index != widget.index && !Motion.reduced(context)) _c.forward(from: 0);
  }

  @override
  void dispose() {
    _t.dispose();
    _c.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => AnimatedBuilder(
        animation: _t,
        child: widget.child,
        builder: (_, child) => Opacity(opacity: .25 + .75 * _t.value, child: Transform.translate(offset: Offset(0, (1 - _t.value) * 8), child: child)),
      );
}
