import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:intl/intl.dart';

import '../../core/format.dart';
import '../../core/providers.dart';
import '../../core/widgets/common.dart';
import '../listings/listing_repository.dart';
import 'rfq_repository.dart';

/// V17: incoming quote requests (custom / quote-only services).
class RfqInboxScreen extends StatelessWidget {
  const RfqInboxScreen({super.key});

  @override
  Widget build(BuildContext context) => DefaultTabController(
    length: rfqTabs.length,
    child: Scaffold(
      appBar: AppBar(
        title: const Text('Quote requests'),
        bottom: PreferredSize(
          preferredSize: const Size.fromHeight(52),
          child: Padding(
            padding: const EdgeInsets.only(bottom: Space.xs),
            child: TabBar(
              isScrollable: true,
              tabAlignment: TabAlignment.start,
              padding: const EdgeInsets.symmetric(horizontal: Space.sm),
              tabs: [for (final t in rfqTabs) Tab(height: 38, text: t.$1)],
            ),
          ),
        ),
      ),
      body: TabBarView(children: [for (final t in rfqTabs) _RfqList(status: t.$2)]),
    ),
  );
}

class _RfqList extends ConsumerWidget {
  const _RfqList({required this.status});
  final String status;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final list = ref.watch(rfqListProvider(status));
    return RefreshIndicator(
      onRefresh: () async {
        ref.invalidate(rfqListProvider(status));
        await ref.read(rfqListProvider(status).future);
      },
      child: AsyncView(
        value: list,
        onRetry: () => ref.invalidate(rfqListProvider(status)),
        builder: (items) => items.isEmpty
            ? ListView(
                children: [
                  const SizedBox(height: 80),
                  EmptyState(
                    icon: Icons.request_quote_outlined,
                    title: status == 'NEW' ? 'No new quote requests' : null,
                    text: status == 'NEW' ? 'Customers send these for custom services.' : 'Nothing here',
                  ),
                ],
              )
            : ListView.separated(
                padding: const EdgeInsets.fromLTRB(Space.md, Space.sm, Space.md, Space.xl),
                itemCount: items.length,
                separatorBuilder: (_, _) => const SizedBox(height: Space.sm),
                itemBuilder: (_, i) {
                  final r = items[i];
                  return Reveal(
                    index: i,
                    child: PressScale(
                      scale: .985,
                      child: Card(
                        child: ListTile(
                          contentPadding: const EdgeInsets.symmetric(horizontal: Space.md, vertical: Space.xxs),
                          leading: const IconTile(Icons.request_quote_outlined),
                          title: Text(r.category),
                          subtitle: Text(
                            [_day(r.neededOn), r.customer, if (r.budget != null) 'budget ${r.budget!.formatted}', r.briefPreview].join(', '),
                            maxLines: 2,
                            overflow: TextOverflow.ellipsis,
                          ),
                          trailing: Column(
                            mainAxisAlignment: MainAxisAlignment.center,
                            crossAxisAlignment: CrossAxisAlignment.end,
                            children: [
                              StatusChip(r.status == 'OPEN' ? (r.myStatus == 'SENT' ? 'NEW' : r.myStatus) : r.status),
                              if (r.status == 'OPEN')
                                Padding(
                                  padding: const EdgeInsets.only(top: 4),
                                  child: Text(
                                    timeLeft(r.expiresAt),
                                    style: context.text.labelSmall?.copyWith(color: context.tokens.onWaitingSoft, fontFeatures: tabular),
                                  ),
                                ),
                            ],
                          ),
                          onTap: () => context.push('/rfqs/${r.id}'),
                        ),
                      ),
                    ),
                  );
                },
              ),
      ),
    );
  }
}

String _day(String ymdStr) => DateFormat('EEE, d MMM yyyy').format(DateTime.parse(ymdStr));

class RfqDetailScreen extends ConsumerWidget {
  const RfqDetailScreen({super.key, required this.id});
  final String id;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final value = ref.watch(rfqDetailProvider(id));
    return Scaffold(
      appBar: AppBar(title: const Text('Quote request')),

      body: AsyncView(
        value: value,
        onRetry: () => ref.invalidate(rfqDetailProvider(id)),
        skeleton: SkeletonKind.detail,
        builder: (r) => ListView(
          padding: const EdgeInsets.fromLTRB(Space.gutter, Space.xs, Space.gutter, 120),
          children: [
            Row(
              children: [
                Expanded(child: Text(r.category, style: context.text.headlineSmall)),
                StatusChip(r.status),
              ],
            ),
            const SizedBox(height: 8),
            KeyValue('Customer', r.customer),
            KeyValue('Needed on', _day(r.neededOn)),
            if (r.budget != null) KeyValue('Budget', r.budget!.formatted),
            if (r.status == 'OPEN') KeyValue('Request closes', '${fmtDateTime(r.expiresAt)} (${timeLeft(r.expiresAt)})'),
            const SizedBox(height: 8),
            const SectionHeader('Brief'),
            Card(
              child: Padding(
                padding: const EdgeInsets.all(Space.md),
                child: SelectableText(r.brief, style: context.text.bodyMedium),
              ),
            ),
            if (r.bookingId != null)
              TapCard(
                color: context.tokens.successSoft,
                borderColor: Colors.transparent,
                padding: EdgeInsets.zero,
                child: ListTile(
                  leading: IconTile(Icons.celebration_outlined, tone: Tone.success),
                  title: Text('Accepted — booking ${r.bookingCode}'),
                  subtitle: const Text('It confirms when the customer pays the advance.'),
                  trailing: const Icon(Icons.chevron_right),
                  onTap: () => context.push('/bookings/${r.bookingId}'),
                ),
              ),
            const SizedBox(height: 12),
            const SectionHeader('Your quotes'),
            if (r.quotes.isEmpty)
              Padding(
                padding: const EdgeInsets.symmetric(vertical: Space.xs),
                child: Text('You have not quoted yet.', style: context.text.bodyMedium?.copyWith(color: context.tokens.muted)),
              ),
            for (final (i, q) in r.quotes.indexed)
              Reveal(
                index: i,
                child: _QuoteCard(rfqId: r.id, q: q),
              ),
          ],
        ),
      ),
      bottomNavigationBar: value.value == null || !value.value!.canQuote
          ? null
          : SafeArea(
              child: Padding(
                padding: const EdgeInsets.fromLTRB(Space.md, Space.sm, Space.md, Space.sm),
                child: Row(
                  children: [
                    Expanded(
                      child: PressScale(
                        child: OutlinedButton(onPressed: () => _decline(context, ref, value.value!), child: const Text('Decline')),
                      ),
                    ),
                    const SizedBox(width: Space.sm),
                    Expanded(
                      child: PressScale(
                        child: FilledButton(
                          onPressed: () async {
                            final sent = await Navigator.of(context).push<bool>(MaterialPageRoute(builder: (_) => QuoteBuilderScreen(rfq: value.value!)));
                            if (sent == true) {
                              ref.invalidate(rfqDetailProvider(id));
                              ref.invalidate(rfqListProvider);
                            }
                          },
                          child: Text(value.value!.openQuote == null ? 'Send quote' : 'Revise quote'),
                        ),
                      ),
                    ),
                  ],
                ),
              ),
            ),
    );
  }

  Future<void> _decline(BuildContext context, WidgetRef ref, RfqDetail r) async {
    final reason = TextEditingController();
    final ok = await showDialog<bool>(
      context: context,
      builder: (c) => AlertDialog(
        title: const Text('Decline this request?'),
        content: TextField(
          controller: reason,
          maxLength: 500,
          decoration: const InputDecoration(labelText: 'Reason for the customer (optional)'),
        ),
        actions: [
          TextButton(onPressed: () => Navigator.pop(c, false), child: const Text('Back')),
          FilledButton(onPressed: () => Navigator.pop(c, true), child: const Text('Decline')),
        ],
      ),
    );
    final text = reason.text.trim();
    reason.dispose();
    if (ok == true && context.mounted) {
      final done = await runAction(
        context,
        () => ref.read(apiProvider).post<dynamic>('/vendor/rfqs/${r.id}/decline', body: {if (text.isNotEmpty) 'reason': text}),
        success: 'Declined',
      );
      if (done) {
        ref.invalidate(rfqDetailProvider(r.id));
        ref.invalidate(rfqListProvider);
      }
    }
  }
}

class _QuoteCard extends ConsumerWidget {
  const _QuoteCard({required this.rfqId, required this.q});
  final String rfqId;
  final SentQuote q;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final t = context.text;
    final faded = q.status != 'SENT' && q.status != 'ACCEPTED';
    return AnimatedOpacity(
      duration: Motion.of(context, Motion.medium),
      opacity: faded ? .6 : 1,
      child: Card(
        child: Padding(
          padding: const EdgeInsets.all(Space.md),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Row(
                children: [
                  Expanded(child: Text('Version ${q.version}', style: t.titleSmall)),
                  StatusChip(q.status),
                ],
              ),
              const SizedBox(height: Space.xs),
              for (final l in q.lines) KeyValue('${l.name}${l.qty > 1 ? ' × ${l.qty}' : ''}', rupees(l.amountMinor)),
              KeyValue('Subtotal (before GST & fee)', q.subtotal.formatted, bold: true),
              if (q.startsAt != null) KeyValue('Event', '${fmtDateTime(q.startsAt)} – ${fmtTime(q.endsAt)}'),
              KeyValue('Valid until', fmtDateTime(q.validUntil)),
              if (q.terms != null)
                Padding(
                  padding: const EdgeInsets.only(top: 4),
                  child: Text(q.terms!, style: t.bodySmall),
                ),
              if (q.status == 'SENT')
                Align(
                  alignment: Alignment.centerRight,
                  child: TextButton(
                    onPressed: () async {
                      if (await runAction(
                        context,
                        () => ref.read(apiProvider).post<dynamic>('/vendor/rfqs/$rfqId/quotes/${q.id}/withdraw', body: {}),
                        success: 'Quote withdrawn',
                      )) {
                        ref.invalidate(rfqDetailProvider(rfqId));
                        ref.invalidate(rfqListProvider);
                      }
                    },
                    child: const Text('Withdraw'),
                  ),
                ),
            ],
          ),
        ),
      ),
    );
  }
}

/// Quote builder: listing, line items, event time (IST), validity ≤ 14 days, terms. Revisions start from the last quote.
class QuoteBuilderScreen extends ConsumerStatefulWidget {
  const QuoteBuilderScreen({super.key, required this.rfq});
  final RfqDetail rfq;
  @override
  ConsumerState<QuoteBuilderScreen> createState() => _QuoteBuilderScreenState();
}

class _QuoteBuilderScreenState extends ConsumerState<QuoteBuilderScreen> {
  late final SentQuote? _prev = widget.rfq.quotes.firstOrNull;
  late final List<QuoteLine> _lines = _prev?.lines.map((l) => QuoteLine(name: l.name, qty: l.qty, unitMinor: l.unitMinor)).toList() ?? [QuoteLine()];
  late String? _serviceId = _prev?.serviceId;
  late DateTime? _start = _prev?.startsAt ?? _istAt(DateTime.parse(widget.rfq.neededOn), 10, 0);
  late DateTime? _end = _prev?.endsAt ?? _istAt(DateTime.parse(widget.rfq.neededOn), 18, 0);
  late DateTime _validUntil = DateTime.now().add(const Duration(days: 7));
  late final _terms = TextEditingController(text: _prev?.terms ?? '');
  bool _busy = false;

  @override
  void initState() {
    super.initState();
    // Default validity can't outlive the event.
    if (_start != null && _validUntil.isAfter(_start!)) _validUntil = _start!.subtract(const Duration(hours: 1));
  }

  @override
  void dispose() {
    _terms.dispose();
    super.dispose();
  }

  static DateTime _istAt(DateTime day, int h, int m) => DateTime.utc(day.year, day.month, day.day, h, m).subtract(const Duration(hours: 5, minutes: 30));

  Future<DateTime?> _pickIst(DateTime? current) async {
    final base = toIst(current ?? DateTime.now());
    final d = await showDatePicker(context: context, initialDate: base, firstDate: DateTime.now().subtract(const Duration(days: 1)), lastDate: DateTime(2100));
    if (d == null || !mounted) return null;
    final t = await showTimePicker(
      context: context,
      initialTime: TimeOfDay(hour: base.hour, minute: base.minute),
    );
    if (t == null) return null;
    return _istAt(d, t.hour, t.minute);
  }

  int get _subtotal => _lines.fold(0, (s, l) => s + l.amountMinor);

  @override
  Widget build(BuildContext context) {
    final listings = ref.watch(listingsProvider);
    final error = validateQuote(lines: _lines, start: _start, end: _end, validUntil: _validUntil, serviceId: _serviceId);
    return Scaffold(
      appBar: AppBar(title: Text(_prev == null ? 'New quote' : 'Revise quote (v${_prev.version + 1})')),
      body: ListView(
        padding: const EdgeInsets.fromLTRB(Space.gutter, Space.xs, Space.gutter, Space.xl),
        children: [
          AsyncView(
            value: listings,
            builder: (all) {
              final live = all.where((s) => s.status == 'PUBLISHED').toList();
              if (live.isEmpty) return const InfoBanner(icon: Icons.storefront_outlined, tone: Tone.waiting, text: 'You need a published listing to send a quote.');
              return DropdownButtonFormField<String>(
                initialValue: live.any((s) => s.id == _serviceId) ? _serviceId : null,
                decoration: const InputDecoration(labelText: 'Listing'),
                items: [
                  for (final s in live)
                    DropdownMenuItem(
                      value: s.id,
                      child: Text(s.title, overflow: TextOverflow.ellipsis),
                    ),
                ],
                onChanged: (v) => setState(() => _serviceId = v),
              );
            },
          ),
          const SizedBox(height: 16),
          const SectionHeader('Line items'),
          for (final (i, l) in _lines.indexed)
            _LineEditor(key: ObjectKey(l), line: l, onChanged: () => setState(() {}), onRemove: _lines.length > 1 ? () => setState(() => _lines.removeAt(i)) : null),
          TextButton.icon(onPressed: () => setState(() => _lines.add(QuoteLine())), icon: const Icon(Icons.add), label: const Text('Add line')),
          KeyValue('Subtotal', rupees(_subtotal), bold: true),
          Text('GST (if you are registered) and the platform fee are added for the customer automatically.', style: context.text.bodySmall),
          const SizedBox(height: 16),
          const SectionHeader('Event time (IST)'),
          Row(
            children: [
              Expanded(
                child: OutlinedButton(
                  onPressed: () async => _setStart(await _pickIst(_start)),
                  child: Text('Start ${_start == null ? '—' : fmtDateTime(_start)}', textAlign: TextAlign.center),
                ),
              ),
              const SizedBox(width: 8),
              Expanded(
                child: OutlinedButton(
                  onPressed: () async => _setEnd(await _pickIst(_end)),
                  child: Text('End ${_end == null ? '—' : fmtDateTime(_end)}', textAlign: TextAlign.center),
                ),
              ),
            ],
          ),
          const SizedBox(height: 12),
          OutlinedButton(
            onPressed: () async {
              final d = await _pickIst(_validUntil);
              if (d != null) setState(() => _validUntil = d);
            },
            child: Text('Valid until ${fmtDateTime(_validUntil)}'),
          ),
          const SizedBox(height: 12),
          TextField(
            controller: _terms,
            maxLines: 4,
            maxLength: 4000,
            decoration: const InputDecoration(labelText: "Terms (what's included, payment, cancellation notes)"),
          ),
          Collapse(
            show: error != null,
            child: Padding(
              padding: const EdgeInsets.only(bottom: Space.sm),
              child: InfoBanner(icon: Icons.error_outline, tone: Tone.danger, text: error ?? ''),
            ),
          ),
          PrimaryButton(busy: _busy, icon: Icons.send_outlined, onPressed: error != null || _busy ? null : _send, label: _busy ? 'Sending…' : 'Send quote'),
        ],
      ),
    );
  }

  void _setStart(DateTime? d) {
    if (d == null) return;
    setState(() {
      _start = d;
      if (_end == null || !_end!.isAfter(d)) _end = d.add(const Duration(hours: 6));
    });
  }

  void _setEnd(DateTime? d) {
    if (d != null) setState(() => _end = d);
  }

  Future<void> _send() async {
    setState(() => _busy = true);
    final nav = Navigator.of(context);
    final ok = await runAction(
      context,
      () => ref
          .read(apiProvider)
          .post<dynamic>(
            '/vendor/rfqs/${widget.rfq.id}/quotes',
            body: {
              'service_id': _serviceId,
              'lines': [for (final l in _lines) l.toJson()],
              'starts_at': _start!.toUtc().toIso8601String(),
              'ends_at': _end!.toUtc().toIso8601String(),
              'valid_until': _validUntil.toUtc().toIso8601String(),
              if (_terms.text.trim().isNotEmpty) 'terms': _terms.text.trim(),
            },
          ),
      success: 'Quote sent',
    );
    if (mounted) setState(() => _busy = false);
    if (ok) nav.pop(true);
  }
}

class _LineEditor extends StatefulWidget {
  const _LineEditor({super.key, required this.line, required this.onChanged, this.onRemove});
  final QuoteLine line;
  final VoidCallback onChanged;
  final VoidCallback? onRemove;
  @override
  State<_LineEditor> createState() => _LineEditorState();
}

class _LineEditorState extends State<_LineEditor> {
  late final _name = TextEditingController(text: widget.line.name);
  late final _qty = TextEditingController(text: '${widget.line.qty}');
  late final _price = TextEditingController(text: widget.line.unitMinor == 0 ? '' : (widget.line.unitMinor / 100).toStringAsFixed(widget.line.unitMinor % 100 == 0 ? 0 : 2));

  @override
  void dispose() {
    _name.dispose();
    _qty.dispose();
    _price.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => Padding(
    padding: const EdgeInsets.symmetric(vertical: 6),
    child: Row(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Expanded(
          flex: 5,
          child: TextField(
            controller: _name,
            maxLength: 120,
            decoration: const InputDecoration(labelText: 'Item', counterText: ''),
            onChanged: (v) {
              widget.line.name = v;
              widget.onChanged();
            },
          ),
        ),
        const SizedBox(width: 6),
        Expanded(
          flex: 2,
          child: TextField(
            controller: _qty,
            keyboardType: TextInputType.number,
            inputFormatters: [FilteringTextInputFormatter.digitsOnly],
            decoration: const InputDecoration(labelText: 'Qty'),
            onChanged: (v) {
              widget.line.qty = int.tryParse(v) ?? 0;
              widget.onChanged();
            },
          ),
        ),
        const SizedBox(width: 6),
        Expanded(
          flex: 3,
          child: TextField(
            controller: _price,
            keyboardType: const TextInputType.numberWithOptions(decimal: true),
            inputFormatters: [FilteringTextInputFormatter.allow(RegExp(r'^\d*\.?\d{0,2}'))],
            decoration: const InputDecoration(labelText: 'Unit ₹'),
            onChanged: (v) {
              widget.line.unitMinor = ((double.tryParse(v) ?? 0) * 100).round();
              widget.onChanged();
            },
          ),
        ),
        if (widget.onRemove != null) IconButton(tooltip: 'Remove line', onPressed: widget.onRemove, icon: const Icon(Icons.close)) else const SizedBox(width: 48),
      ],
    ),
  );
}
