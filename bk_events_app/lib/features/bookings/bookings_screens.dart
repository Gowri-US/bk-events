import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:url_launcher/url_launcher.dart';

import '../../core/format.dart';
import '../../core/widgets/common.dart';
import '../payments/payment_service.dart';
import 'bookings_repository.dart';

/// C18: bookings by group with infinite scroll.
class BookingsScreen extends StatelessWidget {
  const BookingsScreen({super.key});
  @override
  Widget build(BuildContext context) => DefaultTabController(
        length: bookingTabs.length,
        child: Scaffold(
          appBar: AppBar(
            title: const Text('My bookings'),
            bottom: PreferredSize(
              preferredSize: const Size.fromHeight(52),
              child: Padding(
                padding: const EdgeInsets.fromLTRB(Space.xs, 0, Space.xs, Space.xs),
                child: TabBar(isScrollable: true, tabAlignment: TabAlignment.start, tabs: [for (final t in bookingTabs) Tab(height: 40, text: t.$1)]),
              ),
            ),
          ),
          body: TabBarView(children: [for (final t in bookingTabs) _BookingList(group: t.$2)]),
        ),
      );
}

class _BookingList extends ConsumerStatefulWidget {
  const _BookingList({required this.group});
  final String group;
  @override
  ConsumerState<_BookingList> createState() => _BookingListState();
}

class _BookingListState extends ConsumerState<_BookingList> with AutomaticKeepAliveClientMixin {
  final _items = <BookingListItem>[];
  String? _next;
  bool _loading = true, _more = false;
  Object? _error;

  @override
  bool get wantKeepAlive => true;

  @override
  void initState() {
    super.initState();
    _load(reset: true);
  }

  Future<void> _load({bool reset = false}) async {
    setState(() {
      if (reset) {
        _loading = true;
        _error = null;
      } else {
        _more = true;
      }
    });
    try {
      final r = await ref.read(bookingsRepositoryProvider).list(widget.group, cursor: reset ? null : _next);
      if (!mounted) return;
      setState(() {
        if (reset) _items.clear();
        _items.addAll(r.items);
        _next = r.next;
      });
    } catch (e) {
      if (mounted) setState(() => _error = e);
    } finally {
      if (mounted) setState(() => (_loading = false, _more = false));
    }
  }

  @override
  Widget build(BuildContext context) {
    super.build(context);
    if (_loading) return const SingleChildScrollView(physics: NeverScrollableScrollPhysics(), child: SkeletonView(count: 5));
    if (_error != null && _items.isEmpty) return ErrorPanel(error: _error!, onRetry: () => _load(reset: true));
    if (_items.isEmpty) {
      return RefreshIndicator(
        onRefresh: () => _load(reset: true),
        child: ListView(children: [
          const SizedBox(height: 60),
          EmptyState(
            icon: Icons.event_available_outlined,
            tone: widget.group == 'cancelled' ? Tone.neutral : Tone.brand,
            title: switch (widget.group) { 'requests' => 'No pending requests', 'past' => 'No past bookings', 'cancelled' => 'Nothing cancelled', _ => 'No upcoming bookings' },
            message: widget.group == 'upcoming' ? 'Find a venue, caterer or photographer for your event.' : null,
            action: widget.group == 'upcoming' ? FilledButton(onPressed: () => context.go('/search'), child: const Text('Explore services')) : null,
          ),
        ]),
      );
    }
    return RefreshIndicator(
      onRefresh: () => _load(reset: true),
      child: ListView.separated(
        padding: const EdgeInsets.fromLTRB(Space.gutter, Space.sm, Space.gutter, Space.xl),
        itemCount: _items.length + (_next != null ? 1 : 0),
        separatorBuilder: (_, _) => const SizedBox(height: Space.sm),
        itemBuilder: (_, i) {
          if (i == _items.length) {
            return _more ? const SkeletonView(count: 1) : Center(child: TextButton(onPressed: _load, child: const Text('Load more')));
          }
          final b = _items[i];
          final deadline = b.status == 'AWAITING_PAYMENT' ? b.payBy : (b.status == 'PENDING_VENDOR_APPROVAL' ? b.respondBy : null);
          final tk = context.tokens;
          final t = context.text;
          return Reveal(
            index: i,
            child: TapCard(
              padding: const EdgeInsets.all(Space.sm),
              onTap: () async {
                await context.push('/booking/${b.id}');
                _load(reset: true);
              },
              child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
                SizedBox(width: 76, height: 76, child: NetImage(b.thumb, radius: Radii.control)),
                const SizedBox(width: Space.sm),
                Expanded(
                  child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                    Text(b.service, maxLines: 1, overflow: TextOverflow.ellipsis, style: t.titleMedium),
                    Text('${b.vendor} · ${b.code}', maxLines: 1, overflow: TextOverflow.ellipsis, style: t.bodySmall),
                    const SizedBox(height: Space.xxs),
                    Row(children: [
                      Icon(Icons.event_rounded, size: 14, color: tk.muted),
                      const SizedBox(width: 4),
                      Flexible(child: Text(fmtDateTime(b.startsAt), maxLines: 1, overflow: TextOverflow.ellipsis, style: t.bodyMedium?.copyWith(fontWeight: FontWeight.w500))),
                    ]),
                    const SizedBox(height: Space.xs),
                    Row(children: [
                      Flexible(child: StatusChip(b.status)),
                      if (b.amountDue.amountMinor > 0 && b.status != 'CANCELLED') ...[
                        const SizedBox(width: Space.xs),
                        const Spacer(),
                        Text('Due ${b.amountDue.formatted}', style: t.labelLarge?.copyWith(color: context.colors.primary, fontWeight: FontWeight.w700, fontFeatures: tabular)),
                      ],
                    ]),
                    if (deadline != null)
                      Padding(
                        padding: const EdgeInsets.only(top: Space.xs),
                        child: Row(children: [
                          Icon(Icons.timer_outlined, size: 14, color: tk.waiting),
                          const SizedBox(width: 4),
                          Expanded(
                            child: Text(b.status == 'AWAITING_PAYMENT' ? 'Pay within ${timeLeft(deadline)}' : 'Vendor replies within ${timeLeft(deadline)}',
                                maxLines: 1, overflow: TextOverflow.ellipsis, style: t.bodySmall?.copyWith(color: tk.onWaitingSoft, fontFeatures: tabular)),
                          ),
                        ]),
                      ),
                  ]),
                ),
              ]),
            ),
          );
        },
      ),
    );
  }
}

Future<void> openSignedUrl(BuildContext context, Future<String> Function() getUrl) async {
  await runAction(context, () async {
    final url = await getUrl();
    if (!await launchUrl(Uri.parse(url), mode: LaunchMode.externalApplication)) throw Exception('Could not open the document');
  });
}

/// C18a: booking detail with pay / cancel / refunds / invoices / review / dispute.
class BookingDetailScreen extends ConsumerWidget {
  const BookingDetailScreen({super.key, required this.id});
  final String id;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final v = ref.watch(bookingDetailProvider(id));
    return Scaffold(
      appBar: AppBar(title: Text(v.value?.code ?? 'Booking')),
      body: RefreshIndicator(
        onRefresh: () async {
          ref.invalidate(bookingDetailProvider(id));
          ref.invalidate(bookingRefundsProvider(id));
          ref.invalidate(bookingInvoicesProvider(id));
          await ref.read(bookingDetailProvider(id).future);
        },
        child: AsyncView(value: v, onRetry: () => ref.invalidate(bookingDetailProvider(id)), skeleton: SkeletonKind.detail, builder: (b) => _Body(b: b)),
      ),
      bottomNavigationBar: v.value == null ? null : _Actions(b: v.value!),
    );
  }
}

class _Body extends ConsumerWidget {
  const _Body({required this.b});
  final BookingDetail b;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final t = context.text;
    final tk = context.tokens;
    final cs = context.colors;
    var n = 0;
    Widget reveal(Widget child) => Reveal(index: n++, child: child);
    final refunds = ref.watch(bookingRefundsProvider(b.id)).value ?? const <Refund>[];
    final invoices = ref.watch(bookingInvoicesProvider(b.id)).value ?? const <InvoiceItem>[];
    final (headline, sub) = switch (b.status) {
      'PENDING_VENDOR_APPROVAL' => ('Waiting for the vendor', b.respondBy == null ? 'We will notify you when they respond.' : 'They respond within ${timeLeft(b.respondBy)}.'),
      'AWAITING_PAYMENT' => ('Pay to confirm', b.holdExpiresAt == null ? 'Your date is held while you pay.' : 'Your date is held for ${timeLeft(b.holdExpiresAt)}.'),
      'CONFIRMED' => ('You are booked!', b.due.amountMinor == 0 ? 'Fully paid.' : b.onlinePayment ? 'Balance ${b.due.formatted} due before the event.' : 'Pay ${b.due.formatted} to the vendor directly.'),
      'IN_PROGRESS' => ('Happening now', 'Enjoy your event!'),
      'COMPLETED' => ('Completed', 'Tell others how it went.'),
      'CANCELLED' => ('Cancelled', 'Any refund is shown below.'),
      'REJECTED' => ('Vendor declined', 'Try another option for your date.'),
      'EXPIRED' => ('Expired', 'The request or payment window ended.'),
      'DISPUTED' => ('Under review', 'Our team is looking into your issue.'),
      _ => (StatusChip.friendly(b.status), ''),
    };
    final celebrate = b.status == 'CONFIRMED' || b.status == 'COMPLETED' || b.status == 'IN_PROGRESS';
    return ListView(padding: const EdgeInsets.fromLTRB(Space.gutter, Space.sm, Space.gutter, Space.xxxl), children: [
      reveal(HeroPanel(
        padding: const EdgeInsets.all(Space.lg),
        motifColor: celebrate ? tk.celebrate : null,
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Row(children: [
            Container(
              padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 3),
              decoration: BoxDecoration(color: Colors.white.withValues(alpha: .16), borderRadius: BorderRadius.circular(Radii.pill)),
              child: Text('Booking ${b.code}', style: t.labelMedium?.copyWith(color: tk.onHero, fontFeatures: tabular)),
            ),
          ]),
          const SizedBox(height: Space.sm),
          Text(headline, style: t.headlineSmall?.copyWith(color: tk.onHero)),
          if (sub.isNotEmpty) Padding(padding: const EdgeInsets.only(top: 2), child: Text(sub, style: t.bodyMedium?.copyWith(color: tk.onHero.withValues(alpha: .82), fontFeatures: tabular))),
          const SizedBox(height: Space.sm),
        ]),
      )),
      const SizedBox(height: Space.sm),
      reveal(TapCard(
        padding: const EdgeInsets.all(Space.sm),
        onTap: () => context.push('/service/${b.serviceId}'),
        child: Row(children: [
          SizedBox(width: 52, height: 52, child: NetImage(b.vendorLogo, radius: Radii.control)),
          const SizedBox(width: Space.sm),
          Expanded(
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text(b.service, maxLines: 2, overflow: TextOverflow.ellipsis, style: t.titleSmall),
              Text([b.vendorName, if (b.vendorPhone != null) b.vendorPhone!].join(' · '), maxLines: 1, overflow: TextOverflow.ellipsis, style: t.bodySmall),
            ]),
          ),
          Icon(Icons.chevron_right_rounded, color: tk.muted),
        ]),
      )),
      const SizedBox(height: Space.sm),
      reveal(Card(
        child: Padding(
          padding: const EdgeInsets.all(Space.md),
          child: Column(children: [
            KeyValue('When', '${fmtDateTime(b.startsAt)}\nto ${fmtDateTime(b.endsAt)}'),
            if (b.packageName != null) KeyValue('Package', b.packageName!),
            if (b.guests != null) KeyValue('Guests', '${b.guests}'),
            if (b.eventName != null) KeyValue('Event', b.eventName!),
            if (b.notes != null && b.notes!.isNotEmpty) KeyValue('Your notes', b.notes!),
          ]),
        ),
      )),
      const SizedBox(height: Space.sm),
      reveal(Card(
        child: Padding(
          padding: const EdgeInsets.all(Space.md),
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Text('Payment', style: t.titleMedium),
            const SizedBox(height: Space.xs),
            for (final l in b.lines.where((l) => l.type != 'FEE' && l.type != 'DISCOUNT')) KeyValue(l.name, l.amount.formatted),
            if ((b.totals['tax']?.amountMinor ?? 0) > 0) KeyValue('GST', b.totals['tax']!.formatted),
            if ((b.totals['fee']?.amountMinor ?? 0) > 0) KeyValue('Convenience fee', b.totals['fee']!.formatted),
            if ((b.totals['discount']?.amountMinor ?? 0) > 0) KeyValue('Discount', '− ${b.totals['discount']!.formatted}', color: tk.success),
            const Divider(height: Space.xl),
            KeyValue('Total', b.totals['total']?.formatted ?? '—', bold: true),
            KeyValue('Paid', b.totals['paid']?.formatted ?? '₹0'),
            if ((b.totals['refunded']?.amountMinor ?? 0) > 0) KeyValue('Refunded', b.totals['refunded']!.formatted, color: tk.success),
            if (b.status != 'CANCELLED' && b.due.amountMinor > 0) KeyValue('Due', b.due.formatted, bold: true, color: cs.primary),
          ]),
        ),
      )),
      if (b.payments.isNotEmpty) ...[
        const SectionHeader('Transactions', padding: _sectionPad),
        Card(
          child: Column(children: [
            for (final p in b.payments)
              ListTile(
                leading: IconTile(Icons.payments_outlined, tone: p.status == 'CAPTURED' ? Tone.success : Tone.neutral),
                title: Text('${humanize(p.kind)} · ${p.amount.formatted}'),
                subtitle: Text([humanize(p.method), if (p.capturedAt != null) fmtDateTime(p.capturedAt)].join(' · ')),
                trailing: p.status == 'CAPTURED'
                    ? IconButton(tooltip: 'Receipt', icon: const Icon(Icons.receipt_long_outlined), onPressed: () => openSignedUrl(context, () => ref.read(paymentServiceProvider).receiptUrl(p.id)))
                    : StatusChip(p.status),
              ),
          ]),
        ),
      ],
      if (refunds.isNotEmpty) ...[
        const SectionHeader('Refunds', padding: _sectionPad),
        Card(
          child: Column(children: [
            for (final r in refunds)
              ListTile(
                leading: const IconTile(Icons.currency_rupee_rounded, tone: Tone.success),
                title: Text(r.amount.formatted),
                subtitle: Text(r.processedAt != null ? 'Refunded ${fmtDate(r.processedAt)} — 5–7 working days to reach your account' : 'Started ${fmtDate(r.createdAt)}'),
                trailing: StatusChip(r.status),
              ),
          ]),
        ),
      ],
      if (invoices.isNotEmpty) ...[
        const SectionHeader('Invoices', padding: _sectionPad),
        Card(
          child: Column(children: [
            for (final inv in invoices)
              ListTile(
                leading: const IconTile(Icons.description_outlined, tone: Tone.info),
                title: Text(inv.title.isEmpty ? humanize(inv.kind) : inv.title),
                subtitle: Text('${inv.number}${inv.total != null ? ' · ${inv.total!.formatted}' : ''}'),
                trailing: const Icon(Icons.download_rounded),
                onTap: () => openSignedUrl(context, () => ref.read(bookingsRepositoryProvider).invoicePdf(inv.id)),
              ),
          ]),
        ),
      ],
      const SectionHeader('Timeline', padding: _sectionPad),
      Card(
        child: Padding(
          padding: const EdgeInsets.fromLTRB(Space.md, Space.sm, Space.md, Space.sm),
          child: Column(children: [
            for (final (i, h) in b.history.reversed.indexed)
              _TimelineRow(
                title: StatusChip.friendly(h.to),
                subtitle: [fmtDateTime(h.at), if (h.reason != null) h.reason!].join(' · '),
                tone: StatusChip.toneOf(h.to),
                first: i == 0,
                last: i == b.history.length - 1,
              ),
          ]),
        ),
      ),
    ]);
  }
}

const _sectionPad = EdgeInsets.fromLTRB(Space.xxs, Space.xl, 0, Space.xs);

/// One step on the booking timeline: a dot on a connecting rail; the newest step is emphasised.
class _TimelineRow extends StatelessWidget {
  const _TimelineRow({required this.title, required this.subtitle, required this.tone, required this.first, required this.last});
  final String title, subtitle;
  final Tone tone;
  final bool first, last;

  @override
  Widget build(BuildContext context) {
    final tk = context.tokens;
    return IntrinsicHeight(
      child: Row(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        SizedBox(
          width: 22,
          child: Column(children: [
            Container(width: 2, height: 4, color: first ? Colors.transparent : tk.hairline),
            first && tone == Tone.waiting
                ? PulseDot(color: tone.accent(context), size: 9)
                : SizedBox.square(dimension: 21.6, child: Center(child: Container(width: 9, height: 9, decoration: BoxDecoration(shape: BoxShape.circle, color: tone.accent(context).withValues(alpha: first ? 1 : .5))))),
            Expanded(child: Container(width: 2, color: last ? Colors.transparent : tk.hairline)),
          ]),
        ),
        const SizedBox(width: Space.sm),
        Expanded(
          child: Padding(
            padding: const EdgeInsets.only(top: 6, bottom: Space.sm),
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text(title, style: first ? context.text.titleSmall : context.text.bodyMedium),
              Text(subtitle, style: context.text.bodySmall),
            ]),
          ),
        ),
      ]),
    );
  }
}

class _Actions extends ConsumerWidget {
  const _Actions({required this.b});
  final BookingDetail b;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final primary = b.awaitingPayment
        ? FilledButton.icon(icon: const Icon(Icons.lock_rounded, size: 18), onPressed: () => context.push('/pay/${b.id}'), label: const Text('Pay now'))
        : b.canPayBalance
            ? FilledButton(onPressed: () => context.push('/pay/${b.id}'), child: Text('Pay balance ${b.due.formatted}', maxLines: 1, overflow: TextOverflow.ellipsis))
            : b.canReview
                ? FilledButton(onPressed: () => context.push('/booking/${b.id}/review?title=${Uri.encodeComponent(b.service)}'), child: const Text('Write a review'))
                : null;
    final more = <PopupMenuEntry<String>>[
      const PopupMenuItem(value: 'chat', child: ListTile(leading: Icon(Icons.chat_bubble_outline_rounded), title: Text('Message vendor'))),
      if (b.canCancel) const PopupMenuItem(value: 'cancel', child: ListTile(leading: Icon(Icons.event_busy_outlined), title: Text('Cancel booking'))),
      if (b.canDispute) const PopupMenuItem(value: 'dispute', child: ListTile(leading: Icon(Icons.report_outlined), title: Text('Report a problem'))),
      const PopupMenuItem(value: 'help', child: ListTile(leading: Icon(Icons.support_agent_rounded), title: Text('Get help'))),
    ];
    return StickyCta(
      leading: PopupMenuButton<String>(
        tooltip: 'More actions',
        itemBuilder: (_) => more,
        onSelected: (v) => switch (v) {
          'cancel' => _cancel(context, ref),
          'chat' => context.push('/chat/start?vendor_id=${b.vendorId}&service_id=${b.serviceId}&name=${Uri.encodeComponent(b.vendorName)}'),
          'dispute' => context.push('/booking/${b.id}/dispute?code=${b.code}'),
          _ => context.push('/support/new?booking_id=${b.id}&code=${b.code}'),
        },
        child: Container(
          height: 52,
          decoration: BoxDecoration(borderRadius: Radii.rControl, border: Border.all(color: context.tokens.hairline, width: 1.2)),
          child: const Row(mainAxisAlignment: MainAxisAlignment.center, children: [Icon(Icons.more_horiz_rounded), SizedBox(width: 6), Text('More')]),
        ),
      ),
      child: primary ?? OutlinedButton(onPressed: () => context.push('/support/new?booking_id=${b.id}&code=${b.code}'), child: const Text('Get help')),
    );
  }

  Future<void> _cancel(BuildContext context, WidgetRef ref) async {
    final repo = ref.read(bookingsRepositoryProvider);
    CancellationPreview? p;
    if (!await runAction(context, () async => p = await repo.cancellationPreview(b.id)) || !context.mounted) return;
    final reason = TextEditingController();
    final ok = await showDialog<bool>(
      context: context,
      builder: (c) => AlertDialog(
        title: const Text('Cancel this booking?'),
        content: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.start, children: [
          if (p!.paidMinor == 0)
            const Text('Nothing has been paid, so there is nothing to refund.')
          else ...[
            Text('Refund: ${rupees(p!.refundMinor)}${p!.refundPct != null ? ' (${p!.refundPct}% per policy)' : ''}', style: Theme.of(c).textTheme.titleMedium?.copyWith(fontFeatures: tabular)),
            if (p!.nonRefundableFeeMinor > 0) Text('The convenience fee of ${rupees(p!.nonRefundableFeeMinor)} is not refundable.'),
            if (p!.daysBefore != null) Text('${p!.daysBefore} days before the event.'),
          ],
          const SizedBox(height: 12),
          TextField(controller: reason, maxLength: 500, decoration: const InputDecoration(labelText: 'Reason (optional)')),
        ]),
        actions: [
          TextButton(onPressed: () => Navigator.pop(c, false), child: const Text('Keep booking')),
          FilledButton(style: FilledButton.styleFrom(backgroundColor: c.tokens.danger, foregroundColor: Colors.white), onPressed: () => Navigator.pop(c, true), child: const Text('Cancel booking')),
        ],
      ),
    );
    final text = reason.text;
    reason.dispose();
    if (ok == true && context.mounted && await runAction(context, () => repo.cancel(b.id, text), success: 'Booking cancelled')) {
      ref.invalidate(bookingDetailProvider(b.id));
      ref.invalidate(bookingRefundsProvider(b.id));
    }
  }
}
