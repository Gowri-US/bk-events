import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../core/catalog.dart';
import '../../core/format.dart';
import '../../core/ids.dart';
import '../../core/providers.dart';
import '../../core/widgets/common.dart';
import '../discovery/discovery_repository.dart';
import '../events/events_repository.dart';
import '../service/service_repository.dart';

class RfqSummary {
  RfqSummary.fromJson(Map<String, dynamic> j)
      : id = j['id'] as String,
        status = j['status'] as String,
        category = j['category'] as String? ?? '',
        neededOn = j['needed_on'] as String,
        vendors = (j['vendors'] as num).toInt(),
        quotes = (j['quotes'] as num).toInt(),
        expiresAt = parseTime(j['expires_at']);
  final String id, status, category, neededOn;
  final int vendors, quotes;
  final DateTime? expiresAt;
}

class RfqQuote {
  RfqQuote.fromJson(Map<String, dynamic> j)
      : id = j['id'] as String,
        status = j['status'] as String,
        lines = [for (final l in j['lines'] as List) (name: (l as Map)['name'] as String, qty: (l['qty'] as num).toInt(), amount: Money.fromJson(l['amount'])!)],
        startsAt = parseTime(j['starts_at']),
        endsAt = parseTime(j['ends_at']),
        subtotal = Money.fromJson(j['subtotal'])!,
        validUntil = parseTime(j['valid_until']),
        terms = j['terms'] as String?,
        price = (j['price'] as Map?)?.cast<String, dynamic>();
  final String id, status;
  final List<({String name, int qty, Money amount})> lines;
  final DateTime? startsAt, endsAt, validUntil;
  final Money subtotal;
  final String? terms;
  final Map<String, dynamic>? price; // tax, fee, total, pay_now, pay_now_kind — server-computed
}

class RfqDetail {
  RfqDetail.fromJson(Map<String, dynamic> j)
      : id = j['id'] as String,
        status = j['status'] as String,
        category = j['category'] as String? ?? '',
        brief = j['brief'] as String,
        budget = Money.fromJson(j['budget']),
        neededOn = j['needed_on'] as String,
        expiresAt = parseTime(j['expires_at']),
        vendors = [
          for (final v in j['vendors'] as List)
            (
              id: (v as Map)['id'] as String,
              name: v['name'] as String? ?? '',
              logo: v['logo_url'] as String?,
              rating: ((v['rating'] as Map?)?['avg'] as num? ?? 0).toDouble(),
              status: v['status'] as String? ?? '',
              quote: v['quote'] == null ? null : RfqQuote.fromJson((v['quote'] as Map).cast<String, dynamic>()),
            )
        ];
  final String id, status, category, brief, neededOn;
  final Money? budget;
  final DateTime? expiresAt;
  final List<({String id, String name, String? logo, double rating, String status, RfqQuote? quote})> vendors;
  bool get open => status == 'OPEN';
}

final rfqsProvider = FutureProvider.autoDispose<List<RfqSummary>>((ref) async {
  final r = await ref.watch(apiProvider).get<Map<String, dynamic>>('/rfqs');
  return [for (final x in r['data'] as List) RfqSummary.fromJson(x as Map<String, dynamic>)];
});
final rfqProvider = FutureProvider.autoDispose.family<RfqDetail, String>((ref, id) async => RfqDetail.fromJson(await ref.watch(apiProvider).get<Map<String, dynamic>>('/rfqs/$id')));

/// My quote requests.
class RfqListScreen extends ConsumerWidget {
  const RfqListScreen({super.key});
  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final v = ref.watch(rfqsProvider);
    return Scaffold(
      appBar: AppBar(title: const Text('Quote requests')),
      body: RefreshIndicator(
        onRefresh: () => ref.refresh(rfqsProvider.future),
        child: AsyncView(
          value: v,
          onRetry: () => ref.invalidate(rfqsProvider),
          skeleton: SkeletonKind.list,
          builder: (list) => list.isEmpty
              ? ListView(children: const [
                  SizedBox(height: 80),
                  EmptyState(icon: Icons.request_quote_outlined, title: 'No quote requests', message: 'For custom services, tap "Get a quote" on a service page and vendors will send you prices.'),
                ])
              : ListView.separated(
                  padding: const EdgeInsets.all(Space.gutter),
                  itemCount: list.length,
                  separatorBuilder: (_, _) => const SizedBox(height: Space.xs),
                  itemBuilder: (_, i) {
                    final r = list[i];
                    final t = context.text;
                    return Reveal(
                      index: i,
                      child: TapCard(
                        onTap: () => context.push('/rfqs/${r.id}'),
                        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                          Row(children: [
                            const IconTile(Icons.request_quote_outlined),
                            const SizedBox(width: Space.sm),
                            Expanded(
                              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                                Text(r.category, maxLines: 1, overflow: TextOverflow.ellipsis, style: t.titleSmall),
                                Text('For ${r.neededOn}', style: t.bodySmall),
                              ]),
                            ),
                            const SizedBox(width: Space.xs),
                            Flexible(child: StatusChip(r.status)),
                          ]),
                          const SizedBox(height: Space.sm),
                          SmoothProgress(value: r.vendors == 0 ? 0 : r.quotes / r.vendors, minHeight: 5, backgroundColor: context.tokens.neutralSoft),
                          const SizedBox(height: 4),
                          Text('${r.quotes} of ${r.vendors} vendors quoted', style: t.bodySmall?.copyWith(fontFeatures: tabular)),
                        ]),
                      ),
                    );
                  },
                ),
        ),
      ),
    );
  }
}

/// Create an RFQ for a category. The vendor from the service page is preselected; more can be added (max 5).
class RfqCreateScreen extends ConsumerStatefulWidget {
  const RfqCreateScreen({super.key, required this.categoryId, this.vendorId, this.vendorName, this.serviceId});
  final String categoryId;
  final String? vendorId, vendorName, serviceId;
  @override
  ConsumerState<RfqCreateScreen> createState() => _RfqCreateScreenState();
}

class _RfqCreateScreenState extends ConsumerState<RfqCreateScreen> {
  final _form = GlobalKey<FormState>();
  final _brief = TextEditingController();
  final _budget = TextEditingController();
  final _guests = TextEditingController();
  DateTime? _date;
  String? _eventId;
  late final Map<String, String> _vendors = {if (widget.vendorId != null) widget.vendorId!: widget.vendorName ?? 'Vendor'};
  bool _busy = false;

  @override
  void dispose() {
    _brief.dispose();
    _budget.dispose();
    _guests.dispose();
    super.dispose();
  }

  Future<void> _addVendor() async {
    final cityId = ref.read(selectedCityProvider);
    final page = await ref.read(discoveryRepositoryProvider).search(SearchFilters(categoryId: widget.categoryId), cityId);
    if (!mounted) return;
    final pick = await showModalBottomSheet<ServiceCard>(
      context: context,
      builder: (c) => SafeArea(
        child: ListView(children: [
          Padding(padding: const EdgeInsets.fromLTRB(Space.xl, 0, Space.xl, Space.xs), child: Text('Add a vendor', style: Theme.of(c).textTheme.titleLarge)),
          for (final s in page.items)
            ListTile(
              leading: SizedBox(width: 48, height: 48, child: NetImage(s.coverUrl, radius: Radii.control)),
              title: Text(s.vendorName),
              subtitle: Text(s.title),
              onTap: () => Navigator.pop(c, s),
            ),
        ]),
      ),
    );
    if (pick == null || !mounted) return;
    // Search results carry no vendor id; the service detail does.
    await runAction(context, () async {
      final d = await ref.read(serviceProvider(pick.id).future);
      setState(() => _vendors[d.vendorId] = d.vendorName);
    });
  }

  Future<void> _submit() async {
    if (!_form.currentState!.validate()) return;
    if (_date == null || _vendors.isEmpty) {
      ScaffoldMessenger.of(context).showSnackBar(const SnackBar(content: Text('Pick the event date and at least one vendor.')));
      return;
    }
    setState(() => _busy = true);
    Map<String, dynamic>? r;
    final ok = await runAction(context, () async {
      r = await ref.read(apiProvider).post<Map<String, dynamic>>('/rfqs', body: {
        'category_id': widget.categoryId,
        'event_id': ?_eventId,
        'brief': _brief.text.trim(),
        if (_budget.text.trim().isNotEmpty) 'budget_minor': int.parse(_budget.text.trim()) * 100,
        'needed_on': ymd(_date!),
        if (_guests.text.trim().isNotEmpty) 'guests': int.parse(_guests.text.trim()),
        'vendor_ids': _vendors.keys.toList(),
      });
    }, success: 'Request sent to ${_vendors.length} vendor${_vendors.length == 1 ? '' : 's'}');
    if (!mounted) return;
    setState(() => _busy = false);
    if (ok) {
      ref.invalidate(rfqsProvider);
      context.pushReplacement('/rfqs/${r!['id']}');
    }
  }

  @override
  Widget build(BuildContext context) {
    final events = ref.watch(eventsProvider).value ?? const <EventSummary>[];
    return Scaffold(
      appBar: AppBar(title: const Text('Get a quote')),
      body: Form(
        key: _form,
        child: ListView(padding: const EdgeInsets.all(Space.gutter), children: [
          ListTile(
            tileColor: context.tokens.card,
            shape: RoundedRectangleBorder(borderRadius: Radii.rControl, side: BorderSide(color: context.tokens.hairline)),
            leading: IconTile(Icons.event_rounded, tone: _date == null ? Tone.neutral : Tone.brand),
            title: Text(_date == null ? 'Event date' : fmtDate(_date)),
            trailing: const Icon(Icons.edit_calendar_outlined),
            onTap: () async {
              final now = DateTime.now();
              final d = await showDatePicker(context: context, firstDate: now, lastDate: now.add(const Duration(days: 730)), initialDate: _date ?? now.add(const Duration(days: 7)));
              if (d != null) setState(() => _date = d);
            },
          ),
          if (events.isNotEmpty) const SizedBox(height: Space.sm),
          if (events.isNotEmpty)
            DropdownButtonFormField<String?>(
              initialValue: _eventId,
              decoration: const InputDecoration(labelText: 'Link to my event (optional)'),
              items: [const DropdownMenuItem(value: null, child: Text('None')), for (final e in events.where((e) => e.upcoming)) DropdownMenuItem(value: e.id, child: Text(e.name))],
              onChanged: (v) => setState(() {
                _eventId = v;
                final e = events.where((x) => x.id == v).firstOrNull;
                if (e != null) {
                  _date ??= toIst(e.startsAt);
                  if (_guests.text.isEmpty && e.guests != null) _guests.text = '${e.guests}';
                }
              }),
            ),
          const SizedBox(height: 12),
          TextFormField(
            controller: _brief,
            maxLength: 4000,
            minLines: 4,
            maxLines: 10,
            decoration: const InputDecoration(alignLabelWithHint: true, labelText: 'What do you need?', hintText: 'Theme, items, timings, venue, special requests…'),
            validator: (v) => (v ?? '').trim().length < 20 ? 'Please describe in at least 20 characters' : null,
          ),
          Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Expanded(
              child: TextFormField(
                controller: _budget,
                keyboardType: TextInputType.number,
                decoration: const InputDecoration(labelText: 'Budget ₹ (optional)'),
                validator: (v) => (v ?? '').isEmpty || (int.tryParse(v!) ?? 0) >= 1 ? null : 'Enter rupees',
              ),
            ),
            const SizedBox(width: 12),
            Expanded(
              child: TextFormField(
                controller: _guests,
                keyboardType: TextInputType.number,
                decoration: const InputDecoration(labelText: 'Guests (optional)'),
                validator: (v) => (v ?? '').isEmpty || ((int.tryParse(v!) ?? 0) >= 1 && int.parse(v) <= 20000) ? null : '1–20000',
              ),
            ),
          ]),
          SectionHeader('Vendors', subtitle: '${_vendors.length} of 5', padding: const EdgeInsets.fromLTRB(0, Space.md, 0, Space.xs)),
          Wrap(spacing: Space.xs, runSpacing: Space.xs, children: [
            for (final e in _vendors.entries) InputChip(avatar: InitialsAvatar(name: e.value, size: 24), label: Text(e.value), onDeleted: () => setState(() => _vendors.remove(e.key))),
            if (_vendors.length < 5) ActionChip(avatar: const Icon(Icons.add_rounded, size: 18), label: const Text('Add vendor'), onPressed: _addVendor),
          ]),
          const SizedBox(height: Space.xl),
          PrimaryButton(onPressed: _busy ? null : _submit, busy: _busy, label: _busy ? 'Sending…' : 'Send request'),
        ]),
      ),
    );
  }
}

/// Compare quotes; accepting creates a booking with a 24 h payment hold, then goes to payment.
class RfqDetailScreen extends ConsumerWidget {
  const RfqDetailScreen({super.key, required this.id});
  final String id;

  Future<void> _accept(BuildContext context, WidgetRef ref, RfqQuote q, String vendor) async {
    final p = q.price;
    final ok = await showDialog<bool>(
      context: context,
      builder: (c) => AlertDialog(
        title: Text('Accept $vendor\'s quote?'),
        content: Text([
          if (p != null) 'Total ${(Money.fromJson(p['total']))?.formatted ?? ''} incl. GST.',
          if (p != null) p['pay_now'] == null ? 'You pay the vendor directly.' : 'Pay ${(Money.fromJson(p['pay_now']))?.formatted ?? ''} now to confirm.',
          'Other quotes will be closed.',
        ].join('\n')),
        actions: [TextButton(onPressed: () => Navigator.pop(c, false), child: const Text('Not yet')), FilledButton(onPressed: () => Navigator.pop(c, true), child: const Text('Accept'))],
      ),
    );
    if (ok != true || !context.mounted) return;
    Map<String, dynamic>? r;
    if (await runAction(context, () async => r = await ref.read(apiProvider).post<Map<String, dynamic>>('/rfqs/$id/quotes/${q.id}/accept', body: {}, idempotencyKey: newIdempotencyKey())) &&
        context.mounted) {
      ref.invalidate(rfqProvider(id));
      // Online payment off: already confirmed, nothing to pay here.
      context.push(r!['status'] == 'AWAITING_PAYMENT' ? '/pay/${r!['booking_id']}' : '/booking/${r!['booking_id']}');
    }
  }

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final v = ref.watch(rfqProvider(id));
    return Scaffold(
      appBar: AppBar(title: const Text('Quote request'), actions: [
        if (v.value?.open == true)
          TextButton(
            onPressed: () async {
              if (await runAction(context, () => ref.read(apiProvider).post<dynamic>('/rfqs/$id/cancel', body: {}), success: 'Request cancelled')) {
                ref.invalidate(rfqProvider(id));
                ref.invalidate(rfqsProvider);
              }
            },
            child: const Text('Cancel request'),
          ),
      ]),
      body: RefreshIndicator(
        onRefresh: () => ref.refresh(rfqProvider(id).future),
        child: AsyncView(
          value: v,
          onRetry: () => ref.invalidate(rfqProvider(id)),
          skeleton: SkeletonKind.detail,
          builder: (r) => ListView(padding: const EdgeInsets.all(Space.gutter), children: [
            Reveal(
              child: Card(
                child: Padding(
                  padding: const EdgeInsets.all(Space.md),
                  child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                    Row(children: [Expanded(child: Text(r.category, style: Theme.of(context).textTheme.titleLarge)), const SizedBox(width: Space.xs), Flexible(child: StatusChip(r.status))]),
                    Text('For ${r.neededOn}${r.budget != null ? ' · budget ${r.budget!.formatted}' : ''}', style: TextStyle(color: context.tokens.muted)),
                    if (r.open && r.expiresAt != null)
                      Padding(
                        padding: const EdgeInsets.only(top: Space.xs),
                        child: Row(children: [
                          Icon(Icons.timer_outlined, size: 15, color: context.tokens.waiting),
                          const SizedBox(width: 4),
                          Expanded(child: Text('Open for ${timeLeft(r.expiresAt)}', style: TextStyle(color: context.tokens.onWaitingSoft, fontFeatures: tabular))),
                        ]),
                      ),
                    const Divider(height: Space.xl),
                    Text(r.brief, style: Theme.of(context).textTheme.bodyLarge),
                  ]),
                ),
              ),
            ),
            const SectionHeader('Vendors', padding: EdgeInsets.fromLTRB(Space.xxs, Space.xl, 0, Space.xs)),
            for (final (i, vd) in r.vendors.indexed)
              Padding(
                padding: const EdgeInsets.only(bottom: Space.xs),
                child: Reveal(
                index: i + 1,
                child: Card(
                child: Padding(
                  padding: const EdgeInsets.all(Space.md),
                  child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                    Row(children: [
                      vd.logo == null ? InitialsAvatar(name: vd.name, size: 40) : SizedBox(width: 40, height: 40, child: NetImage(vd.logo, radius: Radii.control)),
                      const SizedBox(width: Space.sm),
                      Expanded(child: Text(vd.name, maxLines: 1, overflow: TextOverflow.ellipsis, style: Theme.of(context).textTheme.titleSmall)),
                      if (vd.rating > 0) Stars(rating: vd.rating),
                    ]),
                    const SizedBox(height: Space.sm),
                    if (vd.quote == null)
                      Row(children: [
                        if (vd.status != 'DECLINED') PulseDot(color: context.tokens.waiting, size: 7),
                        if (vd.status != 'DECLINED') const SizedBox(width: Space.xxs),
                        Text(vd.status == 'DECLINED' ? 'Vendor declined' : 'Waiting for a quote', style: TextStyle(color: context.tokens.muted)),
                      ])
                    else ...[
                      for (final l in vd.quote!.lines) KeyValue('${l.name} × ${l.qty}', l.amount.formatted),
                      if (vd.quote!.startsAt != null) KeyValue('When', '${fmtDateTime(vd.quote!.startsAt)} – ${fmtTime(vd.quote!.endsAt)}'),
                      if (vd.quote!.price != null) ...[
                        KeyValue('GST', Money.fromJson(vd.quote!.price!['tax'])?.formatted ?? '—'),
                        KeyValue('Convenience fee', Money.fromJson(vd.quote!.price!['fee'])?.formatted ?? '—'),
                        KeyValue('Total', Money.fromJson(vd.quote!.price!['total'])?.formatted ?? '—', bold: true),
                      ] else
                        KeyValue('Quoted', vd.quote!.subtotal.formatted, bold: true),
                      if (vd.quote!.terms?.isNotEmpty == true) Padding(padding: const EdgeInsets.only(top: 4), child: Text(vd.quote!.terms!, style: TextStyle(color: context.tokens.muted))),
                      const SizedBox(height: Space.xs),
                      Row(children: [
                        Flexible(child: StatusChip(vd.quote!.status)),
                        const Spacer(),
                        if (vd.quote!.status == 'SENT' && r.open) ...[
                          TextButton(
                            onPressed: () async {
                              if (await runAction(context, () => ref.read(apiProvider).post<dynamic>('/rfqs/$id/quotes/${vd.quote!.id}/decline', body: {}))) ref.invalidate(rfqProvider(id));
                            },
                            child: const Text('Decline'),
                          ),
                          PressScale(child: FilledButton(style: FilledButton.styleFrom(minimumSize: const Size(0, 44)), onPressed: () => _accept(context, ref, vd.quote!, vd.name), child: const Text('Accept'))),
                        ],
                      ]),
                      if (vd.quote!.status == 'SENT' && vd.quote!.validUntil != null)
                        Text('Valid for ${timeLeft(vd.quote!.validUntil)}', style: TextStyle(fontSize: 12, color: context.tokens.onWaitingSoft, fontFeatures: tabular)),
                    ],
                  ]),
                ),
              ),
              ),
              ),
          ]),
        ),
      ),
    );
  }
}
