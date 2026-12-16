import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../core/api/api_client.dart';
import '../../core/format.dart';
import '../../core/ids.dart';
import '../../core/providers.dart';

/// One day in GET /services/{id}/calendar?month=YYYY-MM. Shape depends on the category's booking model.
class CalendarDay {
  CalendarDay.fromJson(Map<String, dynamic> j)
      : date = j['date'] as String,
        status = j['status'] as String,
        remaining = (j['remaining'] as num?)?.toInt(),
        freeUnits = (j['free_units'] as num?)?.toInt(),
        slots = [for (final s in (j['slots'] as List? ?? const [])) Slot.fromJson(s as Map<String, dynamic>)];
  final String date, status;
  final int? remaining, freeUnits;
  final List<Slot> slots;

  bool get selectable => status == 'available' || status == 'requested' || status == 'limited' || status == 'on_request';

  /// Every slot taken (accepted/confirmed bookings or vendor blocks). The DB enforces it; this is only the view.
  bool get fullyBooked => status == 'booked';

  /// Some sessions taken, others still free (e.g. morning booked, evening open).
  bool get partlyBooked => slots.any((s) => s.status == 'booked') && slots.any((s) => s.status != 'booked');
}

/// First selectable day strictly after [date] in [days] (sorted by date), or null.
String? nextAvailableAfter(List<CalendarDay> days, String date) {
  for (final d in days) {
    if (d.date.compareTo(date) > 0 && d.selectable) return d.date;
  }
  return null;
}

class Slot {
  Slot.fromJson(Map<String, dynamic> j)
      : key = j['key'] as String,
        name = j['name'] is Map ? ((j['name'] as Map)['en'] as String?) : j['name'] as String?,
        startAt = parseTime(j['start_at'])!,
        endAt = parseTime(j['end_at'])!,
        priceMinor = (j['price_minor'] as num?)?.toInt(),
        status = j['status'] as String,
        pendingRequests = (j['pending_requests'] as num? ?? 0).toInt();
  final String key, status;
  final String? name;
  final DateTime startAt, endAt;
  final int? priceMinor;
  final int pendingRequests;
}

class MonthCalendar {
  MonthCalendar.fromJson(Map<String, dynamic> j)
      : bookingModel = j['booking_model'] as String,
        days = [for (final d in j['days'] as List) CalendarDay.fromJson(d as Map<String, dynamic>)];
  final String bookingModel;
  final List<CalendarDay> days;
}

class QuoteLine {
  QuoteLine.fromJson(Map<String, dynamic> j)
      : type = j['type'] as String,
        name = j['name'] as String,
        qty = (j['qty'] as num).toDouble(),
        amount = Money.fromJson(j['amount'])!,
        tax = Money.fromJson(j['tax']) ?? Money.zero();
  final String type, name;
  final double qty;
  final Money amount, tax;
}

/// Server price for a concrete request (POST /quotes), valid ~10 minutes; the booking must reference it.
class Quote {
  Quote.fromJson(Map<String, dynamic> j)
      : id = j['quote_id'] as String,
        expiresAt = parseTime(j['expires_at'])!,
        startsAt = parseTime(j['starts_at'])!,
        endsAt = parseTime(j['ends_at'])!,
        slotName = (j['slot'] as Map?)?['name'] is Map ? (((j['slot'] as Map)['name'] as Map)['en'] as String?) : (j['slot'] as Map?)?['name'] as String?,
        lines = [for (final l in j['lines'] as List) QuoteLine.fromJson(l as Map<String, dynamic>)],
        subtotal = Money.fromJson(j['subtotal'])!,
        tax = Money.fromJson(j['tax'])!,
        fee = Money.fromJson(j['fee'])!,
        discount = Money.fromJson(j['discount']) ?? Money.zero(),
        total = Money.fromJson(j['total'])!,
        onlinePayment = j['online_payment'] as bool? ?? true,
        schedule = [
          for (final s in j['schedule'] as List) (kind: (s as Map)['kind'] as String, amount: Money.fromJson(s['amount'])!, dueAt: s['due_at'] is String && s['due_at'] != 'on_acceptance' ? parseTime(s['due_at']) : null)
        ];
  final String id;
  final DateTime expiresAt, startsAt, endsAt;
  final String? slotName;
  final List<QuoteLine> lines;
  final Money subtotal, tax, fee, discount, total;
  final List<({String kind, Money amount, DateTime? dueAt})> schedule;

  /// false = nothing is paid in the app; the customer pays the vendor directly.
  final bool onlinePayment;

  bool get expired => DateTime.now().isAfter(expiresAt);
  Money get payNow => schedule.isEmpty ? total : schedule.first.amount;
}

class BookingCreated {
  BookingCreated.fromJson(Map<String, dynamic> j)
      : id = j['id'] as String,
        code = j['code'] as String,
        status = j['status'] as String,
        respondBy = parseTime(j['vendor_response_due_at']),
        holdKind = (j['hold'] as Map?)?['kind'] as String?,
        holdExpiresAt = parseTime((j['hold'] as Map?)?['expires_at']);
  final String id, code, status;
  final DateTime? respondBy, holdExpiresAt;
  final String? holdKind;
}

/// What the customer picked; builds the request the server prices and checks (docs/07: availability is decided server-side).
class BookingRequest {
  BookingRequest({required this.serviceId, required this.model});
  final String serviceId, model;
  String? packageId;
  final Map<String, int> addons = {};
  String? date, slot, checkOut;
  DateTime? startAt, endAt;
  int? guests, qty, estKm;
  String? coupon;

  Map<String, dynamic> toJson() => {
        'service_id': serviceId,
        'package_id': ?packageId,
        if (addons.isNotEmpty) 'addons': [for (final e in addons.entries) if (e.value > 0) {'id': e.key, 'qty': e.value}],
        if (model == 'ROOM_INVENTORY') ...{'check_in': date, 'check_out': checkOut, 'qty': qty ?? 1} else if (model == 'TEAM' || model == 'VEHICLE') ...{
          'start_at': startAt?.toUtc().toIso8601String(),
          'end_at': endAt?.toUtc().toIso8601String(),
        } else ...{'date': date, 'slot': ?slot},
        'guests': ?guests,
        'est_km': ?estKm,
        if (coupon != null && coupon!.isNotEmpty) 'coupon_code': coupon,
      };
}

class BookingFlowRepository {
  BookingFlowRepository(this.api);
  final ApiClient api;

  Future<MonthCalendar> calendar(String serviceId, String month) async => MonthCalendar.fromJson(await api.get<Map<String, dynamic>>('/services/$serviceId/calendar', query: {'month': month}));

  Future<Quote> quote(BookingRequest r) async => Quote.fromJson(await api.post<Map<String, dynamic>>('/quotes', body: r.toJson()));

  /// [idempotencyKey] must be the same for retries of the same submit (no duplicate bookings).
  Future<BookingCreated> book({required String quoteId, required String idempotencyKey, String? eventId, String? notes, Map<String, dynamic>? address}) async =>
      BookingCreated.fromJson(await api.post<Map<String, dynamic>>('/bookings',
          body: {'quote_id': quoteId, 'event_id': ?eventId, if (notes != null && notes.trim().isNotEmpty) 'customer_notes': notes.trim(), 'service_address': ?address},
          idempotencyKey: idempotencyKey));

  String newKey() => newIdempotencyKey();
}

final bookingFlowRepositoryProvider = Provider((ref) => BookingFlowRepository(ref.watch(apiProvider)));

final calendarProvider = FutureProvider.autoDispose.family<MonthCalendar, (String, String)>((ref, args) => ref.watch(bookingFlowRepositoryProvider).calendar(args.$1, args.$2));
