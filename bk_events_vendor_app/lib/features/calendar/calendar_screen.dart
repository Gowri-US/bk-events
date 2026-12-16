import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:intl/intl.dart';

import '../../core/format.dart';
import '../../core/widgets/common.dart';
import 'calendar_repository.dart';

/// V7: month view per resource with day dots; tap a day for its bookings, holds and blocks; block time.
class CalendarScreen extends ConsumerStatefulWidget {
  const CalendarScreen({super.key});
  @override
  ConsumerState<CalendarScreen> createState() => _CalendarScreenState();
}

class _CalendarScreenState extends ConsumerState<CalendarScreen> {
  late DateTime _month; // first of month, IST calendar
  late String _day;
  String? _resource; // null = all

  @override
  void initState() {
    super.initState();
    final now = toIst(DateTime.now());
    _month = DateTime.utc(now.year, now.month);
    _day = ymd(now);
  }

  String get _key => DateFormat('yyyy-MM').format(_month);

  void _shift(int months) => setState(() {
        _month = DateTime.utc(_month.year, _month.month + months);
        _day = ymd(_month);
      });

  @override
  Widget build(BuildContext context) {
    final cal = ref.watch(calendarProvider(_key));
    return Scaffold(
      appBar: AppBar(title: const Text('Calendar')),
      floatingActionButton: cal.value == null || cal.value!.resources.isEmpty
          ? null
          : PressScale(child: FloatingActionButton.extended(
              icon: const Icon(Icons.block),
              label: const Text('Block time'),
              onPressed: () => _blockSheet(cal.value!),
            )),
      body: RefreshIndicator(
        onRefresh: () => ref.refresh(calendarProvider(_key).future),
        child: ListView(padding: const EdgeInsets.fromLTRB(Space.md, Space.xs, Space.md, 104), children: [
          Row(children: [
            IconButton.filledTonal(tooltip: 'Previous month', onPressed: () => _shift(-1), icon: const Icon(Icons.chevron_left)),
            Expanded(child: FadeSwitch(alignment: Alignment.center, child: Text(DateFormat('MMMM yyyy').format(_month), key: ValueKey(_key), textAlign: TextAlign.center, style: context.text.titleLarge))),
            IconButton.filledTonal(tooltip: 'Next month', onPressed: () => _shift(1), icon: const Icon(Icons.chevron_right)),
          ]),
          AsyncView(
            value: cal,
            onRetry: () => ref.invalidate(calendarProvider(_key)),
            builder: (data) {
              if (data.resources.isEmpty) {
                return const EmptyState(icon: Icons.event_busy, title: 'Nothing to schedule yet', text: 'Add a hall, team or vehicle to your listing to use the calendar.');
              }
              final allocs = data.allocations.where((a) => _resource == null || a.resourceId == _resource).toList();
              final requests = data.requests;
              return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
                if (data.resources.length > 1)
                  SingleChildScrollView(
                    scrollDirection: Axis.horizontal,
                    child: Row(children: [
                      ChoiceChip(label: const Text('All'), selected: _resource == null, onSelected: (_) => setState(() => _resource = null)),
                      for (final r in data.resources)
                        Padding(
                          padding: const EdgeInsets.only(left: 6),
                          child: ChoiceChip(label: Text(r.name), selected: _resource == r.id, onSelected: (_) => setState(() => _resource = r.id)),
                        ),
                    ]),
                  ),
                const SizedBox(height: 8),
                Card(
                  child: Padding(
                    padding: const EdgeInsets.fromLTRB(Space.sm, Space.sm, Space.sm, Space.xs),
                    child: Column(children: [
                      FadeSwitch(child: _MonthGrid(key: ValueKey(_key), month: _month, selected: _day, marks: _marks(allocs, requests), onTap: (d) => setState(() => _day = d))),
                      const SizedBox(height: Space.xs),
                      const _Legend(),
                    ]),
                  ),
                ),
                const SizedBox(height: Space.lg),
                FadeSwitch(child: Text(DateFormat('EEEE, d MMMM').format(DateTime.parse(_day)), key: ValueKey(_day), style: context.text.titleMedium)),
                const SizedBox(height: Space.xs),
                FadeSwitch(child: Column(key: ValueKey('$_day$_resource'), crossAxisAlignment: CrossAxisAlignment.stretch, children: [
                  for (final (i, w) in _dayEntries(data, allocs, requests).indexed) Reveal(index: i, child: w),
                ])),
              ]);
            },
          ),
        ]),
      ),
    );
  }

  Map<String, Set<String>> _marks(List<Allocation> allocs, List<PendingRequest> requests) {
    final m = <String, Set<String>>{};
    for (final a in allocs) {
      for (final d in istDaysCovered(a.startAt, a.endAt)) {
        m.putIfAbsent(d, () => {}).add(a.kind);
      }
    }
    for (final r in requests) {
      for (final d in istDaysCovered(r.startAt, r.endAt)) {
        m.putIfAbsent(d, () => {}).add('request');
      }
    }
    return m;
  }

  List<Widget> _dayEntries(CalendarData data, List<Allocation> allocs, List<PendingRequest> requests) {
    final name = {for (final r in data.resources) r.id: r.name};
    final day = allocs.where((a) => istDaysCovered(a.startAt, a.endAt).contains(_day)).toList();
    final reqs = requests.where((r) => istDaysCovered(r.startAt, r.endAt).contains(_day)).toList();
    final inv = data.inventory.where((i) => i.date == _day && (_resource == null || i.resourceId == _resource)).toList();
    if (day.isEmpty && reqs.isEmpty && inv.isEmpty) {
      return [
        Container(
          padding: const EdgeInsets.all(Space.md),
          decoration: BoxDecoration(color: context.tokens.successSoft, borderRadius: Radii.rCard),
          child: Row(children: [
            Icon(Icons.wb_sunny_outlined, color: context.tokens.success),
            const SizedBox(width: Space.sm),
            Text('Free all day', style: context.text.titleSmall?.copyWith(color: context.tokens.onSuccessSoft)),
          ]),
        ),
      ];
    }
    String range(DateTime a, DateTime b) => '${fmtTime(a)} – ${fmtTime(b)}${istDayOf(a) != istDayOf(b.subtract(const Duration(seconds: 1))) ? ' (${fmtDay(b)})' : ''}';
    return [
      for (final i in inv)
        ListTile(leading: const IconTile(Icons.inventory_2_outlined, tone: Tone.neutral), title: Text(name[i.resourceId] ?? 'Inventory'), trailing: Text('${i.remaining} of ${i.total} free', style: context.text.labelLarge?.copyWith(fontFeatures: tabular))),
      for (final r in reqs)
        ListTile(
          leading: const IconTile(Icons.mark_email_unread_outlined, tone: Tone.waiting),
          title: Text('New request ${r.code}${r.guests != null ? ', ${r.guests} guests' : ''}'),
          subtitle: Text('${range(r.startAt, r.endAt)}, respond ${timeLeft(r.respondBy)}', style: context.text.bodySmall?.copyWith(fontFeatures: tabular)),
          onTap: () => context.push('/bookings/${r.id}'),
        ),
      for (final a in day)
        ListTile(
          leading: IconTile(_icon(a.kind), tone: _tone(a.kind)),
          title: Text(a.kind == 'block' ? 'Blocked: ${humanize(a.blockReason).toLowerCase()}' : '${a.kind == 'held' ? 'Held for payment' : 'Booked'} ${a.code ?? ''}'),
          subtitle: Text('${name[a.resourceId] ?? ''}, ${range(a.startAt, a.endAt)}', style: context.text.bodySmall?.copyWith(fontFeatures: tabular)),
          trailing: a.kind == 'block' ? IconButton(tooltip: 'Remove block', icon: const Icon(Icons.delete_outline), onPressed: () => _unblock(a)) : null,
          onTap: a.bookingId == null ? null : () => context.push('/bookings/${a.bookingId}'),
        ),
    ];
  }

  Future<void> _unblock(Allocation a) async {
    if (await runAction(context, () => deleteBlock(ref, a.id), success: 'Block removed')) ref.invalidate(calendarProvider(_key));
  }

  Future<void> _blockSheet(CalendarData data) async {
    final created = await showModalBottomSheet<bool>(
      context: context,
      isScrollControlled: true,
      builder: (_) => _BlockSheet(resources: data.resources, day: DateTime.parse(_day), initialResource: _resource ?? data.resources.first.id),
    );
    if (created == true) ref.invalidate(calendarProvider(_key));
  }
}

IconData _icon(String kind) => switch (kind) { 'block' => Icons.block, 'held' => Icons.hourglass_top, _ => Icons.event_available };
Tone _tone(String kind) => switch (kind) { 'block' => Tone.neutral, 'held' || 'request' => Tone.waiting, _ => Tone.success };
Color _color(BuildContext c, String kind) => switch (kind) {
      'block' => c.colors.outline,
      'held' => c.tokens.waiting,
      'request' => c.tokens.waiting.withValues(alpha: .6),
      _ => c.tokens.success,
    };

class _MonthGrid extends StatelessWidget {
  const _MonthGrid({super.key, required this.month, required this.selected, required this.marks, required this.onTap});
  final DateTime month;
  final String selected;
  final Map<String, Set<String>> marks;
  final ValueChanged<String> onTap;

  @override
  Widget build(BuildContext context) {
    final days = DateTime.utc(month.year, month.month + 1, 0).day;
    final lead = DateTime.utc(month.year, month.month).weekday % 7; // Sunday first
    final today = ymd(toIst(DateTime.now()));
    final cs = context.colors;
    return Column(children: [
      Row(children: [
        for (final w in ['S', 'M', 'T', 'W', 'T', 'F', 'S']) Expanded(child: Center(child: Text(w, style: context.text.labelSmall))),
      ]),
      const SizedBox(height: Space.xxs),
      GridView.count(
        crossAxisCount: 7,
        shrinkWrap: true,
        physics: const NeverScrollableScrollPhysics(),
        childAspectRatio: 1,
        children: [
          for (var i = 0; i < lead; i++) const SizedBox.shrink(),
          for (var d = 1; d <= days; d++)
            Builder(builder: (context) {
              final key = ymd(DateTime.utc(month.year, month.month, d));
              final kinds = marks[key] ?? const {};
              final isSel = key == selected;
              final isToday = key == today;
              return Padding(
                padding: const EdgeInsets.all(2),
                child: Material(
                  type: MaterialType.transparency,
                  child: InkWell(
                    borderRadius: Radii.rControl,
                    onTap: () => onTap(key),
                    child: AnimatedContainer(
                      duration: Motion.of(context, Motion.medium),
                      curve: Motion.standard,
                      decoration: BoxDecoration(
                        borderRadius: Radii.rControl,
                        // Booked (confirmed) dates are filled green so the month reads at a glance.
                        color: isSel ? cs.primary : (kinds.contains('confirmed') ? context.tokens.success : (kinds.isNotEmpty ? cs.surfaceContainerHigh.withValues(alpha: .7) : null)),
                        border: isToday && !isSel ? Border.all(color: cs.primary, width: 1.5) : null,
                      ),
                      child: Column(mainAxisAlignment: MainAxisAlignment.center, children: [
                        Text('$d',
                            style: context.text.bodyMedium?.copyWith(
                              color: isSel || kinds.contains('confirmed') ? cs.onPrimary : (isToday ? cs.primary : null),
                              fontWeight: kinds.isEmpty && !isToday ? FontWeight.w400 : FontWeight.w700,
                              fontFeatures: tabular,
                            )),
                        const SizedBox(height: 2),
                        SizedBox(
                          height: 5,
                          child: Row(mainAxisAlignment: MainAxisAlignment.center, children: [
                            for (final k in ['confirmed', 'held', 'request', 'block'])
                              if (kinds.contains(k))
                                Container(
                                  width: 5,
                                  height: 5,
                                  margin: const EdgeInsets.symmetric(horizontal: 1),
                                  decoration: BoxDecoration(shape: BoxShape.circle, color: isSel || kinds.contains('confirmed') ? cs.onPrimary : _color(context, k)),
                                ),
                          ]),
                        ),
                      ]),
                    ),
                  ),
                ),
              );
            }),
        ],
      ),
    ]);
  }
}
class _Legend extends StatelessWidget {
  const _Legend();
  @override
  Widget build(BuildContext context) => Wrap(spacing: Space.md, runSpacing: Space.xxs, alignment: WrapAlignment.center, children: [
        for (final (k, label) in [('confirmed', 'Booked'), ('held', 'Held'), ('request', 'Request'), ('block', 'Blocked')])
          Row(mainAxisSize: MainAxisSize.min, children: [
            Container(width: 8, height: 8, decoration: BoxDecoration(shape: BoxShape.circle, color: _color(context, k))),
            const SizedBox(width: 4),
            Text(label, style: Theme.of(context).textTheme.bodySmall),
          ]),
      ]);
}

/// Block a resource for a time range (entered in IST). Fails with 409 if it overlaps a held/confirmed booking.
class _BlockSheet extends ConsumerStatefulWidget {
  const _BlockSheet({required this.resources, required this.day, required this.initialResource});
  final List<CalResource> resources;
  final DateTime day;
  final String initialResource;
  @override
  ConsumerState<_BlockSheet> createState() => _BlockSheetState();
}

class _BlockSheetState extends ConsumerState<_BlockSheet> {
  late String _resource = widget.initialResource;
  late DateTime _from = widget.day;
  late DateTime _to = widget.day;
  bool _allDay = true;
  TimeOfDay _start = const TimeOfDay(hour: 9, minute: 0);
  TimeOfDay _end = const TimeOfDay(hour: 18, minute: 0);
  String _reason = blockReasons.first.$1;
  bool _busy = false;

  /// IST wall time → UTC instant.
  DateTime _instant(DateTime day, TimeOfDay t) => DateTime.utc(day.year, day.month, day.day, t.hour, t.minute).subtract(const Duration(hours: 5, minutes: 30));

  (DateTime, DateTime) get _range => _allDay
      ? (_instant(_from, const TimeOfDay(hour: 0, minute: 0)), _instant(_to.add(const Duration(days: 1)), const TimeOfDay(hour: 0, minute: 0)))
      : (_instant(_from, _start), _instant(_to, _end));

  Future<void> _pickDate(bool from) async {
    final d = await showDatePicker(context: context, initialDate: from ? _from : _to, firstDate: DateTime(2020), lastDate: DateTime(2100));
    if (d == null) return;
    setState(() {
      final utc = DateTime.utc(d.year, d.month, d.day);
      if (from) {
        _from = utc;
        if (_to.isBefore(utc)) _to = utc;
      } else {
        _to = utc;
      }
    });
  }

  Future<void> _pickTime(bool start) async {
    final t = await showTimePicker(context: context, initialTime: start ? _start : _end);
    if (t != null) setState(() => start ? _start = t : _end = t);
  }

  @override
  Widget build(BuildContext context) {
    final (s, e) = _range;
    final valid = e.isAfter(s);
    final df = DateFormat('d MMM');
    return Padding(
      padding: EdgeInsets.fromLTRB(Space.gutter, 0, Space.gutter, Space.lg + MediaQuery.of(context).viewInsets.bottom),
      child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        Text('Block time', style: context.text.titleLarge),
        const SizedBox(height: Space.xxs),
        Text('Customers can’t book this resource while it is blocked.', style: context.text.bodySmall),
        const SizedBox(height: 12),
        DropdownButtonFormField<String>(
          initialValue: _resource,
          decoration: const InputDecoration(labelText: 'Resource'),
          items: [for (final r in widget.resources) DropdownMenuItem(value: r.id, child: Text('${r.name} (${humanize(r.type)})'))],
          onChanged: (v) => setState(() => _resource = v ?? _resource),
        ),
        SwitchListTile(contentPadding: EdgeInsets.zero, title: const Text('All day'), value: _allDay, onChanged: (v) => setState(() => _allDay = v)),
        Row(children: [
          Expanded(child: OutlinedButton(onPressed: () => _pickDate(true), child: Text('From ${df.format(_from)}'))),
          const SizedBox(width: 8),
          Expanded(child: OutlinedButton(onPressed: () => _pickDate(false), child: Text('To ${df.format(_to)}'))),
        ]),
        if (!_allDay) ...[
          const SizedBox(height: 8),
          Row(children: [
            Expanded(child: OutlinedButton(onPressed: () => _pickTime(true), child: Text('Start ${_start.format(context)}'))),
            const SizedBox(width: 8),
            Expanded(child: OutlinedButton(onPressed: () => _pickTime(false), child: Text('End ${_end.format(context)}'))),
          ]),
        ],
        const SizedBox(height: 8),
        DropdownButtonFormField<String>(
          initialValue: _reason,
          decoration: const InputDecoration(labelText: 'Reason (not shown to customers)'),
          items: [for (final r in blockReasons) DropdownMenuItem(value: r.$1, child: Text(r.$2))],
          onChanged: (v) => setState(() => _reason = v ?? _reason),
        ),
        Collapse(show: !valid, child: Padding(padding: const EdgeInsets.only(top: 8), child: Text('End must be after start', style: TextStyle(color: context.colors.error)))),
        const SizedBox(height: 12),
        PrimaryButton(
          busy: _busy,
          label: _busy ? 'Saving…' : 'Block',
          onPressed: !valid || _busy
              ? null
              : () async {
                  setState(() => _busy = true);
                  final nav = Navigator.of(context);
                  final ok = await runAction(context, () => createBlock(ref, resourceId: _resource, start: s, end: e, reason: _reason), success: 'Time blocked');
                  if (!mounted) return;
                  setState(() => _busy = false);
                  if (ok) nav.pop(true);
                },

        ),
      ]),
    );
  }
}
