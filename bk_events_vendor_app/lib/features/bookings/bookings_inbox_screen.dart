import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:intl/intl.dart';

import '../../core/format.dart';
import '../../core/widgets/common.dart';
import 'booking_repository.dart';

/// V5: bookings by state, newest action first. "New" shows the response deadline.
class BookingsInboxScreen extends StatelessWidget {
  const BookingsInboxScreen({super.key, this.initialTab = 0});
  final int initialTab;

  @override
  Widget build(BuildContext context) => DefaultTabController(
        length: bookingTabs.length,
        initialIndex: initialTab.clamp(0, bookingTabs.length - 1),
        child: Scaffold(
          appBar: AppBar(
            title: const Text('Bookings'),
            bottom: PreferredSize(
              preferredSize: const Size.fromHeight(52),
              child: Padding(
                padding: const EdgeInsets.only(bottom: Space.xs),
                child: TabBar(
                  isScrollable: true,
                  tabAlignment: TabAlignment.start,
                  padding: const EdgeInsets.symmetric(horizontal: Space.sm),
                  tabs: [for (final t in bookingTabs) Tab(height: 38, text: t.$1)],
                ),
              ),
            ),
          ),
          body: TabBarView(children: [for (final t in bookingTabs) _BookingList(status: t.$2)]),
          floatingActionButton: FloatingActionButton.extended(
            heroTag: 'add-booking',
            onPressed: () => context.push('/bookings/new'),
            icon: const Icon(Icons.add),
            label: const Text('Add booking'),
          ),
        ),
      );
}

class _BookingList extends ConsumerStatefulWidget {
  const _BookingList({required this.status});
  final String status;
  @override
  ConsumerState<_BookingList> createState() => _BookingListState();
}

class _BookingListState extends ConsumerState<_BookingList> with AutomaticKeepAliveClientMixin {
  final _more = <BookingSummary>[];
  String? _cursor;
  bool _loadingMore = false;

  @override
  bool get wantKeepAlive => true;

  Future<void> _refresh() async {
    setState(() {
      _more.clear();
      _cursor = null;
    });
    ref.invalidate(bookingListProvider(widget.status));
    await ref.read(bookingListProvider(widget.status).future);
  }

  Future<void> _loadMore(String cursor) async {
    if (_loadingMore) return;
    setState(() => _loadingMore = true);
    await runAction(context, () async {
      final p = await ref.read(bookingRepositoryProvider).list(status: widget.status, cursor: cursor);
      setState(() {
        _more.addAll(p.items);
        _cursor = p.nextCursor ?? '';
      });
    });
    if (mounted) setState(() => _loadingMore = false);
  }

  static String _emptyText(String status) => switch (status) {
        'PENDING_VENDOR_APPROVAL' => 'New booking requests from customers show up here.',
        'AWAITING_PAYMENT' => 'Requests you accepted wait here until the customer pays the advance.',
        'CONFIRMED' => 'Paid bookings you still have to deliver show up here.',
        _ => 'Nothing here right now',
      };

  @override
  Widget build(BuildContext context) {
    super.build(context);
    final page = ref.watch(bookingListProvider(widget.status));
    return AsyncView(
      value: page,
      onRetry: _refresh,
      skeletonCount: 4,
      builder: (p) {
        final items = [...p.items, ..._more];
        final next = _cursor == null ? p.nextCursor : (_cursor!.isEmpty ? null : _cursor);
        if (items.isEmpty) {
          return RefreshIndicator(
            onRefresh: _refresh,
            child: ListView(children: [const SizedBox(height: 80), EmptyState(icon: Icons.inbox_outlined, title: 'All clear', text: _emptyText(widget.status))]),
          );
        }
        return RefreshIndicator(
          onRefresh: _refresh,
          child: ListView.separated(
            padding: const EdgeInsets.fromLTRB(Space.md, Space.sm, Space.md, Space.xl),
            itemCount: items.length + (next != null ? 1 : 0),
            separatorBuilder: (_, _) => const SizedBox(height: Space.sm),
            itemBuilder: (_, i) {
              if (i == items.length) {
                return Center(
                  child: PressScale(
                    child: OutlinedButton(onPressed: _loadingMore ? null : () => _loadMore(next!), child: Text(_loadingMore ? 'Loading…' : 'Load more')),
                  ),
                );
              }
              return Reveal(index: i, child: BookingCard(booking: items[i]));
            },
          ),
        );
      },
    );
  }
}

/// A booking at a glance: date block on the left (the thing vendors scan by), then what, who and how much.
class BookingCard extends StatelessWidget {
  const BookingCard({super.key, required this.booking});
  final BookingSummary booking;

  @override
  Widget build(BuildContext context) {
    final b = booking;
    final t = context.text;
    final tk = context.tokens;
    final deadline = b.status == 'PENDING_VENDOR_APPROVAL' ? b.respondBy : (b.status == 'AWAITING_PAYMENT' ? b.payBy : null);
    final left = timeLeft(deadline);
    final day = toIst(b.startsAt);
    final urgent = left.isNotEmpty;
    return TapCard(
      onTap: () => context.push('/bookings/${b.id}'),
      padding: const EdgeInsets.all(Space.sm),
      child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Container(
          width: 56,
          padding: const EdgeInsets.symmetric(vertical: Space.xs),
          decoration: BoxDecoration(color: urgent ? tk.waitingSoft : context.colors.primaryContainer.withValues(alpha: .55), borderRadius: Radii.rControl),
          child: Column(children: [
            Text(DateFormat('MMM').format(day), style: t.labelSmall?.copyWith(color: urgent ? tk.onWaitingSoft : context.colors.onPrimaryContainer)),
            Text('${day.day}', style: t.headlineSmall?.copyWith(fontFeatures: tabular, height: 1.15, color: urgent ? tk.onWaitingSoft : context.colors.onPrimaryContainer)),
            Text(DateFormat('EEE').format(day), style: t.labelSmall?.copyWith(color: urgent ? tk.onWaitingSoft : context.colors.onPrimaryContainer)),
          ]),
        ),
        const SizedBox(width: Space.sm),
        Expanded(
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Expanded(child: Text(b.service, style: t.titleSmall, maxLines: 2, overflow: TextOverflow.ellipsis)),
              const SizedBox(width: Space.xs),
              Flexible(child: StatusChip(b.status)),
            ]),
            const SizedBox(height: Space.xxs),
            Wrap(spacing: Space.sm, children: [
              _Meta(icon: Icons.schedule, text: fmtTime(b.startsAt)),
              if (b.guests != null) _Meta(icon: Icons.groups_2_outlined, text: '${b.guests} guests'),
            ]),
            const SizedBox(height: Space.xs),
            Row(children: [
              Expanded(child: Text('${b.customerFirstName ?? 'Customer'}  ${b.code}', style: t.bodySmall, maxLines: 1, overflow: TextOverflow.ellipsis)),
              Text(b.total.formatted, style: t.titleSmall?.copyWith(fontFeatures: tabular)),
            ]),
            if (urgent) ...[
              const SizedBox(height: Space.xs),
              Container(
                padding: const EdgeInsets.symmetric(horizontal: Space.xs, vertical: 3),
                decoration: BoxDecoration(color: left == 'overdue' ? tk.dangerSoft : tk.waitingSoft, borderRadius: BorderRadius.circular(Radii.pill)),
                child: Row(mainAxisSize: MainAxisSize.min, children: [
                  Icon(Icons.timer_outlined, size: 14, color: left == 'overdue' ? tk.danger : tk.onWaitingSoft),
                  const SizedBox(width: 4),
                  Flexible(child: Text(b.status == 'PENDING_VENDOR_APPROVAL' ? 'Respond: $left' : 'Customer pays: $left',
                      style: t.labelMedium?.copyWith(color: left == 'overdue' ? tk.onDangerSoft : tk.onWaitingSoft, fontFeatures: tabular))),
                ]),
              ),
            ],
          ]),
        ),
      ]),
    );
  }
}

class _Meta extends StatelessWidget {
  const _Meta({required this.icon, required this.text});
  final IconData icon;
  final String text;

  @override
  Widget build(BuildContext context) => Row(mainAxisSize: MainAxisSize.min, children: [
        Icon(icon, size: 14, color: context.tokens.muted),
        const SizedBox(width: 4),
        Text(text, style: context.text.bodySmall?.copyWith(fontFeatures: tabular)),
      ]);
}
