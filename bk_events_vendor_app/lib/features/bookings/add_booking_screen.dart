import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../core/api/api_exception.dart';
import '../../core/format.dart';
import '../../core/ids.dart';
import '../../core/providers.dart';
import '../../core/widgets/common.dart';
import '../listings/listing_repository.dart';
import 'booking_repository.dart';

/// What the vendor entered for an offline / walk-in booking. The server prices it, checks availability and
/// reserves the slot in the database (same booking engine as the customer app) — nothing is decided here.
class OfflineBookingForm {
  String? serviceId, model, date, slot, checkOut, name, phone, notes;
  TimeOfDay? start, end;
  int? guests, qty;

  static final _phone = RegExp(r'^[6-9]\d{9}$');

  /// First problem that stops a quote, or null.
  String? get problem {
    if (serviceId == null || model == null) return 'Choose a listing';
    if (model == 'QUOTE_ONLY') return 'Quote-only listings are booked through quote requests';
    if (date == null) return 'Choose a date';
    if (model == 'SLOT' && slot == null) return 'Choose a session';
    if (model == 'ROOM_INVENTORY' && (checkOut == null || checkOut!.compareTo(date!) <= 0)) return 'Choose a check-out date after check-in';
    if ((model == 'TEAM' || model == 'VEHICLE') && (start == null || end == null || _min(end!) <= _min(start!))) return 'End time must be after start time';
    return null;
  }

  /// Problem with the customer fields (needed only to book, not to see the price).
  String? get customerProblem {
    if ((name ?? '').trim().length < 2) return 'Enter the customer name';
    if (!_phone.hasMatch(phone ?? '')) return 'Mobile number must be exactly 10 digits';
    return null;
  }

  static int _min(TimeOfDay t) => t.hour * 60 + t.minute;

  /// IST wall time on [date] → UTC ISO string.
  static String _iso(String date, TimeOfDay t) =>
      DateTime.parse('${date}T${t.hour.toString().padLeft(2, '0')}:${t.minute.toString().padLeft(2, '0')}:00+05:30').toUtc().toIso8601String();

  Map<String, dynamic> quoteBody() => {
        'service_id': serviceId,
        if (model == 'ROOM_INVENTORY') ...{'check_in': date, 'check_out': checkOut, 'qty': qty ?? 1}
        else if (model == 'TEAM' || model == 'VEHICLE') ...{'start_at': _iso(date!, start!), 'end_at': _iso(date!, end!)}
        else ...{'date': date, 'slot': ?slot},
        'guests': ?guests,
      };

  Map<String, dynamic> bookingBody() => {
        ...quoteBody(),
        'customer_name': name!.trim(),
        'customer_phone': phone,
        if ((notes ?? '').trim().isNotEmpty) 'customer_notes': notes!.trim(),
      };
}

/// Public month calendar of one listing (per-slot status), same data the customer app shows.
final _slotDayProvider = FutureProvider.autoDispose.family<List<({String key, String label, bool booked})>, (String, String)>((ref, args) async {
  final (serviceId, date) = args;
  final r = await ref.watch(apiProvider).get<Map<String, dynamic>>('/services/$serviceId/calendar', query: {'month': date.substring(0, 7)});
  final day = (r['days'] as List).cast<Map<String, dynamic>>().where((d) => d['date'] == date).firstOrNull;
  return [
    for (final s in (day?['slots'] as List? ?? const []).cast<Map<String, dynamic>>())
      (
        key: s['key'] as String,
        label: '${s['name'] is Map ? (s['name'] as Map)['en'] ?? '' : s['name'] ?? ''} ${fmtTime(parseTime(s['start_at']))}–${fmtTime(parseTime(s['end_at']))}'.trim(),
        booked: s['status'] == 'booked',
      ),
  ];
});

/// V3+: vendor adds their own (offline / walk-in) booking.
class AddBookingScreen extends ConsumerStatefulWidget {
  const AddBookingScreen({super.key});
  @override
  ConsumerState<AddBookingScreen> createState() => _AddBookingScreenState();
}

class _AddBookingScreenState extends ConsumerState<AddBookingScreen> {
  final f = OfflineBookingForm();
  Map<String, dynamic>? _quote;
  String? _error;
  bool _busy = false;
  // One key per filled-in form: a retry after a network error can't create a second booking.
  String _key = newIdempotencyKey();

  void _changed(VoidCallback fn) => setState(() {
        fn();
        _quote = null;
        _error = null;
        _key = newIdempotencyKey();
      });

  Future<void> _pickDate({bool checkOut = false}) async {
    final today = toIst(DateTime.now());
    final first = DateTime(today.year, today.month, today.day);
    final picked = await showDatePicker(context: context, firstDate: first, lastDate: first.add(const Duration(days: 540)), initialDate: first);
    if (picked == null) return;
    _changed(() {
      if (checkOut) {
        f.checkOut = ymd(picked);
      } else {
        f.date = ymd(picked);
        f.slot = null;
      }
    });
  }

  Future<void> _pickTime(bool start) async {
    final t = await showTimePicker(context: context, initialTime: (start ? f.start : f.end) ?? const TimeOfDay(hour: 10, minute: 0));
    if (t != null) _changed(() => start ? f.start = t : f.end = t);
  }

  Future<void> _run(Future<void> Function() action) async {
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      await action();
    } catch (e) {
      final err = ApiException.from(e);
      setState(() => _error = err.code == 'SLOT_UNAVAILABLE' || err.code == 'CAPACITY_UNAVAILABLE' || err.isConflict ? 'That date/session is already booked. Pick another.' : err.toString());
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _price() => _run(() async {
        final q = await ref.read(apiProvider).post<Map<String, dynamic>>('/vendor/bookings/quote', body: f.quoteBody());
        setState(() => _quote = q);
      });

  Future<void> _book() => _run(() async {
        final r = await ref.read(apiProvider).post<Map<String, dynamic>>('/vendor/bookings', body: f.bookingBody(), idempotencyKey: _key);
        ref.invalidate(bookingListProvider);
        ref.invalidate(pendingRequestsCountProvider);
        if (!mounted) return;
        ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text('Booking ${r['code']} added and confirmed')));
        context.pushReplacement('/bookings/${r['id']}');
      });

  @override
  Widget build(BuildContext context) {
    final listings = ref.watch(listingsProvider);
    final model = f.model;
    final problem = f.problem;
    final total = Money.fromJson(_quote?['total']);
    return Scaffold(
      appBar: AppBar(title: const Text('Add booking')),
      body: AsyncView(
        value: listings,
        onRetry: () => ref.invalidate(listingsProvider),
        builder: (all) {
          final live = all.where((s) => s.status == 'PUBLISHED').toList();
          if (live.isEmpty) return const EmptyState(icon: Icons.storefront_outlined, title: 'No live listings', text: 'Publish a listing first. Offline bookings use its prices and calendar.');
          return ListView(padding: const EdgeInsets.all(Space.gutter), children: [
            const InfoBanner(
              icon: Icons.storefront_outlined,
              tone: Tone.brand,
              text: 'For walk-in or phone customers. The date is reserved the moment you add it, exactly like an app booking, and the customer is paid offline.',
            ),
            const SizedBox(height: Space.lg),
            DropdownButtonFormField<String>(
              initialValue: f.serviceId,
              isExpanded: true,
              decoration: const InputDecoration(labelText: 'Listing'),
              items: [for (final s in live) DropdownMenuItem(value: s.id, child: Text(s.title, overflow: TextOverflow.ellipsis))],
              onChanged: (id) => _changed(() {
                final s = live.firstWhere((x) => x.id == id);
                f
                  ..serviceId = s.id
                  ..model = s.bookingModel
                  ..slot = null;
              }),
            ),
            const SizedBox(height: Space.md),
            _PickerTile(icon: Icons.event_outlined, label: model == 'ROOM_INVENTORY' ? 'Check-in' : 'Date', value: f.date == null ? null : fmtDay(DateTime.parse('${f.date}T12:00:00+05:30')), onTap: () => _pickDate()),
            if (model == 'ROOM_INVENTORY') ...[
              _PickerTile(icon: Icons.event_available_outlined, label: 'Check-out', value: f.checkOut == null ? null : fmtDay(DateTime.parse('${f.checkOut}T12:00:00+05:30')), onTap: () => _pickDate(checkOut: true)),
              _NumberField(label: 'Rooms', onChanged: (v) => _changed(() => f.qty = v)),
            ],
            if (model == 'TEAM' || model == 'VEHICLE') ...[
              _PickerTile(icon: Icons.schedule, label: 'Start time (IST)', value: f.start?.format(context), onTap: () => _pickTime(true)),
              _PickerTile(icon: Icons.schedule_outlined, label: 'End time (IST)', value: f.end?.format(context), onTap: () => _pickTime(false)),
            ],
            if (model == 'SLOT' && f.date != null && f.serviceId != null) ...[
              const SizedBox(height: Space.sm),
              Text('Session', style: context.text.titleSmall),
              const SizedBox(height: Space.xs),
              ref.watch(_slotDayProvider((f.serviceId!, f.date!))).when(
                    loading: () => const LinearProgressIndicator(),
                    error: (e, _) => Text(ApiException.from(e).toString(), style: TextStyle(color: context.colors.error)),
                    data: (slots) => slots.isEmpty
                        ? Text('No sessions on this day', style: TextStyle(color: context.tokens.muted))
                        : Wrap(spacing: Space.xs, runSpacing: Space.xs, children: [
                            for (final s in slots)
                              ChoiceChip(
                                label: Text(s.booked ? '${s.label} · booked' : s.label),
                                selected: f.slot == s.key,
                                onSelected: s.booked ? null : (_) => _changed(() => f.slot = s.key),
                              ),
                          ]),
                  ),
            ],
            if (model != null && model != 'ROOM_INVENTORY') _NumberField(label: 'Guests (optional)', onChanged: (v) => _changed(() => f.guests = v)),
            const SizedBox(height: Space.lg),
            SectionHeader('Customer', padding: const EdgeInsets.only(bottom: Space.xs)),
            TextField(
              decoration: const InputDecoration(labelText: 'Name'),
              textCapitalization: TextCapitalization.words,
              onChanged: (v) => _changed(() => f.name = v),
            ),
            const SizedBox(height: Space.sm),
            TextField(
              decoration: const InputDecoration(labelText: 'Mobile number', prefixText: '+91 '),
              keyboardType: TextInputType.phone,
              inputFormatters: [FilteringTextInputFormatter.digitsOnly, LengthLimitingTextInputFormatter(10)],
              onChanged: (v) => _changed(() => f.phone = v),
            ),
            const SizedBox(height: Space.sm),
            TextField(decoration: const InputDecoration(labelText: 'Notes (optional)'), maxLines: 2, onChanged: (v) => _changed(() => f.notes = v)),
            const SizedBox(height: Space.lg),
            if (_error != null) Padding(padding: const EdgeInsets.only(bottom: Space.sm), child: InfoBanner(icon: Icons.error_outline, tone: Tone.danger, text: _error!)),
            if (total != null)
              Card(
                child: ListTile(
                  leading: const IconTile(Icons.currency_rupee),
                  title: Text(total.formatted, style: context.text.titleLarge?.copyWith(fontFeatures: tabular)),
                  subtitle: const Text('Total to collect from the customer (no platform fee)'),
                ),
              ),
            const SizedBox(height: Space.sm),
            if (_quote == null)
              PrimaryButton(label: problem ?? 'Check price & availability', icon: Icons.search, busy: _busy, onPressed: problem == null && !_busy ? _price : null)
            else
              PrimaryButton(
                label: f.customerProblem ?? 'Add confirmed booking',
                icon: Icons.check,
                busy: _busy,
                onPressed: f.customerProblem == null && !_busy ? _book : null,
              ),
          ]);
        },
      ),
    );
  }
}

class _PickerTile extends StatelessWidget {
  const _PickerTile({required this.icon, required this.label, required this.value, required this.onTap});
  final IconData icon;
  final String label;
  final String? value;
  final VoidCallback onTap;
  @override
  Widget build(BuildContext context) => ListTile(
        contentPadding: EdgeInsets.zero,
        leading: IconTile(icon),
        title: Text(label),
        subtitle: Text(value ?? 'Tap to choose'),
        trailing: const Icon(Icons.chevron_right),
        onTap: onTap,
      );
}

class _NumberField extends StatelessWidget {
  const _NumberField({required this.label, required this.onChanged});
  final String label;
  final ValueChanged<int?> onChanged;
  @override
  Widget build(BuildContext context) => Padding(
        padding: const EdgeInsets.only(top: Space.sm),
        child: TextField(
          decoration: InputDecoration(labelText: label),
          keyboardType: TextInputType.number,
          inputFormatters: [FilteringTextInputFormatter.digitsOnly, LengthLimitingTextInputFormatter(5)],
          onChanged: (v) => onChanged(int.tryParse(v)),
        ),
      );
}

