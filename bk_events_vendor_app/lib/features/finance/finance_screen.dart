import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../core/format.dart';
import '../../core/widgets/common.dart';
import 'finance_repository.dart';

/// V13/V14: balances, request payout, ledger and payout history.
class FinanceScreen extends ConsumerWidget {
  const FinanceScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) => DefaultTabController(
        length: 2,
        child: Scaffold(
          appBar: AppBar(title: const Text('Earnings')),
          body: Column(children: [
            const _SummaryPanel(),
            Padding(
              padding: const EdgeInsets.fromLTRB(Space.md, Space.xs, Space.md, Space.xxs),
              child: Container(
                padding: const EdgeInsets.all(4),
                decoration: BoxDecoration(color: context.colors.surfaceContainerHigh, borderRadius: BorderRadius.circular(Radii.pill)),
                child: const TabBar(tabs: [Tab(height: 36, text: 'Activity'), Tab(height: 36, text: 'Payouts')]),
              ),
            ),
            const Expanded(child: TabBarView(children: [_LedgerList(), _PayoutList()])),
          ]),
        ),
      );
}

class _SummaryPanel extends ConsumerWidget {
  const _SummaryPanel();

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final s = ref.watch(financeSummaryProvider);
    final t = context.text;
    final soft = Colors.white.withValues(alpha: .74);
    return Padding(
      padding: const EdgeInsets.fromLTRB(Space.md, Space.xs, Space.md, Space.xs),
      child: AsyncView(
        value: s,
        skeleton: SkeletonKind.compact,
        onRetry: () => ref.invalidate(financeSummaryProvider),
        builder: (f) => HeroPanel(
          padding: const EdgeInsets.all(Space.lg),
          child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
            Text('Available to withdraw', style: t.bodyMedium?.copyWith(color: soft)),
            const SizedBox(height: Space.xxs),
            Text(f.availableNow.formatted, style: t.displaySmall?.copyWith(color: Colors.white, fontFeatures: tabular)),
            const SizedBox(height: Space.md),
            Row(children: [
              Expanded(child: _Mini('Releasing soon', f.pendingRelease.formatted)),
              Expanded(child: _Mini('In payout', f.inPayout.formatted)),
              Expanded(child: _Mini('Paid out', f.paidOut.formatted)),
            ]),
            const SizedBox(height: Space.md),
            if (f.payoutBlocker != null)
              Padding(
                padding: const EdgeInsets.only(bottom: Space.sm),
                child: Row(children: [
                  Icon(Icons.info_outline, size: 16, color: soft),
                  const SizedBox(width: 6),
                  Expanded(child: Text(f.payoutBlocker!, style: t.bodySmall?.copyWith(color: soft))),
                ]),
              ),
            Row(children: [
              Expanded(
                child: PressScale(
                  enabled: f.payoutBlocker == null,
                  child: FilledButton.icon(
                    style: FilledButton.styleFrom(
                      backgroundColor: Colors.white,
                      foregroundColor: context.tokens.heroEnd,
                      disabledBackgroundColor: Colors.white.withValues(alpha: .18),
                      disabledForegroundColor: Colors.white.withValues(alpha: .6),
                      minimumSize: const Size(0, 46),
                    ),
                    icon: const Icon(Icons.account_balance, size: 20),
                    label: const Text('Request payout'),
                    onPressed: f.payoutBlocker != null ? null : () => _request(context, ref, f),
                  ),
                ),
              ),
              const SizedBox(width: Space.xs),
              TextButton(
                style: TextButton.styleFrom(foregroundColor: Colors.white),
                onPressed: () => _breakdown(context, f),
                child: const Text('How this adds up'),
              ),
            ]),
          ]),
        ),
      ),
    );
  }

  void _breakdown(BuildContext context, FinanceSummary f) => showModalBottomSheet<void>(
        context: context,
        builder: (c) => SafeArea(
          child: Padding(
            padding: const EdgeInsets.fromLTRB(Space.gutter, 0, Space.gutter, Space.lg),
            child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.stretch, children: [
              Text('How this adds up', style: c.text.titleLarge),
              const SizedBox(height: Space.sm),
              KeyValue('Earned (service value)', f.earned.formatted),
              KeyValue('Commission, GST & taxes', '− ${f.deductions.formatted}'),
              if (f.refunds.amountMinor != 0) KeyValue('Refunds', '− ${f.refunds.formatted}'),
              if (f.penalties.amountMinor != 0) KeyValue('Penalties', '− ${f.penalties.formatted}'),
              KeyValue('Paid out', '− ${f.paidOut.formatted}'),
              const Divider(),
              KeyValue('Balance', f.balance.formatted, bold: true),
              const SizedBox(height: Space.sm),
              Text('Earnings are released 48 hours after the event, unless the customer raises a dispute.', style: c.text.bodySmall),
            ]),
          ),
        ),
      );

  Future<void> _request(BuildContext context, WidgetRef ref, FinanceSummary f) async {
    final ok = await showDialog<bool>(
      context: context,
      builder: (c) => AlertDialog(
        icon: Icon(Icons.account_balance_outlined, color: c.colors.primary),
        title: const Text('Request payout'),
        content: Text('${f.availableNow.formatted} will be sent to your bank account ending ${f.bankLast4}. Payouts are usually processed within 1–2 working days.'),
        actions: [
          TextButton(onPressed: () => Navigator.pop(c, false), child: const Text('Cancel')),
          FilledButton(onPressed: () => Navigator.pop(c, true), child: const Text('Request')),
        ],
      ),
    );
    if (ok == true && context.mounted) await runAction(context, () => requestPayout(ref), success: 'Payout requested');
  }
}

class _Mini extends StatelessWidget {
  const _Mini(this.label, this.value);
  final String label, value;
  @override
  Widget build(BuildContext context) => Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Text(label, style: context.text.bodySmall?.copyWith(color: Colors.white.withValues(alpha: .7))),
        const SizedBox(height: 2),
        Text(value, style: context.text.titleSmall?.copyWith(color: Colors.white, fontFeatures: tabular)),
      ]);
}

class _LedgerList extends ConsumerWidget {
  const _LedgerList();

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final rows = ref.watch(ledgerProvider);
    return RefreshIndicator(
      onRefresh: () async {
        ref.invalidate(financeSummaryProvider);
        ref.invalidate(ledgerProvider);
        await ref.read(ledgerProvider.future);
      },
      child: AsyncView(
        value: rows,
        skeleton: SkeletonKind.list,
        skeletonCount: 5,
        onRetry: () => ref.invalidate(ledgerProvider),
        builder: (list) => list.isEmpty
            ? ListView(children: const [
                SizedBox(height: 40),
                EmptyState(icon: Icons.receipt_long_outlined, title: 'No earnings yet', text: 'They appear here once customers pay.'),
              ])
            : ListView.separated(
                padding: const EdgeInsets.symmetric(vertical: Space.xs),
                itemCount: list.length,
                separatorBuilder: (_, _) => const Divider(height: 1, indent: 68),
                itemBuilder: (_, i) {
                  final r = list[i];
                  final neg = r.amount.amountMinor < 0;
                  final pending = r.releasesAt != null && r.releasesAt!.isAfter(DateTime.now()) && !neg;
                  final tk = context.tokens;
                  return Reveal(
                    index: i,
                    child: ListTile(
                      leading: IconTile(neg ? Icons.south_west : (pending ? Icons.schedule : Icons.north_east), tone: neg ? Tone.danger : (pending ? Tone.waiting : Tone.success)),
                      title: Text(humanize(r.type)),
                      subtitle: Text(
                        [if (r.bookingCode != null) r.bookingCode!, fmtDate(r.at), if (pending) 'releases ${fmtDate(r.releasesAt)}'].join('  '),
                        style: context.text.bodySmall?.copyWith(fontFeatures: tabular),
                      ),
                      trailing: Text(
                        r.amount.formatted,
                        style: context.text.titleSmall?.copyWith(color: neg ? tk.danger : tk.success, fontFeatures: tabular),
                      ),
                    ),
                  );
                },
              ),
      ),
    );
  }
}

class _PayoutList extends ConsumerWidget {
  const _PayoutList();

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final rows = ref.watch(payoutsProvider);
    return RefreshIndicator(
      onRefresh: () => ref.refresh(payoutsProvider.future),
      child: AsyncView(
        value: rows,
        skeleton: SkeletonKind.list,
        skeletonCount: 5,
        onRetry: () => ref.invalidate(payoutsProvider),
        builder: (list) => list.isEmpty
            ? ListView(children: const [
                SizedBox(height: 40),
                EmptyState(icon: Icons.account_balance_outlined, title: 'No payouts yet', text: 'Request a payout once you have money available to withdraw.'),
              ])
            : ListView.separated(
                padding: const EdgeInsets.symmetric(vertical: Space.xs),
                itemCount: list.length,
                separatorBuilder: (_, _) => const Divider(height: 1, indent: 68),
                itemBuilder: (_, i) {
                  final p = list[i];
                  return Reveal(
                    index: i,
                    child: ListTile(
                      leading: const IconTile(Icons.account_balance_outlined),
                      title: Text(p.amount.formatted, style: context.text.titleSmall?.copyWith(fontFeatures: tabular)),
                      subtitle: Text([
                        'Requested ${fmtDate(p.requestedAt)}',
                        if (p.paidAt != null) 'paid ${fmtDate(p.paidAt)}',
                        if (p.utr != null) 'UTR ${p.utr}',
                        if (p.note != null) p.note!,
                      ].join(', ')),
                      trailing: StatusChip(p.status),
                    ),
                  );
                },
              ),
      ),
    );
  }
}
