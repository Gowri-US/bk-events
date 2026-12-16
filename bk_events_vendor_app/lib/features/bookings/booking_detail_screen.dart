import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../core/api/api_exception.dart';
import '../../core/format.dart';
import '../../core/widgets/common.dart';
import 'booking_repository.dart';

/// V6: booking detail with state-driven actions (accept/reject, start, complete, offline payment, cancel).
class BookingDetailScreen extends ConsumerWidget {
  const BookingDetailScreen({super.key, required this.id});
  final String id;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final value = ref.watch(bookingDetailProvider(id));
    return Scaffold(
      appBar: AppBar(title: Text(value.value?.code ?? 'Booking', style: context.text.titleLarge?.copyWith(fontFeatures: tabular))),
      body: AsyncView(
        value: value,
        skeleton: SkeletonKind.detail,
        onRetry: () => ref.invalidate(bookingDetailProvider(id)),
        builder: (b) => RefreshIndicator(
          onRefresh: () => ref.refresh(bookingDetailProvider(id).future),
          child: ListView(padding: const EdgeInsets.fromLTRB(Space.gutter, Space.xs, Space.gutter, 120), children: [_Body(b: b)]),
        ),
      ),
      bottomNavigationBar: AnimatedSwitcher(
        duration: Motion.of(context, Motion.medium),
        transitionBuilder: (c, a) => SizeTransition(sizeFactor: CurvedAnimation(parent: a, curve: Motion.emphasized), child: c),
        child: value.value == null ? const SizedBox.shrink() : _Actions(key: ValueKey(value.value!.status), b: value.value!),
      ),
    );
  }
}

class _Body extends StatelessWidget {
  const _Body({required this.b});
  final BookingDetail b;

  @override
  Widget build(BuildContext context) {
    final t = context.text;
    final tk = context.tokens;
    final payoutEstimate = b.totals['subtotal'];
    var i = 0;
    Widget step(Widget child) => Reveal(index: i++, child: child);
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      step(Wrap(spacing: Space.xs, runSpacing: Space.xs, children: [StatusChip(b.status), if (b.paymentStatus != null) StatusChip(b.paymentStatus)])),
      if (b.canRespond && b.respondBy != null)
        step(_Banner(icon: Icons.timer_outlined, text: 'Respond within ${timeLeft(b.respondBy)}. The date is held for this customer until then.')),
      if (b.status == 'AWAITING_PAYMENT' && b.holdExpiresAt != null)
        step(_Banner(icon: Icons.payments_outlined, text: 'Accepted. The customer has ${timeLeft(b.holdExpiresAt)} to pay the advance.')),
      const SizedBox(height: Space.md),
      step(Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Text(b.service, style: t.headlineSmall),
        if (b.packageName != null) Padding(padding: const EdgeInsets.only(top: 2), child: Text(b.packageName!, style: t.bodyMedium?.copyWith(color: tk.muted))),
      ])),
      const SizedBox(height: Space.md),
      step(Card(
        child: Padding(
          padding: const EdgeInsets.all(Space.md),
          child: Column(children: [
            _Fact(icon: Icons.event_outlined, label: fmtDay(b.startsAt), value: '${fmtTime(b.startsAt)} to ${b.endsAt == null ? '—' : fmtDateTime(b.endsAt)}'),
            if (b.guests != null) _Fact(icon: Icons.groups_2_outlined, label: 'Guests', value: '${b.guests}'),
            if (b.eventName != null) _Fact(icon: Icons.celebration_outlined, label: 'Event', value: b.eventName!),
            if (b.address != null && b.address!.isNotEmpty) _Fact(icon: Icons.place_outlined, label: 'Address', value: b.address!),
            if (b.notes != null && b.notes!.isNotEmpty) _Fact(icon: Icons.sticky_note_2_outlined, label: 'Customer notes', value: b.notes!),
          ]),
        ),
      )),
      step(const SectionHeader('Customer')),
      step(Card(
        child: Padding(
          padding: const EdgeInsets.all(Space.sm),
          child: Row(children: [
            InitialsAvatar(name: b.customerName ?? 'Customer'),
            const SizedBox(width: Space.sm),
            Expanded(
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Text(b.customerName ?? 'Customer', style: t.titleSmall),
                const SizedBox(height: 2),
                b.customerPhone == null
                    ? Row(children: [
                        Icon(Icons.lock_outline, size: 14, color: tk.muted),
                        const SizedBox(width: 4),
                        Expanded(child: Text('Contact details appear once the booking is confirmed', style: t.bodySmall)),
                      ])
                    : Text(b.customerPhone!, style: t.bodyMedium?.copyWith(fontFeatures: tabular)),
              ]),
            ),
            if (b.customerPhone != null)
              IconButton.filledTonal(
                tooltip: 'Copy number',
                icon: const Icon(Icons.copy_rounded, size: 20),
                onPressed: () {
                  Clipboard.setData(ClipboardData(text: b.customerPhone!));
                  ScaffoldMessenger.of(context).showSnackBar(const SnackBar(content: Text('Number copied')));
                },
              ),
          ]),
        ),
      )),
      step(const SectionHeader('Price')),
      step(Card(
        child: Padding(
          padding: const EdgeInsets.fromLTRB(Space.md, Space.sm, Space.md, Space.md),
          child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
            for (final l in b.lines) KeyValue(l.qty == 1 ? l.name : '${l.name} × ${l.qty % 1 == 0 ? l.qty.toInt() : l.qty}', l.amount.formatted),
            const Padding(padding: EdgeInsets.symmetric(vertical: Space.xs), child: Divider()),
            if (b.totals['tax'] != null && b.totals['tax']!.amountMinor > 0) KeyValue('GST', b.totals['tax']!.formatted),
            if (b.totals['discount'] != null && b.totals['discount']!.amountMinor > 0) KeyValue('Platform coupon (you still receive full price)', '− ${b.totals['discount']!.formatted}'),
            KeyValue('Customer pays', b.totals['total']?.formatted ?? '—', bold: true),
            KeyValue('Paid so far', b.totals['paid']?.formatted ?? '—'),
            if (b.totals['refunded'] != null && b.totals['refunded']!.amountMinor > 0) KeyValue('Refunded', b.totals['refunded']!.formatted),
            const SizedBox(height: Space.xs),
            Container(
              padding: const EdgeInsets.symmetric(horizontal: Space.sm, vertical: Space.xs),
              decoration: BoxDecoration(color: b.due.amountMinor > 0 ? tk.waitingSoft : tk.successSoft, borderRadius: Radii.rSm),
              child: KeyValue('Balance due', b.due.formatted, bold: true),
            ),
            if (payoutEstimate != null) ...[
              const SizedBox(height: Space.sm),
              Text('Your earnings are the service value (${payoutEstimate.formatted}) less commission, released 48 h after the event.', style: t.bodySmall),
            ],
          ]),
        ),
      )),
      if (b.payments.isNotEmpty) ...[
        step(const SectionHeader('Payments')),
        step(Card(
          child: Column(children: [
            for (final (pi, p) in b.payments.indexed) ...[
              if (pi > 0) const Divider(indent: Space.md, endIndent: Space.md),
              ListTile(
                dense: true,
                title: Text('${humanize(p['kind'] as String?)}, ${humanize(p['method'] as String?).toLowerCase()}'),
                subtitle: Text(fmtDateTime(parseTime(p['captured_at']))),
                trailing: Column(mainAxisAlignment: MainAxisAlignment.center, crossAxisAlignment: CrossAxisAlignment.end, children: [
                  Text(Money.fromJson(p['amount'])?.formatted ?? '', style: t.titleSmall?.copyWith(fontFeatures: tabular)),
                  const SizedBox(height: 2),
                  StatusChip(p['status'] as String?),
                ]),
              ),
            ],
          ]),
        )),
      ],
      step(const SectionHeader('History')),
      step(Column(children: [
        for (final (hi, h) in b.history.reversed.indexed)
          _TimelineRow(
            first: hi == 0,
            last: hi == b.history.length - 1,
            title: '${humanize(h['to'] as String?)}, by ${humanize(h['actor'] as String?).toLowerCase()}',
            subtitle: [fmtDateTime(parseTime(h['at'])), if (h['reason'] != null) '${h['reason']}'].join('\n'),
          ),
      ])),
    ]);
  }
}

class _Fact extends StatelessWidget {
  const _Fact({required this.icon, required this.label, required this.value});
  final IconData icon;
  final String label, value;

  @override
  Widget build(BuildContext context) => Padding(
        padding: const EdgeInsets.symmetric(vertical: 6),
        child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
          IconTile(icon, size: 34),
          const SizedBox(width: Space.sm),
          Expanded(
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text(label, style: context.text.labelMedium?.copyWith(color: context.tokens.muted)),
              const SizedBox(height: 1),
              Text(value, style: context.text.bodyMedium?.copyWith(fontFeatures: tabular)),
            ]),
          ),
        ]),
      );
}

/// Vertical timeline: dot + connecting line, newest first.
class _TimelineRow extends StatelessWidget {
  const _TimelineRow({required this.first, required this.last, required this.title, required this.subtitle});
  final bool first, last;
  final String title, subtitle;

  @override
  Widget build(BuildContext context) {
    final cs = context.colors;
    final tk = context.tokens;
    return IntrinsicHeight(
      child: Row(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        SizedBox(
          width: 24,
          child: Column(children: [
            Container(width: 2, height: 6, color: first ? Colors.transparent : tk.hairline),
            Container(
              width: 12,
              height: 12,
              decoration: BoxDecoration(
                shape: BoxShape.circle,
                color: first ? cs.primary : cs.surface,
                border: Border.all(color: first ? cs.primary : tk.hairline, width: 2),
              ),
            ),
            Expanded(child: Container(width: 2, color: last ? Colors.transparent : tk.hairline)),
          ]),
        ),
        const SizedBox(width: Space.sm),
        Expanded(
          child: Padding(
            padding: const EdgeInsets.only(bottom: Space.md),
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text(title, style: context.text.titleSmall),
              const SizedBox(height: 2),
              Text(subtitle, style: context.text.bodySmall?.copyWith(fontFeatures: tabular)),
            ]),
          ),
        ),
      ]),
    );
  }
}

class _Banner extends StatelessWidget {
  const _Banner({required this.icon, required this.text});
  final IconData icon;
  final String text;
  @override
  Widget build(BuildContext context) => Padding(
        padding: const EdgeInsets.only(top: Space.sm),
        child: InfoBanner(icon: icon, text: text, tone: Tone.waiting),
      );
}

/// Sticky actions by state (docs/14 V6).
class _Actions extends ConsumerWidget {
  const _Actions({super.key, required this.b});
  final BookingDetail b;

  void _done(WidgetRef ref) {
    ref.invalidate(bookingDetailProvider(b.id));
    ref.invalidate(bookingListProvider);
  }

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final repo = ref.read(bookingRepositoryProvider);
    Widget press(Widget w) => Expanded(child: PressScale(child: w));
    final buttons = <Widget>[
      if (b.canRespond) ...[
        press(OutlinedButton(onPressed: () => _reject(context, ref), child: const Text('Reject'))),
        const SizedBox(width: Space.sm),
        press(FilledButton(onPressed: () => _accept(context, ref), child: const Text('Accept'))),
      ],
      if (b.canStart) ...[
        press(OutlinedButton(onPressed: () => _confirm(context, ref, 'Start the job?', 'Marks the booking in progress.', () => repo.start(b.id)), child: const Text('Start'))),
        const SizedBox(width: Space.sm),
      ],
      if (b.canComplete)
        press(FilledButton(
          onPressed: () => _confirm(context, ref, 'Mark completed?', 'Confirms the service was delivered. Your earnings are released 48 h after the event unless the customer raises a dispute.', () => repo.complete(b.id)),
          child: const Text('Complete'),
        )),
    ];
    final more = <PopupMenuEntry<String>>[
      if (b.canRecordOffline) const PopupMenuItem(value: 'offline', child: ListTile(leading: Icon(Icons.payments_outlined), title: Text('Record offline payment'), contentPadding: EdgeInsets.zero)),
      if (b.canCancel)
        PopupMenuItem(
          value: 'cancel',
          child: ListTile(
            leading: Icon(Icons.event_busy_outlined, color: context.colors.error),
            title: Text('Cancel booking', style: TextStyle(color: context.colors.error)),
            contentPadding: EdgeInsets.zero,
          ),
        ),
    ];
    if (buttons.isEmpty && more.isEmpty) return const SizedBox.shrink();
    return DecoratedBox(
      decoration: BoxDecoration(
        color: Theme.of(context).brightness == Brightness.dark ? context.colors.surfaceContainer : Palette.white,
        border: Border(top: BorderSide(color: context.tokens.hairline)),
      ),
      child: SafeArea(
        child: Padding(
          padding: const EdgeInsets.fromLTRB(Space.md, Space.sm, Space.md, Space.sm),
          child: Row(children: [
            ...buttons,
            if (buttons.isEmpty) const Spacer(),
            if (more.isNotEmpty) ...[
              if (buttons.isNotEmpty) const SizedBox(width: Space.xs),
              PopupMenuButton<String>(
                tooltip: 'More actions',
                position: PopupMenuPosition.over,
                itemBuilder: (_) => more,
                onSelected: (v) => v == 'offline' ? _offline(context, ref) : _cancel(context, ref),
                child: Container(
                  width: 52,
                  height: 52,
                  decoration: BoxDecoration(borderRadius: Radii.rControl, border: Border.all(color: context.tokens.hairline, width: 1.2)),
                  child: const Icon(Icons.more_horiz),
                ),
              ),
            ],
          ]),
        ),
      ),
    );
  }

  Future<void> _confirm(BuildContext context, WidgetRef ref, String title, String body, Future<void> Function() action) async {
    final ok = await showDialog<bool>(
      context: context,
      builder: (c) => AlertDialog(title: Text(title), content: Text(body), actions: [
        TextButton(onPressed: () => Navigator.pop(c, false), child: const Text('Not now')),
        FilledButton(onPressed: () => Navigator.pop(c, true), child: const Text('Yes')),
      ]),
    );
    if (ok == true && context.mounted && await runAction(context, action, success: 'Done')) _done(ref);
  }

  Future<void> _accept(BuildContext context, WidgetRef ref) async {
    final ok = await showDialog<bool>(
      context: context,
      builder: (c) => AlertDialog(
        title: const Text('Accept this booking?'),
        content: const Text('We hold the date for the customer while they pay the advance. If they don\'t pay in time, the date is released automatically.'),
        actions: [
          TextButton(onPressed: () => Navigator.pop(c, false), child: const Text('Back')),
          FilledButton(onPressed: () => Navigator.pop(c, true), child: const Text('Accept')),
        ],
      ),
    );
    if (ok != true || !context.mounted) return;
    final messenger = ScaffoldMessenger.of(context);
    final danger = context.tokens.danger;
    try {
      await ref.read(bookingRepositoryProvider).accept(b.id);
      messenger.showSnackBar(const SnackBar(content: Text('Accepted — waiting for the customer to pay')));
    } catch (e) {
      final err = ApiException.from(e);
      messenger.showSnackBar(SnackBar(
        backgroundColor: danger,
        content: Text(err.isConflict ? 'That slot is no longer free (another booking or block took it).' : err.toString()),
      ));
    }
    _done(ref);
  }

  Future<void> _reject(BuildContext context, WidgetRef ref) async {
    String reason = rejectReasons.first.$1;
    final note = TextEditingController();
    final ok = await showModalBottomSheet<bool>(
      context: context,
      isScrollControlled: true,
      builder: (c) => StatefulBuilder(
        builder: (c, set) => Padding(
          padding: EdgeInsets.fromLTRB(16, 16, 16, 16 + MediaQuery.of(c).viewInsets.bottom),
          child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.stretch, children: [
            Text('Why are you declining?', style: Theme.of(c).textTheme.titleMedium),
            RadioGroup<String>(
              groupValue: reason,
              onChanged: (v) => set(() => reason = v ?? reason),
              child: Column(children: [for (final r in rejectReasons) RadioListTile<String>(value: r.$1, title: Text(r.$2), contentPadding: EdgeInsets.zero)]),
            ),
            TextField(controller: note, maxLength: 500, decoration: const InputDecoration(labelText: 'Message to customer (optional)')),
            const SizedBox(height: 8),
            FilledButton(style: FilledButton.styleFrom(backgroundColor: Theme.of(c).colorScheme.error), onPressed: () => Navigator.pop(c, true), child: const Text('Decline request')),
          ]),
        ),
      ),
    );
    final text = note.text;
    note.dispose();
    if (ok == true && context.mounted && await runAction(context, () => ref.read(bookingRepositoryProvider).reject(b.id, reason, note: text), success: 'Request declined')) {
      _done(ref);
    }
  }

  Future<void> _cancel(BuildContext context, WidgetRef ref) async {
    final repo = ref.read(bookingRepositoryProvider);
    CancellationPreview? preview;
    if (!await runAction(context, () async => preview = await repo.cancellationPreview(b.id)) || !context.mounted) return;
    final reason = TextEditingController();
    final ok = await showDialog<bool>(
      context: context,
      builder: (c) => StatefulBuilder(
        builder: (c, set) => AlertDialog(
          title: const Text('Cancel this booking?'),
          content: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.start, children: [
            Text('The customer gets a full refund of ${rupees(preview!.refundMinor)}.'),
            if (preview!.penaltyMinor > 0) Text('A cancellation penalty of ${rupees(preview!.penaltyMinor)} will be deducted from your earnings.', style: TextStyle(color: Theme.of(c).colorScheme.error)),
            const SizedBox(height: 12),
            TextField(controller: reason, maxLength: 500, decoration: const InputDecoration(labelText: 'Reason (required)'), onChanged: (_) => set(() {})),
          ]),
          actions: [
            TextButton(onPressed: () => Navigator.pop(c, false), child: const Text('Keep booking')),
            FilledButton(
              style: FilledButton.styleFrom(backgroundColor: Theme.of(c).colorScheme.error),
              onPressed: reason.text.trim().isEmpty ? null : () => Navigator.pop(c, true),
              child: const Text('Cancel booking'),
            ),
          ],
        ),
      ),
    );
    final text = reason.text.trim();
    reason.dispose();
    if (ok == true && context.mounted && await runAction(context, () => repo.cancel(b.id, text), success: 'Booking cancelled')) _done(ref);
  }

  Future<void> _offline(BuildContext context, WidgetRef ref) async {
    final amount = TextEditingController(text: (b.due.amountMinor / 100).toStringAsFixed(b.due.amountMinor % 100 == 0 ? 0 : 2));
    final refCtl = TextEditingController();
    String method = 'CASH';
    final ok = await showModalBottomSheet<bool>(
      context: context,
      isScrollControlled: true,
      builder: (c) => StatefulBuilder(
        builder: (c, set) {
          final minor = ((double.tryParse(amount.text) ?? 0) * 100).round();
          final valid = minor > 0 && minor <= b.due.amountMinor;
          return Padding(
            padding: EdgeInsets.fromLTRB(16, 16, 16, 16 + MediaQuery.of(c).viewInsets.bottom),
            child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.stretch, children: [
              Text('Record payment received directly', style: Theme.of(c).textTheme.titleMedium),
              Text('Balance due: ${b.due.formatted}. Commission on this amount is deducted from your next payout.', style: Theme.of(c).textTheme.bodySmall),
              const SizedBox(height: 12),
              TextField(
                controller: amount,
                keyboardType: const TextInputType.numberWithOptions(decimal: true),
                decoration: InputDecoration(labelText: 'Amount (₹)', errorText: amount.text.isNotEmpty && !valid ? 'Up to ${b.due.formatted}' : null),
                onChanged: (_) => set(() {}),
              ),
              const SizedBox(height: 8),
              DropdownButtonFormField<String>(
                initialValue: method,
                decoration: const InputDecoration(labelText: 'Method'),
                items: [for (final m in ['CASH', 'UPI', 'BANK_TRANSFER', 'CHEQUE', 'OTHER']) DropdownMenuItem(value: m, child: Text(humanize(m)))],
                onChanged: (v) => set(() => method = v ?? method),
              ),
              const SizedBox(height: 8),
              TextField(controller: refCtl, maxLength: 80, decoration: const InputDecoration(labelText: 'Reference (UPI/cheque no., optional)')),
              FilledButton(onPressed: valid ? () => Navigator.pop(c, true) : null, child: const Text('Record payment')),
            ]),
          );
        },
      ),
    );
    final minor = ((double.tryParse(amount.text) ?? 0) * 100).round();
    final reference = refCtl.text;
    amount.dispose();
    refCtl.dispose();
    if (ok == true && context.mounted &&
        await runAction(context, () => ref.read(bookingRepositoryProvider).recordOffline(b.id, amountMinor: minor, method: method, reference: reference), success: 'Payment recorded')) {
      _done(ref);
    }
  }
}
