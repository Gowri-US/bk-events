import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../core/api/api_client.dart';
import '../../core/format.dart';
import '../../core/ids.dart';
import '../../core/providers.dart';
import '../chat/chat_repository.dart';

class BookingSummary {
  BookingSummary.fromJson(Map<String, dynamic> j)
      : id = j['id'] as String,
        code = j['code'] as String,
        status = j['status'] as String,
        paymentStatus = j['payment_status'] as String?,
        startsAt = parseTime(j['starts_at'])!,
        endsAt = parseTime(j['ends_at']),
        guests = (j['guests'] as num?)?.toInt(),
        service = j['service'] as String? ?? '',
        customerFirstName = j['counterpart'] as String?,
        total = Money.fromJson(j['total']) ?? Money.zero(),
        amountDue = Money.fromJson(j['amount_due']) ?? Money.zero(),
        respondBy = parseTime(j['respond_by']),
        payBy = parseTime(j['pay_by']);
  final String id, code, status, service;
  final String? paymentStatus, customerFirstName;
  final DateTime startsAt;
  final DateTime? endsAt, respondBy, payBy;
  final int? guests;
  final Money total, amountDue;
}

class BookingPage {
  BookingPage(this.items, this.nextCursor);
  final List<BookingSummary> items;
  final String? nextCursor;
}

class BookingLine {
  BookingLine.fromJson(Map<String, dynamic> j)
      : type = j['type'] as String,
        name = j['name'] as String,
        qty = (j['qty'] as num).toDouble(),
        amount = Money.fromJson(j['amount']) ?? Money.zero(),
        tax = Money.fromJson(j['tax']) ?? Money.zero();
  final String type, name;
  final double qty;
  final Money amount, tax;
}

class BookingDetail {
  BookingDetail.fromJson(Map<String, dynamic> j)
      : id = j['id'] as String,
        code = j['code'] as String,
        status = j['status'] as String,
        paymentStatus = j['payment_status'] as String?,
        startsAt = parseTime(j['starts_at'])!,
        endsAt = parseTime(j['ends_at']),
        guests = (j['guests'] as num?)?.toInt(),
        notes = j['customer_notes'] as String?,
        address = (j['service_address'] as Map?)?.values.whereType<String>().where((s) => s.isNotEmpty).join(', '),
        service = (j['service'] as Map)['title'] as String? ?? '',
        bookingModel = (j['service'] as Map)['booking_model'] as String?,
        packageName = (j['package'] as Map?)?['name'] as String?,
        eventName = (j['event'] as Map?)?['name'] as String?,
        customerName = (j['customer'] as Map?)?['name'] as String?,
        customerPhone = (j['customer'] as Map?)?['phone'] as String?,
        customerEmail = (j['customer'] as Map?)?['email'] as String?,
        lines = [for (final l in j['lines'] as List) BookingLine.fromJson(l as Map<String, dynamic>)],
        totals = {for (final e in (j['totals'] as Map).entries) e.key as String: Money.fromJson(e.value) ?? Money.zero()},
        holdKind = (j['hold'] as Map?)?['kind'] as String?,
        holdExpiresAt = parseTime((j['hold'] as Map?)?['expires_at']),
        respondBy = parseTime(j['respond_by']),
        payments = [for (final p in j['payments'] as List) p as Map<String, dynamic>],
        history = [for (final h in j['history'] as List) h as Map<String, dynamic>];

  final String id, code, status, service;
  final String? paymentStatus, notes, address, bookingModel, packageName, eventName, customerName, customerPhone, customerEmail, holdKind;
  final DateTime startsAt;
  final DateTime? endsAt, holdExpiresAt, respondBy;
  final int? guests;
  final List<BookingLine> lines;
  final Map<String, Money> totals;
  final List<Map<String, dynamic>> payments, history;

  Money get due => totals['due'] ?? Money.zero();
  bool get canRespond => status == 'PENDING_VENDOR_APPROVAL';
  bool get canStart => status == 'CONFIRMED';
  bool get canComplete => status == 'IN_PROGRESS' || status == 'CONFIRMED';
  bool get canCancel => status == 'AWAITING_PAYMENT' || status == 'CONFIRMED';
  bool get canRecordOffline => (status == 'CONFIRMED' || status == 'IN_PROGRESS' || status == 'COMPLETED') && due.amountMinor > 0;
}

class CancellationPreview {
  CancellationPreview.fromJson(Map<String, dynamic> j)
      : refundMinor = (j['refund_minor'] as num).toInt(),
        penaltyMinor = (j['vendor_penalty_minor'] as num? ?? 0).toInt(),
        daysBefore = (j['days_before_event'] as num?)?.toInt();
  final int refundMinor, penaltyMinor;
  final int? daysBefore;
}

/// Inbox tabs (docs/14 V5) → backend status filter.
const bookingTabs = <(String label, String status)>[
  ('New', 'PENDING_VENDOR_APPROVAL'),
  ('Awaiting payment', 'AWAITING_PAYMENT'),
  ('Confirmed', 'CONFIRMED'),
  ('In progress', 'IN_PROGRESS'),
  ('Completed', 'COMPLETED'),
  ('Cancelled', 'CANCELLED'),
];

const rejectReasons = <(String, String)>[
  ('NOT_AVAILABLE', 'Not available on this date'),
  ('PRICE_CHANGED', 'Price has changed'),
  ('OUTSIDE_SERVICE_AREA', 'Outside my service area'),
  ('REQUIREMENTS_NOT_MET', "Can't meet the requirements"),
  ('OTHER', 'Other'),
];

class BookingRepository {
  BookingRepository(this.api);
  final ApiClient api;

  Future<BookingPage> list({String? status, String? cursor, String? q, String? from, String? to, int limit = 20}) async {
    final r = await api.get<Map<String, dynamic>>('/vendor/bookings', query: {'status': status, 'cursor': cursor, 'q': q, 'from': from, 'to': to, 'limit': limit});
    return BookingPage([for (final b in r['data'] as List) BookingSummary.fromJson(b as Map<String, dynamic>)], (r['page'] as Map)['next_cursor'] as String?);
  }

  Future<BookingDetail> detail(String id) async => BookingDetail.fromJson(await api.get<Map<String, dynamic>>('/vendor/bookings/$id'));

  // Booking/money POSTs carry an Idempotency-Key so a retried tap can't act twice.
  Future<void> accept(String id, {String? note}) => api.post('/vendor/bookings/$id/accept', body: {if (note != null && note.isNotEmpty) 'note': note}, idempotencyKey: newIdempotencyKey());
  Future<void> reject(String id, String reasonCode, {String? note}) =>
      api.post('/vendor/bookings/$id/reject', body: {'reason_code': reasonCode, if (note != null && note.isNotEmpty) 'note': note}, idempotencyKey: newIdempotencyKey());
  Future<void> start(String id) => api.post('/vendor/bookings/$id/start', body: {});
  Future<void> complete(String id) => api.post('/vendor/bookings/$id/complete', body: {});
  Future<CancellationPreview> cancellationPreview(String id) async => CancellationPreview.fromJson(await api.get<Map<String, dynamic>>('/vendor/bookings/$id/cancellation-preview'));
  Future<void> cancel(String id, String reason) => api.post('/vendor/bookings/$id/cancel', body: {'reason': reason}, idempotencyKey: newIdempotencyKey());
  Future<void> recordOffline(String id, {required int amountMinor, required String method, String? reference}) => api.post('/vendor/bookings/$id/offline-payment',
      body: {'amount_minor': amountMinor, 'method': method, if (reference != null && reference.isNotEmpty) 'reference': reference}, idempotencyKey: newIdempotencyKey());
}

final bookingRepositoryProvider = Provider((ref) => BookingRepository(ref.watch(apiProvider)));

final bookingDetailProvider = FutureProvider.autoDispose.family<BookingDetail, String>((ref, id) {
  ref.watch(sessionProvider.select((s) => s.vendorId));
  ref.listen(bookingEventsProvider, (_, next) {
    if (next.value?.id == id) ref.invalidateSelf();
  });
  return ref.watch(bookingRepositoryProvider).detail(id);
});

/// First page per status (pull to refresh / load more handled in the screen).
/// Requests waiting for this vendor's answer (Bookings tab badge); refreshed live over the socket.
final pendingRequestsCountProvider = FutureProvider.autoDispose<int>((ref) async {
  ref.watch(sessionProvider.select((s) => s.vendorId));
  refreshOnBookingEvents(ref);
  final page = await ref.watch(bookingRepositoryProvider).list(status: 'PENDING_VENDOR_APPROVAL', limit: 50);
  return page.items.length;
});

final bookingListProvider = FutureProvider.autoDispose.family<BookingPage, String>((ref, status) {
  ref.watch(sessionProvider.select((s) => s.vendorId));
  refreshOnBookingEvents(ref);
  return ref.watch(bookingRepositoryProvider).list(status: status);
});
