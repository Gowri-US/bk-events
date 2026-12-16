import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:intl/intl.dart';

import '../../core/api/api_exception.dart';
import '../../core/format.dart';
import '../../core/widgets/common.dart';
import '../events/events_repository.dart';
import '../service/service_repository.dart';
import 'booking_repository.dart';

/// C11 + C13: choose package, date/slot (per booking model), guests → server quote → details → book.
/// Availability and price are decided by the server; the app only collects the request.
class BookingFlowScreen extends ConsumerWidget {
  const BookingFlowScreen({super.key, required this.serviceId});
  final String serviceId;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final s = ref.watch(serviceProvider(serviceId));
    return s.when(
      loading: () => Scaffold(appBar: AppBar(title: const Text('Book')), body: const SkeletonView(kind: SkeletonKind.detail)),
      error: (e, _) => Scaffold(appBar: AppBar(title: const Text('Book')), body: ErrorPanel(error: e, onRetry: () => ref.invalidate(serviceProvider(serviceId)))),
      data: (d) => FadeIn(child: _Flow(s: d)),
    );
  }
}

class _Flow extends ConsumerStatefulWidget {
  const _Flow({required this.s});
  final ServiceDetail s;
  @override
  ConsumerState<_Flow> createState() => _FlowState();
}

class _FlowState extends ConsumerState<_Flow> {
  late final ServiceDetail s = widget.s;
  late final BookingRequest req = BookingRequest(serviceId: s.id, model: s.bookingModel)..packageId = s.packages.length == 1 ? s.packages.first.id : null;
  late DateTime _month = _firstOfMonth(DateTime.now().add(Duration(days: s.minLeadDays)));
  final _guests = TextEditingController();
  final _notes = TextEditingController();
  final _coupon = TextEditingController();
  final _addressLine = TextEditingController();
  String? _eventId;
  Quote? _quote;
  String? _idemKey; // one key per quote: retries can't create two bookings
  String? _error;
  bool _busy = false;
  Timer? _tick;

  bool get _needsAddress => s.bookingModel != 'SLOT' && s.bookingModel != 'ROOM_INVENTORY';
  Package? get _pkg => s.packages.where((p) => p.id == req.packageId).firstOrNull;
  bool get _needsGuests => _pkg?.priceModel == 'PER_PERSON' || s.bookingModel == 'CAPACITY' || s.guestsMax != null;

  static DateTime _firstOfMonth(DateTime d) => DateTime(d.year, d.month);

  @override
  void initState() {
    super.initState();
    _tick = Timer.periodic(const Duration(seconds: 1), (_) {
      if (mounted && _quote != null) setState(() {});
    });
  }

  @override
  void dispose() {
    _tick?.cancel();
    for (final c in [_guests, _notes, _coupon, _addressLine]) {
      c.dispose();
    }
    super.dispose();
  }

  void _changed(VoidCallback f) => setState(() {
        f();
        _quote = null; // any change needs a fresh server price
        _error = null;
      });

  String? get _incomplete {
    if (s.packages.isNotEmpty && req.packageId == null) return 'Choose a package';
    switch (s.bookingModel) {
      case 'SLOT':
        if (req.date == null || req.slot == null) return 'Pick a date and time slot';
      case 'ROOM_INVENTORY':
        if (req.date == null || req.checkOut == null) return 'Pick check-in and check-out';
      case 'TEAM' || 'VEHICLE':
        if (req.startAt == null || req.endAt == null) return 'Pick the date and time';
      default:
        if (req.date == null) return 'Pick a date';
    }
    if (_needsGuests && (int.tryParse(_guests.text) ?? 0) < 1) return 'Enter the number of guests';
    return null;
  }

  Future<void> _getQuote() async {
    req.guests = int.tryParse(_guests.text);
    req.coupon = _coupon.text.trim().isEmpty ? null : _coupon.text.trim().toUpperCase();
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      final q = await ref.read(bookingFlowRepositoryProvider).quote(req);
      setState(() {
        _quote = q;
        _idemKey = ref.read(bookingFlowRepositoryProvider).newKey();
      });
    } catch (e) {
      final err = ApiException.from(e);
      setState(() => _error = err.isConflict ? 'Not available for that date/time any more. Please pick another.' : err.toString());
      if (err.isConflict) ref.invalidate(calendarProvider);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _book() async {
    final q = _quote!;
    if (q.expired) {
      await _getQuote();
      return;
    }
    if (_needsAddress && _addressLine.text.trim().isEmpty) {
      setState(() => _error = 'Enter the event address');
      return;
    }
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      final b = await ref.read(bookingFlowRepositoryProvider).book(
            quoteId: q.id,
            idempotencyKey: _idemKey!,
            eventId: _eventId,
            notes: _notes.text,
            address: _addressLine.text.trim().isEmpty ? null : {'line1': _addressLine.text.trim(), if (s.city != null) 'city': s.city},
          );
      if (!mounted) return;
      context.pushReplacement('/booking/${b.id}/result?status=${b.status}&code=${b.code}');
    } catch (e) {
      final err = ApiException.from(e);
      setState(() {
        _error = switch (err.code) {
          'QUOTE_EXPIRED' => 'Prices were updated. Tap "Update price" to review the new total.',
          'SLOT_UNAVAILABLE' || 'CAPACITY_UNAVAILABLE' => 'Someone just booked this. Please pick another date or slot.',
          'RATE_LIMITED' => err.message,
          _ => err.toString(),
        };
        if (err.code == 'QUOTE_EXPIRED' || err.isConflict) _quote = null;
      });
      if (err.isConflict) ref.invalidate(calendarProvider);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final t = context.text;
    final tk = context.tokens;
    final cs = context.colors;
    final incomplete = _incomplete;
    final q = _quote;
    var step = 0;
    return Scaffold(
      appBar: AppBar(title: Text(s.title, overflow: TextOverflow.ellipsis)),
      body: ListView(padding: const EdgeInsets.fromLTRB(Space.gutter, Space.xs, Space.gutter, Space.xxxl), children: [
        if (s.packages.isNotEmpty) ...[
          _StepHeader(number: ++step, title: 'Package', done: req.packageId != null),
          RadioGroup<String>(
            groupValue: req.packageId,
            onChanged: (v) => _changed(() => req.packageId = v),
            child: Column(children: [
              for (final p in s.packages)
                Padding(
                  padding: const EdgeInsets.only(bottom: Space.xs),
                  child: _ChoiceCard(
                    selected: req.packageId == p.id,
                    child: RadioListTile<String>(
                      value: p.id,
                      title: Text(p.name, style: t.titleSmall),
                      subtitle: Text('${p.price.formatted} ${p.unit}'.trim(), style: t.bodyMedium?.copyWith(color: cs.primary, fontWeight: FontWeight.w600, fontFeatures: tabular)),
                    ),
                  ),
                ),
            ]),
          ),
          if (s.addons.isNotEmpty) ...[
            const SizedBox(height: Space.sm),
            Text('Add-ons (optional)', style: t.titleSmall),
            const SizedBox(height: Space.xxs),
            Card(
              child: Column(children: [
                for (final (i, a) in s.addons.indexed) ...[
                  if (i > 0) const Divider(indent: Space.md, endIndent: Space.md),
                  Padding(
                    padding: const EdgeInsets.fromLTRB(Space.md, Space.xxs, Space.xxs, Space.xxs),
                    child: Row(children: [
                      Expanded(
                        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                          Text(a.name, style: t.bodyMedium),
                          Text(a.price.formatted, style: t.bodySmall?.copyWith(fontFeatures: tabular)),
                        ]),
                      ),
                      IconButton(tooltip: 'Fewer', onPressed: (req.addons[a.id] ?? 0) == 0 ? null : () => _changed(() => req.addons[a.id] = (req.addons[a.id] ?? 0) - 1), icon: const Icon(Icons.remove_circle_outline_rounded)),
                      SizedBox(
                        width: 22,
                        child: FadeSwitch(
                          alignment: Alignment.center,
                          child: Text('${req.addons[a.id] ?? 0}', key: ValueKey(req.addons[a.id] ?? 0), textAlign: TextAlign.center, style: t.titleSmall?.copyWith(fontFeatures: tabular)),
                        ),
                      ),
                      IconButton(tooltip: 'More', color: cs.primary, onPressed: a.maxQty != null && (req.addons[a.id] ?? 0) >= a.maxQty! ? null : () => _changed(() => req.addons[a.id] = (req.addons[a.id] ?? 0) + 1), icon: const Icon(Icons.add_circle_rounded)),
                    ]),
                  ),
                ],
              ]),
            ),
          ],
          const SizedBox(height: Space.md),
        ],
        _StepHeader(number: ++step, title: 'When', done: incomplete == null || incomplete == 'Enter the number of guests'),
        _WhenPicker(s: s, req: req, month: _month, onMonth: (m) => setState(() => _month = m), onChanged: _changed),
        if (_needsGuests) ...[
          const SizedBox(height: Space.md),
          TextField(
            controller: _guests,
            keyboardType: TextInputType.number,
            inputFormatters: [FilteringTextInputFormatter.digitsOnly, LengthLimitingTextInputFormatter(5)],
            decoration: InputDecoration(labelText: 'Number of guests', prefixIcon: const Icon(Icons.groups_rounded), helperText: s.guestsMax != null ? 'Up to ${s.guestsMax}' : null),
            onChanged: (_) => _changed(() {}),
          ),
        ],
        if (q != null) ...[
          const SizedBox(height: Space.lg),
          Reveal(key: ValueKey(q.id), child: _QuoteCard(q: q)),
          _StepHeader(number: ++step, title: 'Event details', done: false),
          _EventPicker(selected: _eventId, onChanged: (v) => setState(() => _eventId = v)),
          if (_needsAddress) ...[
            const SizedBox(height: Space.sm),
            TextField(controller: _addressLine, textCapitalization: TextCapitalization.sentences, decoration: const InputDecoration(labelText: 'Event address (venue / home)', prefixIcon: Icon(Icons.place_outlined))),
          ],
          const SizedBox(height: Space.sm),
          TextField(controller: _notes, maxLines: 3, maxLength: 2000, decoration: const InputDecoration(labelText: 'Notes for the vendor (optional)', alignLabelWithHint: true)),
          if (q.onlinePayment) Row(children: [
            Expanded(child: TextField(controller: _coupon, textCapitalization: TextCapitalization.characters, decoration: const InputDecoration(labelText: 'Coupon code', prefixIcon: Icon(Icons.local_offer_outlined)))),
            const SizedBox(width: Space.xs),
            PressScale(child: OutlinedButton(onPressed: _busy ? null : _getQuote, child: const Text('Apply'))),
          ]),
        ],
        Collapse(
          show: _error != null,
          child: Padding(padding: const EdgeInsets.only(top: Space.md), child: InfoBanner(icon: Icons.info_outline_rounded, tone: Tone.danger, text: _error ?? '')),
        ),
      ]),
      bottomNavigationBar: StickyCta(
        leading: q == null
            ? FadeSwitch(child: Text(incomplete ?? 'Ready to check price', key: ValueKey(incomplete), maxLines: 2, overflow: TextOverflow.ellipsis, style: t.bodyMedium?.copyWith(color: tk.muted)))
            : Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.start, children: [
                FittedBox(
                  fit: BoxFit.scaleDown,
                  alignment: Alignment.centerLeft,
                  child: TweenAnimationBuilder<double>(
                    tween: Tween(begin: .92, end: 1),
                    key: ValueKey(q.id),
                    duration: Motion.of(context, Motion.long),
                    curve: Motion.spring,
                    builder: (_, v, c) => Transform.scale(scale: v, alignment: Alignment.centerLeft, child: c),
                    child: Text(q.total.formatted, style: t.titleLarge?.copyWith(color: cs.primary, fontWeight: FontWeight.w800, fontFeatures: tabular)),
                  ),
                ),
                Row(children: [
                  Icon(q.expired ? Icons.timer_off_outlined : Icons.timer_outlined, size: 13, color: q.expired ? tk.danger : tk.waiting),
                  const SizedBox(width: 3),
                  Flexible(
                    child: Text(q.expired ? 'Price expired' : 'Price held ${timeLeft(q.expiresAt)}',
                        maxLines: 1, overflow: TextOverflow.ellipsis, style: t.bodySmall?.copyWith(color: q.expired ? tk.danger : tk.onWaitingSoft, fontFeatures: tabular)),
                  ),
                ]),
              ]),
        child: PrimaryButton(
          onPressed: _busy || incomplete != null ? null : (q == null || q.expired ? _getQuote : _book),
          busy: _busy,
          label: _busy ? 'Please wait…' : q == null ? 'Check price' : q.expired ? 'Update price' : (s.instantBook ? 'Book now' : 'Send request'),
        ),
      ),
    );
  }
}

/// Date/slot/time inputs, driven by the category's booking model.
class _WhenPicker extends ConsumerWidget {
  const _WhenPicker({required this.s, required this.req, required this.month, required this.onMonth, required this.onChanged});
  final ServiceDetail s;
  final BookingRequest req;
  final DateTime month;
  final ValueChanged<DateTime> onMonth;
  final void Function(VoidCallback) onChanged;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    if (s.bookingModel == 'TEAM' || s.bookingModel == 'VEHICLE') return _TimeRange(req: req, minLead: s.minLeadDays, onChanged: onChanged);
    final key = DateFormat('yyyy-MM').format(month);
    final cal = ref.watch(calendarProvider((s.id, key)));
    final day = cal.value?.days.where((d) => d.date == req.date).firstOrNull;
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      Card(
        child: Padding(
          padding: const EdgeInsets.fromLTRB(Space.xs, Space.xs, Space.xs, Space.sm),
          child: Column(children: [
            Row(children: [
              IconButton(tooltip: 'Previous month', onPressed: month.isAfter(DateTime(DateTime.now().year, DateTime.now().month)) ? () => onMonth(DateTime(month.year, month.month - 1)) : null, icon: const Icon(Icons.chevron_left_rounded)),
              Expanded(child: FadeSwitch(alignment: Alignment.center, child: Text(DateFormat('MMMM yyyy').format(month), key: ValueKey(month), textAlign: TextAlign.center, style: Theme.of(context).textTheme.titleMedium))),
              IconButton(tooltip: 'Next month', onPressed: () => onMonth(DateTime(month.year, month.month + 1)), icon: const Icon(Icons.chevron_right_rounded)),
            ]),
            cal.when(
              loading: () => const Padding(padding: EdgeInsets.all(Space.xs), child: Skeleton(height: 240)),
              error: (e, _) => ErrorPanel(error: e, compact: true, onRetry: () => ref.invalidate(calendarProvider((s.id, key)))),
              data: (c) => FadeIn(
                key: ValueKey(key),
                child: _MonthGrid(
                month: month,
                days: {for (final d in c.days) d.date: d},
                selected: req.date,
                rangeEnd: req.checkOut,
                onFull: (d) => _onFullDay(context, c.days, d, (n) => onChanged(() {
                  req.date = n;
                  req.checkOut = null;
                  req.slot = null;
                })),
                onTap: (d) => onChanged(() {
                  if (s.bookingModel == 'ROOM_INVENTORY' && req.date != null && req.checkOut == null && d.compareTo(req.date!) > 0) {
                    req.checkOut = d;
                  } else {
                    req.date = d;
                    req.checkOut = null;
                    req.slot = null;
                  }
                }),
                ),
              ),
            ),
            const _Legend(),
          ]),
        ),
      ),
      if (s.bookingModel == 'SLOT' && day != null) ...[
        if (day.partlyBooked) ...[
          const SizedBox(height: Space.sm),
          InfoBanner(
            icon: Icons.event_busy_rounded,
            tone: Tone.waiting,
            text: '${day.slots.where((x) => x.status == 'booked').map((x) => x.name ?? fmtTime(x.startAt)).join(', ')} already booked on this day. '
                'You can still pick ${day.slots.where((x) => x.status != 'booked').map((x) => x.name ?? fmtTime(x.startAt)).join(' or ')}.',
          ),
        ],
        const SizedBox(height: Space.md),
        Text('Time slot', style: Theme.of(context).textTheme.titleSmall),
        const SizedBox(height: Space.xs),
        if (day.slots.isEmpty) Text('No slots on this day.', style: TextStyle(color: context.tokens.muted)),
        Wrap(spacing: Space.xs, runSpacing: Space.xs, children: [
          for (final sl in day.slots)
            ChoiceChip(
              label: Text('${sl.name ?? ''} ${fmtTime(sl.startAt)}–${fmtTime(sl.endAt)}${sl.status == 'booked' ? ' · booked' : sl.pendingRequests > 0 ? ' · ${sl.pendingRequests} pending' : ''}'.trim()),
              selected: req.slot == sl.key,
              onSelected: sl.status == 'booked' ? null : (_) => onChanged(() => req.slot = sl.key),
            ),
        ]),
      ],
      if (s.bookingModel == 'ROOM_INVENTORY')
        Padding(
          padding: const EdgeInsets.only(top: Space.sm),
          child: InfoBanner(
            icon: Icons.hotel_rounded,
            tone: Tone.brand,
            text: req.date == null ? 'Tap your check-in date' : req.checkOut == null ? 'Now tap your check-out date' : 'Check-in ${req.date} · check-out ${req.checkOut}',
          ),
        ),
      if (day != null && day.remaining != null)
        Padding(
          padding: const EdgeInsets.only(top: Space.xs),
          child: Row(children: [
            Icon(Icons.local_fire_department_outlined, size: 16, color: context.tokens.waiting),
            const SizedBox(width: 4),
            Expanded(child: Text('${day.remaining} left on this day', style: TextStyle(color: context.tokens.onWaitingSoft))),
          ]),
        ),
    ]);
  }
}

/// Fully booked day tapped: say so and offer the next free date in this month (or the next month).
void _onFullDay(BuildContext context, List<CalendarDay> days, String date, ValueChanged<String> pick) {
  String fmtDayKey(String k) => DateFormat('d MMM').format(DateTime.parse(k));
  final next = nextAvailableAfter(days, date);
  ScaffoldMessenger.of(context)
    ..hideCurrentSnackBar()
    ..showSnackBar(SnackBar(
      content: Text(next == null
          ? 'All sessions on ${fmtDayKey(date)} are booked. Try next month.'
          : 'All sessions on ${fmtDayKey(date)} are booked. Next available: ${fmtDayKey(next)}.'),
      action: next == null ? null : SnackBarAction(label: 'Pick', onPressed: () => pick(next)),
    ));
}

class _MonthGrid extends StatelessWidget {
  const _MonthGrid({required this.month, required this.days, required this.selected, required this.rangeEnd, required this.onTap, this.onFull});
  final DateTime month;
  final Map<String, CalendarDay> days;
  final String? selected, rangeEnd;
  final ValueChanged<String> onTap;

  /// Tap on a fully booked (greyed) day: explain and offer the next free date.
  final ValueChanged<String>? onFull;

  @override
  Widget build(BuildContext context) {
    final count = DateTime(month.year, month.month + 1, 0).day;
    final lead = DateTime(month.year, month.month).weekday % 7;
    return Column(children: [
      Row(children: [for (final w in ['S', 'M', 'T', 'W', 'T', 'F', 'S']) Expanded(child: Center(child: Text(w, style: context.text.labelSmall)))]),
      const SizedBox(height: 4),
      GridView.count(
        crossAxisCount: 7,
        shrinkWrap: true,
        physics: const NeverScrollableScrollPhysics(),
        children: [
          for (var i = 0; i < lead; i++) const SizedBox.shrink(),
          for (var d = 1; d <= count; d++)
            Builder(builder: (context) {
              final key = DateFormat('yyyy-MM-dd').format(DateTime(month.year, month.month, d));
              final day = days[key];
              final ok = day?.selectable ?? false;
              final isSel = key == selected || key == rangeEnd || (selected != null && rangeEnd != null && key.compareTo(selected!) > 0 && key.compareTo(rangeEnd!) < 0);
              final tk = context.tokens;
              final cs = context.colors;
              final edge = key == selected || key == rangeEnd;
              final full = day?.fullyBooked ?? false;
              final partly = day?.partlyBooked ?? false;
              final color = switch (day?.status) { 'available' => tk.success, 'requested' || 'limited' => tk.waiting, 'on_request' => tk.info, _ => null };
              return Semantics(
                button: ok,
                label: '$key ${full ? 'fully booked' : partly ? 'partly booked' : day?.status ?? 'unavailable'}',
                child: InkWell(
                  customBorder: const CircleBorder(),
                  onTap: ok ? () => onTap(key) : (full && onFull != null ? () => onFull!(key) : null),
                  child: AnimatedContainer(
                    duration: Motion.of(context, Motion.medium),
                    curve: Motion.emphasized,
                    margin: EdgeInsets.all(edge ? 2 : 3),
                    decoration: BoxDecoration(shape: BoxShape.circle, color: edge ? cs.primary : (isSel ? cs.primaryContainer : (full ? tk.muted.withValues(alpha: .18) : null))),
                    child: Column(mainAxisAlignment: MainAxisAlignment.center, children: [
                      Text('$d',
                          style: TextStyle(
                            color: edge ? cs.onPrimary : (isSel ? cs.onPrimaryContainer : (ok ? cs.onSurface : tk.muted.withValues(alpha: .45))),
                            fontWeight: ok ? FontWeight.w600 : null,
                            fontFeatures: tabular,
                            decoration: ok || full ? null : TextDecoration.lineThrough,
                          )),
                      if (color != null && !isSel)
                        Row(mainAxisSize: MainAxisSize.min, children: [
                          Container(width: 5, height: 5, decoration: BoxDecoration(shape: BoxShape.circle, color: color)),
                          if (partly) Container(margin: const EdgeInsets.only(left: 2), width: 5, height: 5, decoration: BoxDecoration(shape: BoxShape.circle, color: tk.muted.withValues(alpha: .6))),
                        ]),
                    ]),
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
  Widget build(BuildContext context) => Padding(
        padding: const EdgeInsets.only(top: Space.xs),
        child: Wrap(spacing: 14, runSpacing: 4, children: [
          for (final (c, l) in [
            (context.tokens.success, 'Available'),
            (context.tokens.muted.withValues(alpha: .6), 'Partly booked'),
            (context.tokens.muted.withValues(alpha: .25), 'Fully booked'),
            (context.tokens.waiting, 'Others requested'),
            (context.tokens.info, 'On request'),
          ])
            Row(mainAxisSize: MainAxisSize.min, children: [Container(width: 8, height: 8, decoration: BoxDecoration(shape: BoxShape.circle, color: c)), const SizedBox(width: 4), Text(l, style: Theme.of(context).textTheme.bodySmall)]),
        ]),
      );
}

class _TimeRange extends StatelessWidget {
  const _TimeRange({required this.req, required this.minLead, required this.onChanged});
  final BookingRequest req;
  final int minLead;
  final void Function(VoidCallback) onChanged;

  Future<DateTime?> _pick(BuildContext context, DateTime? current) async {
    final first = DateTime.now().add(Duration(days: minLead));
    final d = await showDatePicker(context: context, firstDate: first, lastDate: first.add(const Duration(days: 730)), initialDate: current ?? first);
    if (d == null || !context.mounted) return null;
    final t = await showTimePicker(context: context, initialTime: current == null ? const TimeOfDay(hour: 10, minute: 0) : TimeOfDay.fromDateTime(current));
    if (t == null) return null;
    // Times are entered in IST regardless of the phone's zone.
    return DateTime.utc(d.year, d.month, d.day, t.hour, t.minute).subtract(const Duration(hours: 5, minutes: 30));
  }

  @override
  Widget build(BuildContext context) => GroupedList(children: [
        ListTile(
          leading: const IconTile(Icons.schedule_rounded),
          trailing: const Icon(Icons.chevron_right_rounded),
          title: const Text('Start'),
          subtitle: Text(req.startAt == null ? 'Choose date & time' : fmtDateTime(req.startAt)),
          onTap: () async {
            final v = await _pick(context, req.startAt);
            if (v != null) onChanged(() => (req.startAt = v, req.endAt ??= v.add(const Duration(hours: 4))));
          },
        ),
        ListTile(
          leading: const IconTile(Icons.schedule_outlined),
          trailing: const Icon(Icons.chevron_right_rounded),
          title: const Text('End'),
          subtitle: Text(req.endAt == null ? 'Choose date & time' : fmtDateTime(req.endAt)),
          onTap: () async {
            final v = await _pick(context, req.endAt ?? req.startAt);
            if (v != null) onChanged(() => req.endAt = v);
          },
        ),
      ]);
}

class _QuoteCard extends StatelessWidget {
  const _QuoteCard({required this.q});
  final Quote q;
  @override
  Widget build(BuildContext context) => Card(
        child: Padding(
          padding: const EdgeInsets.all(Space.md),
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Row(children: [
              const IconTile(Icons.receipt_long_rounded, size: 34),
              const SizedBox(width: Space.sm),
              Expanded(child: Text('Price summary', style: Theme.of(context).textTheme.titleMedium)),
            ]),
            const SizedBox(height: Space.xs),
            Text('${fmtDateTime(q.startsAt)} – ${fmtTime(q.endsAt)}${q.slotName != null ? ' · ${q.slotName}' : ''}', style: TextStyle(color: context.tokens.muted)),
            const Divider(height: Space.xl),
            for (final l in q.lines.where((l) => l.type != 'FEE' && l.type != 'DISCOUNT')) KeyValue(l.qty == 1 ? l.name : '${l.name} × ${l.qty % 1 == 0 ? l.qty.toInt() : l.qty}', l.amount.formatted),
            if (q.tax.amountMinor > 0) KeyValue('GST', q.tax.formatted),
            if (q.fee.amountMinor > 0) KeyValue('Convenience fee (incl. GST)', q.fee.formatted),
            if (q.discount.amountMinor > 0) KeyValue('Coupon discount', '− ${q.discount.formatted}', color: context.tokens.success),
            const Divider(height: Space.xl),
            KeyValue('Total', q.total.formatted, bold: true),
            const SizedBox(height: Space.xs),
            if (!q.onlinePayment) Text('Nothing to pay now. You pay the vendor directly.', style: TextStyle(color: context.tokens.muted)),
            for (final p in q.onlinePayment ? q.schedule : const <({String kind, Money amount, DateTime? dueAt})>[])
              KeyValue(
                switch (p.kind) { 'ADVANCE' => 'Pay now (advance)', 'BALANCE' => 'Balance due ${p.dueAt == null ? '' : fmtDate(p.dueAt)}', _ => 'Pay in full now' },
                p.amount.formatted,
              ),
          ]),
        ),
      );
}

class _EventPicker extends ConsumerWidget {
  const _EventPicker({required this.selected, required this.onChanged});
  final String? selected;
  final ValueChanged<String?> onChanged;
  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final events = ref.watch(eventsProvider).value?.where((e) => e.upcoming).toList() ?? const [];
    if (events.isEmpty) return const SizedBox.shrink();
    return DropdownButtonFormField<String?>(
      initialValue: selected,
      decoration: const InputDecoration(labelText: 'Add to my event (optional)', prefixIcon: Icon(Icons.event_note_outlined)),
      items: [const DropdownMenuItem<String?>(value: null, child: Text('None')), for (final e in events) DropdownMenuItem<String?>(value: e.id, child: Text('${e.name} · ${fmtDate(e.startsAt)}'))],
      onChanged: onChanged,
    );
  }
}

/// Numbered step header for the booking flow (the steps really are a sequence).
class _StepHeader extends StatelessWidget {
  const _StepHeader({required this.number, required this.title, required this.done});
  final int number;
  final String title;
  final bool done;

  @override
  Widget build(BuildContext context) {
    final cs = context.colors;
    return Padding(
      padding: const EdgeInsets.only(top: Space.md, bottom: Space.sm),
      child: Row(children: [
        AnimatedContainer(
          duration: Motion.of(context, Motion.medium),
          curve: Motion.standard,
          width: 26,
          height: 26,
          alignment: Alignment.center,
          decoration: BoxDecoration(shape: BoxShape.circle, color: done ? cs.primary : cs.primaryContainer),
          child: FadeSwitch(
            alignment: Alignment.center,
            child: done
                ? Icon(Icons.check_rounded, key: const ValueKey('done'), size: 16, color: cs.onPrimary)
                : Text('$number', key: const ValueKey('n'), style: context.text.labelMedium?.copyWith(color: cs.onPrimaryContainer, fontFeatures: tabular)),
          ),
        ),
        const SizedBox(width: Space.sm),
        Expanded(child: Text(title, style: context.text.titleMedium)),
      ]),
    );
  }
}

/// Card whose border lights up in the brand colour when selected.
class _ChoiceCard extends StatelessWidget {
  const _ChoiceCard({required this.selected, required this.child});
  final bool selected;
  final Widget child;

  @override
  Widget build(BuildContext context) {
    final tk = context.tokens;
    final cs = context.colors;
    return PressScale(
      scale: .985,
      child: AnimatedContainer(
        duration: Motion.of(context, Motion.medium),
        curve: Motion.standard,
        decoration: BoxDecoration(
          color: selected ? cs.primaryContainer.withValues(alpha: context.isDark ? .35 : .45) : tk.card,
          borderRadius: Radii.rCard,
          border: Border.all(color: selected ? cs.primary : tk.hairline, width: selected ? 1.6 : 1),
        ),
        child: Material(type: MaterialType.transparency, borderRadius: Radii.rCard, clipBehavior: Clip.antiAlias, child: child),
      ),
    );
  }
}
