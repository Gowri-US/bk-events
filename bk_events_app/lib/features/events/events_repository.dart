import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../core/format.dart';
import '../../core/providers.dart';

class EventSummary {
  EventSummary.fromJson(Map<String, dynamic> j)
      : id = j['id'] as String,
        name = j['name'] as String,
        typeName = ((j['event_type'] as Map?)?['name'] as String?) ?? '',
        startsAt = parseTime(j['starts_at'])!,
        endsAt = parseTime(j['ends_at']),
        guests = (j['guest_count'] as num?)?.toInt(),
        status = j['status'] as String? ?? 'PLANNING',
        budget = Money.fromJson(j['budget']),
        committed = Money.fromJson(j['committed']),
        utilizationPct = (j['utilization_pct'] as num?)?.toInt(),
        confirmed = (((j['bookings'] as Map?)?['confirmed']) as num? ?? 0).toInt(),
        pending = (((j['bookings'] as Map?)?['pending']) as num? ?? 0).toInt();
  final String id, name, typeName, status;
  final DateTime startsAt;
  final DateTime? endsAt;
  final int? guests, utilizationPct;
  final Money? budget, committed;
  final int confirmed, pending;

  bool get upcoming => startsAt.isAfter(DateTime.now().subtract(const Duration(days: 1)));
}

class EventType {
  EventType(this.id, this.key, this.name);
  final String id, key, name;
}

final eventsProvider = FutureProvider.autoDispose<List<EventSummary>>((ref) async {
  ref.watch(sessionProvider.select((s) => s.signedIn));
  final r = await ref.watch(apiProvider).get<dynamic>('/events');
  final list = r is Map ? r['data'] as List : r as List;
  return [for (final e in list) EventSummary.fromJson(e as Map<String, dynamic>)]..sort((a, b) => a.startsAt.compareTo(b.startsAt));
});

final eventTypesProvider = FutureProvider<List<EventType>>((ref) async {
  final r = await ref.watch(apiProvider).get<dynamic>('/event-types');
  final list = r is Map ? r['data'] as List : r as List;
  return [for (final e in list) EventType((e as Map)['id'] as String, e['key'] as String, (e['name'] ?? e['key']) as String)];
});
