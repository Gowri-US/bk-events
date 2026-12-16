import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../core/format.dart';
import '../../core/providers.dart';
import '../chat/chat_repository.dart';

class CalResource {
  CalResource.fromJson(Map<String, dynamic> j)
      : id = j['id'] as String,
        name = j['name'] as String,
        type = j['resource_type'] as String,
        capacityMode = j['capacity_mode'] as String;
  final String id, name, type, capacityMode;
}

/// One busy period on a resource: a confirmed booking, a payment hold, or a vendor block.
class Allocation {
  Allocation.fromJson(Map<String, dynamic> j)
      : id = j['id'] as String,
        resourceId = j['resource_id'] as String,
        kind = j['kind'] as String,
        blockReason = j['block_reason'] as String?,
        bookingId = j['booking_id'] as String?,
        code = j['code'] as String?,
        startAt = parseTime(j['start_at'])!,
        endAt = parseTime(j['end_at'])!,
        expiresAt = parseTime(j['expires_at']);
  final String id, resourceId, kind;
  final String? blockReason, bookingId, code;
  final DateTime startAt, endAt;
  final DateTime? expiresAt;
}

class PendingRequest {
  PendingRequest.fromJson(Map<String, dynamic> j)
      : id = j['id'] as String,
        code = j['code'] as String,
        startAt = parseTime(j['start_at'])!,
        endAt = parseTime(j['end_at'])!,
        guests = (j['guests'] as num?)?.toInt(),
        respondBy = parseTime(j['respond_by']);
  final String id, code;
  final DateTime startAt, endAt;
  final int? guests;
  final DateTime? respondBy;
}

class Inventory {
  Inventory.fromJson(Map<String, dynamic> j)
      : resourceId = j['resource_id'] as String,
        date = j['date'] as String,
        total = (j['total'] as num).toInt(),
        remaining = (j['remaining'] as num).toInt();
  final String resourceId, date;
  final int total, remaining;
}

class CalendarData {
  CalendarData.fromJson(Map<String, dynamic> j)
      : resources = [for (final r in j['resources'] as List) CalResource.fromJson(r as Map<String, dynamic>)],
        allocations = [for (final a in j['allocations'] as List) Allocation.fromJson(a as Map<String, dynamic>)],
        inventory = [for (final i in j['inventory'] as List) Inventory.fromJson(i as Map<String, dynamic>)],
        requests = [for (final r in j['requests'] as List) PendingRequest.fromJson(r as Map<String, dynamic>)];
  final List<CalResource> resources;
  final List<Allocation> allocations;
  final List<Inventory> inventory;
  final List<PendingRequest> requests;
}

/// IST day ("yyyy-MM-dd") an instant falls on.
String istDayOf(DateTime t) => ymd(toIst(t));

/// Every IST day a [start, end) range touches.
Iterable<String> istDaysCovered(DateTime start, DateTime end) sync* {
  var d = DateTime.utc(toIst(start).year, toIst(start).month, toIst(start).day);
  final last = toIst(end.subtract(const Duration(seconds: 1)));
  final stop = DateTime.utc(last.year, last.month, last.day);
  while (!d.isAfter(stop)) {
    yield ymd(d);
    d = d.add(const Duration(days: 1));
  }
}

/// Month key "yyyy-MM" → calendar for that month.
final calendarProvider = FutureProvider.autoDispose.family<CalendarData, String>((ref, month) async {
  ref.watch(sessionProvider.select((s) => s.vendorId));
  refreshOnBookingEvents(ref);
  final first = DateTime.utc(int.parse(month.substring(0, 4)), int.parse(month.substring(5, 7)));
  final last = DateTime.utc(first.year, first.month + 1, 0);
  final r = await ref.watch(apiProvider).get<Map<String, dynamic>>('/vendor/calendar', query: {'from': ymd(first), 'to': ymd(last)});
  return CalendarData.fromJson(r);
});

const blockReasons = <(String, String)>[
  ('PRIVATE', 'Private / personal'),
  ('OFFLINE_BOOKING', 'Booked outside the app'),
  ('MAINTENANCE', 'Maintenance'),
  ('STAFF_LEAVE', 'Staff leave'),
];

Future<void> createBlock(WidgetRef ref, {required String resourceId, required DateTime start, required DateTime end, required String reason}) =>
    ref.read(apiProvider).post<dynamic>('/vendor/blocks', body: {
      'resource_id': resourceId,
      'start_at': start.toUtc().toIso8601String(),
      'end_at': end.toUtc().toIso8601String(),
      'reason': reason,
    });

Future<void> deleteBlock(WidgetRef ref, String id) => ref.read(apiProvider).delete<dynamic>('/vendor/blocks/$id');
