import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../features/auth/login_screen.dart';
import '../features/auth/signup_screen.dart';
import '../features/billing/billing_screen.dart';
import '../features/notifications/notifications.dart';
import '../features/bookings/add_booking_screen.dart';
import '../features/bookings/booking_detail_screen.dart';
import '../features/bookings/booking_repository.dart';
import '../features/bookings/bookings_inbox_screen.dart';
import '../features/business/business_screens.dart';
import '../features/calendar/calendar_screen.dart';
import '../features/chat/chat_repository.dart';
import '../features/chat/chat_screens.dart';
import '../features/finance/finance_screen.dart';
import '../features/home/home_screen.dart';
import '../features/listings/listing_editor_screen.dart';
import '../features/listings/listings_screen.dart';
import '../features/profile/more_screen.dart';
import '../features/profile/verification_screen.dart';
import '../features/profile/staff_screen.dart';
import '../features/reviews/reviews_screen.dart';
import '../features/rfqs/rfq_screens.dart';
import 'providers.dart';
import 'ui/tokens.dart';

/// Signed out → /login; no business selected → /business; otherwise the tabbed app (docs/15 vendor flow).
final routerProvider = Provider<GoRouter>((ref) {
  final session = ref.read(sessionProvider.notifier);
  return GoRouter(
    initialLocation: '/home',
    refreshListenable: session.changes,
    redirect: (_, state) {
      final s = ref.read(sessionProvider);
      final at = state.matchedLocation;
      if (!s.signedIn) return at == '/login' || at == '/signup' ? null : '/login';
      if (s.vendorId == null) return at == '/business' ? null : '/business';
      if (at == '/login' || at == '/signup' || at == '/business') return '/home';
      return null;
    },
    routes: [
      GoRoute(path: '/login', builder: (_, _) => const LoginScreen()),
      GoRoute(path: '/signup', builder: (_, _) => const SignupScreen()),
      GoRoute(path: '/business', builder: (_, _) => const BusinessPickerScreen()),
      StatefulShellRoute.indexedStack(
        builder: (_, _, shell) => _Shell(shell: shell),
        branches: [
          StatefulShellBranch(routes: [GoRoute(path: '/home', builder: (_, _) => const HomeScreen())]),
          StatefulShellBranch(routes: [
            GoRoute(path: '/bookings', builder: (_, s) => BookingsInboxScreen(initialTab: int.tryParse(s.uri.queryParameters['tab'] ?? '') ?? 0)),
          ]),
          StatefulShellBranch(routes: [GoRoute(path: '/calendar', builder: (_, _) => const CalendarScreen())]),
          StatefulShellBranch(routes: [GoRoute(path: '/finance', builder: (_, _) => const FinanceScreen())]),
          StatefulShellBranch(routes: [GoRoute(path: '/more', builder: (_, _) => const MoreScreen())]),
        ],
      ),
      GoRoute(path: '/bookings/new', builder: (_, _) => const AddBookingScreen()),
      GoRoute(path: '/bookings/:id', builder: (_, s) => BookingDetailScreen(id: s.pathParameters['id']!)),
      GoRoute(path: '/listings', builder: (_, _) => const ListingsScreen()),
      GoRoute(path: '/listings/:id', builder: (_, s) => ListingEditorScreen(id: s.pathParameters['id']!)),
      GoRoute(path: '/verification', builder: (_, _) => const VerificationScreen()),
      GoRoute(path: '/messages', builder: (_, _) => const ConversationsScreen()),
      GoRoute(path: '/messages/:id', builder: (_, s) => ChatThreadScreen(id: s.pathParameters['id']!, name: s.uri.queryParameters['name'])),
      GoRoute(path: '/notifications', builder: (_, _) => const NotificationsScreen()),
      GoRoute(path: '/reviews', builder: (_, _) => const ReviewsScreen()),
      GoRoute(path: '/subscription', builder: (_, _) => const BillingScreen()),
      GoRoute(path: '/staff', builder: (_, _) => const StaffScreen()),
      GoRoute(path: '/rfqs', builder: (_, _) => const RfqInboxScreen()),
      GoRoute(path: '/rfqs/:id', builder: (_, s) => RfqDetailScreen(id: s.pathParameters['id']!)),
    ],
  );
});

class _Shell extends ConsumerWidget {
  const _Shell({required this.shell});
  final StatefulNavigationShell shell;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final pending = ref.watch(pendingRequestsCountProvider).value ?? 0;
    // A new request/booking arrives live: tell the vendor wherever they are.
    ref.listen(bookingEventsProvider, (_, next) {
      final e = next.value;
      if (e == null || !e.isNew) return;
      ScaffoldMessenger.maybeOf(context)
        ?..hideCurrentSnackBar()
        ..showSnackBar(SnackBar(
          content: Text(e.event == 'booking.vendor_create' ? 'Booking ${e.code ?? ''} added' : 'New booking request ${e.code ?? ''}'),
          action: SnackBarAction(label: 'View', onPressed: () => context.push('/bookings/${e.id}')),
        ));
    });
    final inboxIcon = Badge(isLabelVisible: pending > 0, label: Text('$pending'), child: const Icon(Icons.inbox_outlined));
    final inboxSelected = Badge(isLabelVisible: pending > 0, label: Text('$pending'), child: const Icon(Icons.inbox_rounded));
    return Scaffold(
        // Switching tabs replays a short fade-and-rise on the incoming tab (each tab keeps its state).
        body: _TabFade(index: shell.currentIndex, child: shell),
        bottomNavigationBar: DecoratedBox(
          decoration: BoxDecoration(border: Border(top: BorderSide(color: context.tokens.hairline))),
          child: NavigationBar(
            selectedIndex: shell.currentIndex,
            animationDuration: Motion.long,
            onDestinationSelected: (i) => shell.goBranch(i, initialLocation: i == shell.currentIndex),
            destinations: [
              const NavigationDestination(icon: Icon(Icons.home_outlined), selectedIcon: Icon(Icons.home_rounded), label: 'Home'),
              NavigationDestination(icon: inboxIcon, selectedIcon: inboxSelected, label: 'Bookings', tooltip: pending > 0 ? 'Bookings, $pending waiting' : 'Bookings'),
              const NavigationDestination(icon: Icon(Icons.calendar_month_outlined), selectedIcon: Icon(Icons.calendar_month_rounded), label: 'Calendar'),
              const NavigationDestination(icon: Icon(Icons.account_balance_wallet_outlined), selectedIcon: Icon(Icons.account_balance_wallet_rounded), label: 'Earnings'),
              const NavigationDestination(icon: Icon(Icons.grid_view_outlined), selectedIcon: Icon(Icons.grid_view_rounded), label: 'More'),
            ],
          ),
        ),
      );
  }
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
