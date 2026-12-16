import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../core/format.dart';
import '../../core/providers.dart';
import '../../core/widgets/common.dart';
import '../billing/billing_banner.dart';
import '../billing/billing_repository.dart';
import '../bookings/booking_repository.dart';
import '../bookings/bookings_inbox_screen.dart';
import '../business/business_repository.dart';
import '../chat/chat_repository.dart';
import '../finance/finance_repository.dart';
import '../notifications/notifications.dart';
import 'verification_banner.dart';

/// Requests waiting for a response (soonest deadline first) and the next confirmed jobs.
final _needsResponseProvider = FutureProvider.autoDispose<BookingPage>((ref) {
  ref.watch(sessionProvider.select((s) => s.vendorId));
  refreshOnBookingEvents(ref);
  return ref.watch(bookingRepositoryProvider).list(status: 'PENDING_VENDOR_APPROVAL', limit: 5);
});

final _upcomingProvider = FutureProvider.autoDispose<BookingPage>((ref) {
  ref.watch(sessionProvider.select((s) => s.vendorId));
  refreshOnBookingEvents(ref);
  final today = ymd(toIst(DateTime.now()));
  return ref.watch(bookingRepositoryProvider).list(status: 'CONFIRMED', from: today, limit: 5);
});

/// V4: what needs attention today. New vendors see their verification checklist instead of empty lists.
class HomeScreen extends ConsumerWidget {
  const HomeScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final business = ref.watch(currentBusinessProvider);
    final userName = ref.watch(sessionProvider.select((s) => s.userName));
    Future<void> refresh() async {
      ref.invalidate(businessesProvider);
      ref.invalidate(_needsResponseProvider);
      ref.invalidate(_upcomingProvider);
      ref.invalidate(financeSummaryProvider);
      ref.invalidate(billingProvider);
      ref.invalidate(unreadNotificationsProvider);
      await ref.read(_needsResponseProvider.future).catchError((_) => BookingPage(const [], null));
    }

    final now = toIst(DateTime.now());
    final greeting = now.hour < 12 ? 'Good morning' : (now.hour < 17 ? 'Good afternoon' : 'Good evening');
    final first = userName?.trim().split(RegExp(r'\s+')).first;

    return Scaffold(
      body: SafeArea(
        bottom: false,
        child: RefreshIndicator(
          onRefresh: refresh,
          child: ListView(padding: const EdgeInsets.fromLTRB(Space.gutter, Space.md, Space.gutter, Space.xxl), children: [
            Reveal(
              child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Expanded(
                  child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                    Text(
                      first == null || first.isEmpty ? greeting : '$greeting, $first',
                      style: context.text.bodyMedium?.copyWith(color: context.tokens.muted),
                    ),
                    const SizedBox(height: 2),
                    Text(business.value?.name ?? 'Home', style: context.text.headlineMedium, maxLines: 2, overflow: TextOverflow.ellipsis),
                  ]),
                ),
                const NotificationBell(),
                const SizedBox(width: Space.xs),
                const _ChatButton(),
              ]),
            ),
            const SizedBox(height: Space.lg),
            AsyncView(
              value: business,
              skeleton: SkeletonKind.compact,
              onRetry: () => ref.invalidate(businessesProvider),
              builder: (b) => b == null || b.isLive
                  ? const SizedBox.shrink()
                  : Reveal(index: 1, child: Padding(padding: const EdgeInsets.only(bottom: Space.md), child: VerificationBanner(status: b.status))),
            ),
            const BillingBanner(),
            const Reveal(index: 2, child: _EarningsCard()),
            _Section(index: 3, title: 'Needs your response', provider: _needsResponseProvider, empty: 'No new requests', emptyIcon: Icons.mark_email_read_outlined, onMore: () => context.go('/bookings')),
            _Section(index: 5, title: 'Coming up', provider: _upcomingProvider, empty: 'No confirmed bookings ahead', emptyIcon: Icons.event_available_outlined, onMore: () => context.go('/bookings?tab=2')),
          ]),
        ),
      ),
    );
  }
}

/// Messages shortcut with the unread count; watching it keeps the realtime connection open.
class _ChatButton extends ConsumerWidget {
  const _ChatButton();

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final unread = ref.watch(unreadChatsProvider);
    return IconButton.filledTonal(
      tooltip: unread > 0 ? 'Messages, $unread unread' : 'Messages',
      onPressed: () => context.push('/messages'),
      style: IconButton.styleFrom(backgroundColor: context.colors.surfaceContainerHigh, minimumSize: const Size(48, 48)),
      icon: Badge(isLabelVisible: unread > 0, label: Text('$unread'), child: const Icon(Icons.forum_outlined)),
    );
  }
}

/// The hero of Home: what can be withdrawn now, on the peacock panel.
class _EarningsCard extends ConsumerWidget {
  const _EarningsCard();

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final s = ref.watch(financeSummaryProvider);
    final t = context.text;
    final soft = Colors.white.withValues(alpha: .74);
    return PressScale(
      scale: .985,
      child: GestureDetector(
        onTap: () => context.go('/finance'),
        child: Semantics(
          button: true,
          label: 'Open earnings',
          child: WalletPanel(
            child: s.when(
              loading: () => Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Text('Available to withdraw', style: t.bodyMedium?.copyWith(color: soft)),
                const SizedBox(height: Space.sm),
                Container(width: 150, height: 30, decoration: BoxDecoration(color: Colors.white.withValues(alpha: .16), borderRadius: Radii.rSm)),
                const SizedBox(height: Space.lg),
                Container(width: 110, height: 12, decoration: BoxDecoration(color: Colors.white.withValues(alpha: .12), borderRadius: Radii.rSm)),
              ]),
              error: (_, _) => Row(children: [
                Icon(Icons.cloud_off_outlined, color: soft),
                const SizedBox(width: Space.sm),
                Expanded(child: Text('Earnings unavailable right now', style: t.bodyMedium?.copyWith(color: Colors.white))),
              ]),
              data: (f) => Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Row(children: [
                  Container(
                    padding: const EdgeInsets.all(6),
                    decoration: BoxDecoration(color: Colors.white.withValues(alpha: .14), borderRadius: Radii.rSm, border: Border.all(color: Colors.white.withValues(alpha: .18))),
                    child: const Icon(Icons.account_balance_wallet_outlined, size: 18, color: Colors.white),
                  ),
                  const SizedBox(width: Space.sm),
                  Expanded(child: Text('Available to withdraw', style: t.bodyMedium?.copyWith(color: soft, fontWeight: FontWeight.w600))),
                  Icon(Icons.arrow_outward, size: 18, color: soft),
                ]),
                const SizedBox(height: Space.sm),
                FittedBox(
                  fit: BoxFit.scaleDown,
                  alignment: Alignment.centerLeft,
                  child: Text(f.availableNow.formatted, style: t.displaySmall?.copyWith(color: Colors.white, fontWeight: FontWeight.w700, letterSpacing: -.5, fontFeatures: tabular)),
                ),
                const SizedBox(height: Space.md),
                Container(height: 1, color: Colors.white.withValues(alpha: .16)),
                const SizedBox(height: Space.sm),
                Row(children: [
                  Icon(Icons.schedule, size: 16, color: soft),
                  const SizedBox(width: 6),
                  Expanded(child: Text('Releasing soon', maxLines: 1, overflow: TextOverflow.ellipsis, style: t.bodySmall?.copyWith(color: soft))),
                  Text(f.pendingRelease.formatted, style: t.titleMedium?.copyWith(color: Colors.white, fontFeatures: tabular)),
                ]),
              ]),
            ),
          ),
        ),
      ),
    );
  }
}

class _Section extends ConsumerWidget {
  const _Section({required this.index, required this.title, required this.provider, required this.empty, required this.emptyIcon, required this.onMore});
  final int index;
  final String title, empty;
  final IconData emptyIcon;
  final FutureProvider<BookingPage> provider;
  final VoidCallback onMore;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final page = ref.watch(provider);
    return Reveal(
      index: index,
      child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        SectionHeader(
          title,
          padding: const EdgeInsets.fromLTRB(0, Space.xl, 0, Space.xs),
          count: page.value?.items.length,
          trailing: TextButton(onPressed: onMore, child: const Text('See all')),
        ),
        AsyncView(
          value: page,
          skeletonCount: 2,
          builder: (p) => p.items.isEmpty
              ? Container(
                  padding: const EdgeInsets.symmetric(horizontal: Space.md, vertical: Space.md),
                  decoration: BoxDecoration(borderRadius: Radii.rCard, border: Border.all(color: context.tokens.hairline)),
                  child: Row(children: [
                    IconTile(emptyIcon, tone: Tone.neutral),
                    const SizedBox(width: Space.sm),
                    Text(empty, style: context.text.bodyMedium?.copyWith(color: context.tokens.muted)),
                  ]),
                )
              : Column(children: [
                  for (final (i, b) in p.items.indexed)
                    Reveal(index: i, child: Padding(padding: const EdgeInsets.only(bottom: Space.sm), child: BookingCard(booking: b))),
                ]),
        ),
      ]),
    );
  }
}
