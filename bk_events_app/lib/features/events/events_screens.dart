import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../core/catalog.dart';
import '../../core/format.dart';
import '../../core/providers.dart';
import '../../core/widgets/common.dart';
import 'package:intl/intl.dart';

import 'events_repository.dart';

class EventBudget {
  EventBudget.fromJson(Map<String, dynamic> j)
      : budget = Money.fromJson(j['budget']),
        totals = {for (final e in (j['totals'] as Map).entries) e.key as String: e.value},
        categories = [
          for (final c in j['categories'] as List)
            (label: (c as Map)['label'] as String, allocated: Money.fromJson(c['allocated'])!, committed: Money.fromJson(c['committed'])!, paid: Money.fromJson(c['paid'])!)
        ],
        bookings = [
          for (final b in j['bookings'] as List)
            (id: (b as Map)['id'] as String, code: b['code'] as String, status: b['status'] as String, service: b['service'] as String? ?? '', vendor: b['vendor'] as String? ?? '', startsAt: parseTime(b['starts_at'])!, total: Money.fromJson(b['total'])!)
        ],
        expenses = [
          for (final x in j['expenses'] as List)
            (id: (x as Map)['id'] as String, title: x['title'] as String, amount: Money.fromJson(x['amount'])!, paid: Money.fromJson(x['paid'])!, vendor: x['vendor_name'] as String?, dueOn: x['due_on'] as String?)
        ];
  final Money? budget;
  final Map<String, dynamic> totals;
  final List<({String label, Money allocated, Money committed, Money paid})> categories;
  final List<({String id, String code, String status, String service, String vendor, DateTime startsAt, Money total})> bookings;
  final List<({String id, String title, Money amount, Money paid, String? vendor, String? dueOn})> expenses;

  Money? total(String k) => Money.fromJson(totals[k]);
  double? get utilization => (totals['utilization_pct'] as num?)?.toDouble();
}

final eventDetailProvider = FutureProvider.autoDispose.family<Map<String, dynamic>, String>((ref, id) => ref.watch(apiProvider).get<Map<String, dynamic>>('/events/$id'));
final eventBudgetProvider = FutureProvider.autoDispose.family<EventBudget, String>((ref, id) async => EventBudget.fromJson(await ref.watch(apiProvider).get<Map<String, dynamic>>('/events/$id/summary')));

/// C21: My events tab.
class EventsScreen extends ConsumerWidget {
  const EventsScreen({super.key});
  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final v = ref.watch(eventsProvider);
    return Scaffold(
      appBar: AppBar(title: const Text('My events')),
      floatingActionButton: PressScale(child: FloatingActionButton.extended(onPressed: () => context.push('/events/new'), icon: const Icon(Icons.add_rounded), label: const Text('Plan an event'))),
      body: RefreshIndicator(
        onRefresh: () => ref.refresh(eventsProvider.future),
        child: AsyncView(
          value: v,
          onRetry: () => ref.invalidate(eventsProvider),
          skeleton: SkeletonKind.cards,
          builder: (list) => list.isEmpty
              ? ListView(children: const [
                  SizedBox(height: 80),
                  EmptyState(icon: Icons.celebration_outlined, tone: Tone.celebrate, title: 'Plan your first event', message: 'Group bookings by wedding, birthday or party and track your budget in one place.'),
                ])
              : ListView.separated(
                  padding: const EdgeInsets.fromLTRB(Space.gutter, Space.sm, Space.gutter, 96),
                  itemCount: list.length,
                  separatorBuilder: (_, _) => const SizedBox(height: Space.sm),
                  itemBuilder: (_, i) {
                    final e = list[i];
                    final pct = e.utilizationPct;
                    final tk = context.tokens;
                    final t = context.text;
                    final over = (pct ?? 0) > 100;
                    return Reveal(
                      index: i,
                      child: TapCard(
                        onTap: () => context.push('/events/${e.id}'),
                        child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
                          _DateArch(date: e.startsAt, past: !e.upcoming),
                          const SizedBox(width: Space.md),
                          Expanded(
                            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                              Row(children: [
                                Expanded(child: Text(e.name, maxLines: 2, overflow: TextOverflow.ellipsis, style: t.titleMedium)),
                                if (!e.upcoming) const Flexible(child: StatusChip('COMPLETED', label: 'Past')),
                              ]),
                              Text('${e.typeName} · ${fmtDate(e.startsAt)}${e.guests != null ? ' · ${e.guests} guests' : ''}', style: t.bodySmall),
                              const SizedBox(height: Space.xs),
                              Wrap(spacing: Space.xs, runSpacing: 4, children: [
                                _CountPill(icon: Icons.check_circle_rounded, tone: Tone.success, text: '${e.confirmed} confirmed'),
                                _CountPill(icon: Icons.schedule_rounded, tone: Tone.waiting, text: '${e.pending} pending bookings'),
                              ]),
                              if (e.budget != null) ...[
                                const SizedBox(height: Space.sm),
                                SmoothProgress(value: ((pct ?? 0) / 100).clamp(0, 1).toDouble(), color: over ? tk.danger : context.colors.primary, backgroundColor: tk.neutralSoft),
                                const SizedBox(height: 4),
                                Text('${e.committed?.formatted ?? '₹0'} of ${e.budget!.formatted} committed', style: t.bodySmall?.copyWith(color: over ? tk.danger : null, fontFeatures: tabular)),
                              ],
                            ]),
                          ),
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

/// The event's date inside a small arched window — day large, month small.
class _DateArch extends StatelessWidget {
  const _DateArch({required this.date, required this.past});
  final DateTime date;
  final bool past;

  @override
  Widget build(BuildContext context) {
    final ist = toIst(date);
    final tone = past ? Tone.neutral : Tone.celebrate;
    final (bg, fg) = tone.colors(context);
    return ClipPath(
      clipper: const ArchClipper(bottomRadius: Radii.control),
      child: Container(
        width: 56,
        height: 68,
        color: bg,
        padding: const EdgeInsets.only(top: 14),
        child: Column(mainAxisAlignment: MainAxisAlignment.center, children: [
          Text('${ist.day}', style: context.text.titleLarge?.copyWith(color: fg, fontWeight: FontWeight.w800, height: 1, fontFeatures: tabular)),
          const SizedBox(height: 2),
          Text(DateFormat('MMM').format(ist), style: context.text.labelSmall?.copyWith(color: fg)),
        ]),
      ),
    );
  }
}

class _CountPill extends StatelessWidget {
  const _CountPill({required this.icon, required this.tone, required this.text});
  final IconData icon;
  final Tone tone;
  final String text;
  @override
  Widget build(BuildContext context) {
    final (bg, fg) = tone.colors(context);
    return Container(
      padding: const EdgeInsets.fromLTRB(6, 2, 8, 2),
      decoration: BoxDecoration(color: bg, borderRadius: BorderRadius.circular(Radii.pill)),
      child: Row(mainAxisSize: MainAxisSize.min, children: [
        Icon(icon, size: 13, color: tone.accent(context)),
        const SizedBox(width: 4),
        Flexible(child: Text(text, maxLines: 1, overflow: TextOverflow.ellipsis, style: context.text.labelSmall?.copyWith(color: fg, fontFeatures: tabular))),
      ]),
    );
  }
}

/// Create or edit an event (EventDto).
class EventFormScreen extends ConsumerStatefulWidget {
  const EventFormScreen({super.key, this.id});
  final String? id;
  @override
  ConsumerState<EventFormScreen> createState() => _EventFormScreenState();
}

class _EventFormScreenState extends ConsumerState<EventFormScreen> {
  final _form = GlobalKey<FormState>();
  final _name = TextEditingController();
  final _guests = TextEditingController();
  final _budget = TextEditingController();
  final _desc = TextEditingController();
  String? _type, _city;
  DateTime? _day;
  TimeOfDay _start = const TimeOfDay(hour: 18, minute: 0), _end = const TimeOfDay(hour: 23, minute: 0);
  bool _busy = false, _loaded = false;

  @override
  void initState() {
    super.initState();
    _city = ref.read(selectedCityProvider);
    if (widget.id == null) _loaded = true;
  }

  @override
  void dispose() {
    for (final c in [_name, _guests, _budget, _desc]) {
      c.dispose();
    }
    super.dispose();
  }

  void _fill(Map<String, dynamic> e) {
    _loaded = true;
    _name.text = e['name'] as String? ?? '';
    _guests.text = '${e['guest_count'] ?? ''}';
    final b = Money.fromJson(e['budget']);
    if (b != null) _budget.text = '${b.amountMinor ~/ 100}';
    _desc.text = e['description'] as String? ?? '';
    _type = e['event_type_id'] as String?;
    _city = e['city_id'] as String?;
    final s = toIst(parseTime(e['starts_at'])!), en = toIst(parseTime(e['ends_at'])!);
    _day = DateTime(s.year, s.month, s.day);
    _start = TimeOfDay(hour: s.hour, minute: s.minute);
    _end = TimeOfDay(hour: en.hour, minute: en.minute);
  }

  /// IST wall-clock → UTC instant; an end before the start rolls into the next day.
  (DateTime, DateTime) _range() {
    DateTime at(TimeOfDay t, int addDays) => DateTime.utc(_day!.year, _day!.month, _day!.day + addDays, t.hour, t.minute).subtract(const Duration(hours: 5, minutes: 30));
    final s = at(_start, 0);
    var e = at(_end, 0);
    if (!e.isAfter(s)) e = at(_end, 1);
    return (s, e);
  }

  Future<void> _save() async {
    if (!_form.currentState!.validate()) return;
    if (_day == null) {
      ScaffoldMessenger.of(context).showSnackBar(const SnackBar(content: Text('Pick the event date')));
      return;
    }
    final (s, e) = _range();
    final body = {
      'name': _name.text.trim(),
      'event_type_id': _type,
      'starts_at': s.toIso8601String(),
      'ends_at': e.toIso8601String(),
      'timezone': 'Asia/Kolkata',
      'guest_count': int.parse(_guests.text.trim()),
      'city_id': _city,
      'budget_minor': _budget.text.trim().isEmpty ? null : int.parse(_budget.text.trim()) * 100,
      'description': _desc.text.trim().isEmpty ? null : _desc.text.trim(),
    };
    setState(() => _busy = true);
    final api = ref.read(apiProvider);
    Map<String, dynamic>? r;
    final ok = await runAction(context, () async {
      r = widget.id == null ? await api.post<Map<String, dynamic>>('/events', body: body) : await api.patch<Map<String, dynamic>>('/events/${widget.id}', body: body);
    }, success: 'Event saved');
    if (!mounted) return;
    setState(() => _busy = false);
    if (!ok) return;
    ref.invalidate(eventsProvider);
    if (widget.id != null) {
      ref.invalidate(eventDetailProvider(widget.id!));
      ref.invalidate(eventBudgetProvider(widget.id!));
      final affected = (r?['affected_bookings'] as List?) ?? const [];
      if (affected.isNotEmpty && mounted) {
        await showDialog<void>(
          context: context,
          builder: (c) => AlertDialog(
            title: const Text('Check your bookings'),
            content: Text('${affected.length} booking(s) linked to this event may need the vendor to update the date or guest count. Message them from the booking.'),
            actions: [TextButton(onPressed: () => Navigator.pop(c), child: const Text('OK'))],
          ),
        );
      }
      if (mounted) context.pop();
    } else {
      final id = (r?['id'] ?? (r?['event'] as Map?)?['id']) as String?;
      if (id != null) {
        context.pushReplacement('/events/$id');
      } else {
        context.pop();
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    if (!_loaded) {
      final v = ref.watch(eventDetailProvider(widget.id!));
      return Scaffold(
        appBar: AppBar(title: const Text('Edit event')),
        body: AsyncView(value: v, onRetry: () => ref.invalidate(eventDetailProvider(widget.id!)), skeleton: SkeletonKind.detail, builder: (e) {
          WidgetsBinding.instance.addPostFrameCallback((_) => mounted ? setState(() => _fill(e)) : null);
          return const SkeletonView(kind: SkeletonKind.detail);
        }),
      );
    }
    final types = ref.watch(eventTypesProvider).value ?? const <EventType>[];
    final cities = ref.watch(citiesProvider).value ?? const <City>[];
    return Scaffold(
      appBar: AppBar(title: Text(widget.id == null ? 'Plan an event' : 'Edit event')),
      body: Form(
        key: _form,
        child: ListView(padding: const EdgeInsets.all(Space.gutter), children: [
          TextFormField(controller: _name, maxLength: 120, decoration: const InputDecoration(prefixIcon: Icon(Icons.celebration_outlined), labelText: 'Event name', hintText: 'Priya & Arjun\'s wedding'), validator: (v) => (v ?? '').trim().isEmpty ? 'Required' : null),
          DropdownButtonFormField<String>(
            initialValue: types.any((t) => t.id == _type) ? _type : null,
            decoration: const InputDecoration(labelText: 'Type of event', prefixIcon: Icon(Icons.category_outlined)),
            items: [for (final t in types) DropdownMenuItem(value: t.id, child: Text(t.name))],
            validator: (v) => v == null ? 'Choose a type' : null,
            onChanged: (v) => setState(() => _type = v),
          ),
          const SizedBox(height: 12),
          DropdownButtonFormField<String>(
            initialValue: cities.any((c) => c.id == _city) ? _city : null,
            decoration: const InputDecoration(labelText: 'City', prefixIcon: Icon(Icons.place_outlined)),
            items: [for (final c in cities) DropdownMenuItem(value: c.id, child: Text(c.name))],
            validator: (v) => v == null ? 'Choose a city' : null,
            onChanged: (v) => setState(() => _city = v),
          ),
          const SizedBox(height: Space.sm),
          ListTile(
            tileColor: context.tokens.card,
            shape: RoundedRectangleBorder(borderRadius: Radii.rControl, side: BorderSide(color: context.tokens.hairline)),
            leading: IconTile(Icons.event_rounded, tone: _day == null ? Tone.neutral : Tone.brand),
            trailing: const Icon(Icons.chevron_right_rounded),
            title: Text(_day == null ? 'Date' : fmtDate(_day)),
            onTap: () async {
              final now = DateTime.now();
              final d = await showDatePicker(context: context, firstDate: widget.id == null ? now : DateTime(now.year - 1), lastDate: now.add(const Duration(days: 1095)), initialDate: _day ?? now.add(const Duration(days: 30)));
              if (d != null) setState(() => _day = d);
            },
          ),
          const SizedBox(height: Space.sm),
          Row(children: [
            Expanded(
              child: OutlinedButton.icon(
                icon: const Icon(Icons.schedule_rounded),
                label: Text('From ${_start.format(context)}'),
                onPressed: () async {
                  final t = await showTimePicker(context: context, initialTime: _start);
                  if (t != null) setState(() => _start = t);
                },
              ),
            ),
            const SizedBox(width: Space.xs),
            Expanded(
              child: OutlinedButton.icon(
                icon: const Icon(Icons.schedule_rounded),
                label: Text('To ${_end.format(context)}'),
                onPressed: () async {
                  final t = await showTimePicker(context: context, initialTime: _end);
                  if (t != null) setState(() => _end = t);
                },
              ),
            ),
          ]),
          const SizedBox(height: Space.md),
          Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Expanded(
              child: TextFormField(
                controller: _guests,
                keyboardType: TextInputType.number,
                decoration: const InputDecoration(labelText: 'Guests'),
                validator: (v) => (int.tryParse(v ?? '') ?? 0) >= 1 && int.parse(v!) <= 10000 ? null : '1–10000',
              ),
            ),
            const SizedBox(width: 12),
            Expanded(
              child: TextFormField(
                controller: _budget,
                keyboardType: TextInputType.number,
                decoration: const InputDecoration(labelText: 'Budget ₹ (optional)'),
                validator: (v) => (v ?? '').isEmpty || int.tryParse(v!) != null ? null : 'Rupees only',
              ),
            ),
          ]),
          const SizedBox(height: Space.sm),
          TextFormField(controller: _desc, maxLength: 2000, minLines: 2, maxLines: 5, decoration: const InputDecoration(labelText: 'Notes (optional)', alignLabelWithHint: true)),
          const SizedBox(height: Space.md),
          PrimaryButton(onPressed: _busy ? null : _save, busy: _busy, label: _busy ? 'Saving…' : 'Save event'),
        ]),
      ),
    );
  }
}

/// Event dashboard: budget vs committed vs paid, linked bookings, own expenses.
class EventDetailScreen extends ConsumerWidget {
  const EventDetailScreen({super.key, required this.id});
  final String id;

  Future<void> _addExpense(BuildContext context, WidgetRef ref) async {
    final title = TextEditingController(), amount = TextEditingController(), paid = TextEditingController(), vendor = TextEditingController();
    final key = GlobalKey<FormState>();
    final ok = await showDialog<bool>(
      context: context,
      builder: (c) => AlertDialog(
        title: const Text('Add expense'),
        content: Form(
          key: key,
          child: SingleChildScrollView(
            child: Column(mainAxisSize: MainAxisSize.min, children: [
              TextFormField(controller: title, maxLength: 120, decoration: const InputDecoration(labelText: 'What for?'), validator: (v) => (v ?? '').trim().isEmpty ? 'Required' : null),
              TextFormField(controller: amount, keyboardType: TextInputType.number, decoration: const InputDecoration(labelText: 'Amount ₹'), validator: (v) => int.tryParse(v ?? '') == null ? 'Rupees' : null),
              TextFormField(controller: paid, keyboardType: TextInputType.number, decoration: const InputDecoration(labelText: 'Paid so far ₹ (optional)'), validator: (v) => (v ?? '').isEmpty || int.tryParse(v!) != null ? null : 'Rupees'),
              TextFormField(controller: vendor, maxLength: 120, decoration: const InputDecoration(labelText: 'Paid to (optional)')),
            ]),
          ),
        ),
        actions: [
          TextButton(onPressed: () => Navigator.pop(c, false), child: const Text('Cancel')),
          FilledButton(onPressed: () => key.currentState!.validate() ? Navigator.pop(c, true) : null, child: const Text('Add')),
        ],
      ),
    );
    final body = {
      'title': title.text.trim(),
      'amount_minor': (int.tryParse(amount.text) ?? 0) * 100,
      if (paid.text.isNotEmpty) 'paid_minor': int.parse(paid.text) * 100,
      if (vendor.text.trim().isNotEmpty) 'vendor_name': vendor.text.trim(),
    };
    for (final c in [title, amount, paid, vendor]) {
      c.dispose();
    }
    if (ok == true && context.mounted && await runAction(context, () => ref.read(apiProvider).post<dynamic>('/events/$id/expenses', body: body), success: 'Expense added')) {
      ref.invalidate(eventBudgetProvider(id));
    }
  }

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final ev = ref.watch(eventDetailProvider(id));
    final v = ref.watch(eventBudgetProvider(id));
    return Scaffold(
      appBar: AppBar(title: Text(ev.value?['name'] as String? ?? 'Event'), actions: [
        IconButton(tooltip: 'Edit event', icon: const Icon(Icons.edit_outlined), onPressed: () => context.push('/events/$id/edit')),
        PopupMenuButton<String>(
          tooltip: 'More',
          itemBuilder: (_) => const [PopupMenuItem(value: 'delete', child: ListTile(leading: Icon(Icons.delete_outline_rounded), title: Text('Delete event')))],
          onSelected: (_) async {
            final ok = await showDialog<bool>(
              context: context,
              builder: (c) => AlertDialog(
                title: const Text('Delete this event?'),
                content: const Text('Bookings stay as they are; only the plan and expenses are removed.'),
                actions: [TextButton(onPressed: () => Navigator.pop(c, false), child: const Text('Keep')), FilledButton(style: FilledButton.styleFrom(backgroundColor: c.tokens.danger, foregroundColor: Colors.white), onPressed: () => Navigator.pop(c, true), child: const Text('Delete'))],
              ),
            );
            if (ok == true && context.mounted && await runAction(context, () => ref.read(apiProvider).delete<dynamic>('/events/$id'), success: 'Event deleted')) {
              ref.invalidate(eventsProvider);
              if (context.mounted) context.pop();
            }
          },
        ),
      ]),
      floatingActionButton: PressScale(child: FloatingActionButton.extended(onPressed: () => context.go('/search'), icon: const Icon(Icons.search_rounded), label: const Text('Find services'))),
      body: RefreshIndicator(
        onRefresh: () async {
          ref.invalidate(eventDetailProvider(id));
          ref.invalidate(eventBudgetProvider(id));
          await ref.read(eventBudgetProvider(id).future);
        },
        child: AsyncView(
          value: v,
          onRetry: () => ref.invalidate(eventBudgetProvider(id)),
          skeleton: SkeletonKind.detail,
          builder: (b) {
            final tk = context.tokens;
            final t = context.text;
            final util = b.utilization ?? 0;
            const pad = EdgeInsets.fromLTRB(Space.xxs, Space.xl, 0, Space.xs);
            return ListView(padding: const EdgeInsets.fromLTRB(Space.gutter, Space.sm, Space.gutter, 96), children: [
            Reveal(
              child: HeroPanel(
                padding: const EdgeInsets.all(Space.lg),
                motifColor: tk.celebrate,
                child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  if (ev.value != null) Text('${fmtDateTime(parseTime(ev.value!['starts_at']))} · ${ev.value!['guest_count']} guests', style: t.bodyMedium?.copyWith(color: tk.onHero.withValues(alpha: .85))),
                  const SizedBox(height: Space.sm),
                  Text(b.budget != null ? 'Budget ${b.budget!.formatted}' : 'Budget', style: t.titleLarge?.copyWith(color: tk.onHero, fontFeatures: tabular)),
                  if (b.budget != null) ...[
                    const SizedBox(height: Space.sm),
                    SmoothProgress(value: (util / 100).clamp(0, 1).toDouble(), minHeight: 8, color: util > 100 ? Palette.marigoldLight : Colors.white, backgroundColor: Colors.white.withValues(alpha: .2)),
                    const SizedBox(height: Space.xxs),
                    Text('${util.toStringAsFixed(0)}% used', style: t.bodySmall?.copyWith(color: tk.onHero.withValues(alpha: .8), fontFeatures: tabular)),
                  ],
                  const SizedBox(height: Space.xs),
                ]),
              ),
            ),
            const SizedBox(height: Space.sm),
            Reveal(
              index: 1,
              child: InfoBanner(
                icon: Icons.mail_outline_rounded,
                tone: Tone.brand,
                title: 'Digital invitation',
                text: 'Make a card and video to send on WhatsApp.',
                onTap: () => context.push('/events/$id/invitation'),
              ),
            ),
            const SizedBox(height: Space.sm),
            Reveal(
              index: 1,
              child: Card(
                child: Padding(
                  padding: const EdgeInsets.all(Space.md),
                  child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                    if (b.budget != null) KeyValue('Budget', b.budget!.formatted, bold: true),
                    KeyValue('Committed', b.total('committed')?.formatted ?? '₹0'),
                    KeyValue('Estimated total', b.total('estimated_total')?.formatted ?? '₹0'),
                    KeyValue('Paid', b.total('paid')?.formatted ?? '₹0', color: tk.success),
                    KeyValue('Still to pay', b.total('pending_dues')?.formatted ?? '₹0'),
                    if (b.total('remaining') != null) KeyValue('Left in budget', b.total('remaining')!.formatted, color: b.total('remaining')!.amountMinor < 0 ? tk.danger : null),
                  ]),
                ),
              ),
            ),
            if (b.categories.isNotEmpty) ...[
              const SectionHeader('By category', padding: pad),
              Card(
                child: Padding(
                  padding: const EdgeInsets.all(Space.md),
                  child: Column(children: [
                    for (final (i, c) in b.categories.indexed) ...[
                      if (i > 0) const SizedBox(height: Space.md),
                      Row(children: [
                        Expanded(child: Text(c.label, style: t.titleSmall)),
                        if (c.allocated.amountMinor > 0) Text('of ${c.allocated.formatted}', style: t.bodySmall?.copyWith(fontFeatures: tabular)),
                      ]),
                      const SizedBox(height: 4),
                      if (c.allocated.amountMinor > 0)
                        SmoothProgress(value: c.committed.amountMinor / c.allocated.amountMinor, minHeight: 5, backgroundColor: tk.neutralSoft),
                      const SizedBox(height: 4),
                      Align(alignment: Alignment.centerLeft, child: Text('Committed ${c.committed.formatted} · paid ${c.paid.formatted}', style: t.bodySmall?.copyWith(fontFeatures: tabular))),
                    ],
                  ]),
                ),
              ),
            ],
            const SectionHeader('Bookings', padding: pad),
            if (b.bookings.isEmpty) const InfoBanner(icon: Icons.link_rounded, tone: Tone.neutral, text: 'No bookings linked yet. Pick this event when you book a service.'),
            for (final (i, bk) in b.bookings.indexed)
              Padding(
                padding: const EdgeInsets.only(bottom: Space.xs),
                child: Reveal(
                  index: i,
                  child: TapCard(
                    padding: const EdgeInsets.all(Space.sm),
                    onTap: () => context.push('/booking/${bk.id}'),
                    child: Row(children: [
                      Expanded(
                        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                          Text(bk.service, maxLines: 1, overflow: TextOverflow.ellipsis, style: t.titleSmall),
                          Text('${bk.vendor} · ${fmtDateTime(bk.startsAt)}', maxLines: 2, overflow: TextOverflow.ellipsis, style: t.bodySmall),
                        ]),
                      ),
                      const SizedBox(width: Space.xs),
                      Flexible(
                        child: Column(crossAxisAlignment: CrossAxisAlignment.end, children: [
                          Text(bk.total.formatted, style: t.titleSmall?.copyWith(fontFeatures: tabular)),
                          const SizedBox(height: 4),
                          StatusChip(bk.status),
                        ]),
                      ),
                    ]),
                  ),
                ),
              ),
            SectionHeader('Other expenses', action: 'Add', onAction: () => _addExpense(context, ref), padding: pad),
            if (b.expenses.isEmpty) const InfoBanner(icon: Icons.receipt_outlined, tone: Tone.neutral, text: 'Track decorations, gifts or anything booked outside the app.'),
            if (b.expenses.isNotEmpty)
              GroupedList(indent: Space.md, children: [
            for (final x in b.expenses)
              ListTile(
                title: Text(x.title),
                subtitle: Text([if (x.vendor != null) x.vendor!, 'paid ${x.paid.formatted}'].join(' · ')),
                trailing: Row(mainAxisSize: MainAxisSize.min, children: [
                  Text(x.amount.formatted, style: const TextStyle(fontFeatures: tabular, fontWeight: FontWeight.w600)),
                  IconButton(
                    tooltip: 'Delete expense',
                    icon: const Icon(Icons.delete_outline_rounded),
                    onPressed: () async {
                      if (await runAction(context, () => ref.read(apiProvider).delete<dynamic>('/events/$id/expenses/${x.id}'))) ref.invalidate(eventBudgetProvider(id));
                    },
                  ),
                ]),
              ),
              ]),
          ]);
          },
        ),
      ),
    );
  }
}
