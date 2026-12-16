import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../core/api/api_client.dart';
import '../../core/format.dart';
import '../../core/ids.dart';
import '../../core/providers.dart';

class BookingListItem {
  BookingListItem.fromJson(Map<String, dynamic> j)
      : id = j['id'] as String,
        code = j['code'] as String,
        status = j['status'] as String,
        paymentStatus = j['payment_status'] as String?,
        startsAt = parseTime(j['starts_at'])!,
        service = j['service'] as String? ?? '',
        thumb = j['thumb_url'] as String?,
        vendor = j['counterpart'] as String? ?? '',
        total = Money.fromJson(j['total']) ?? Money.zero(),
        amountDue = Money.fromJson(j['amount_due']) ?? Money.zero(),
        payBy = parseTime(j['pay_by']),
        respondBy = parseTime(j['respond_by']);
  final String id, code, status, service, vendor;
  final String? paymentStatus, thumb;
  final DateTime startsAt;
  final DateTime? payBy, respondBy;
  final Money total, amountDue;
}

class BookingPayment {
  BookingPayment.fromJson(Map<String, dynamic> j)
      : id = j['id'] as String,
        kind = j['kind'] as String,
        method = j['method'] as String?,
        amount = Money.fromJson(j['amount'])!,
        status = j['status'] as String,
        capturedAt = parseTime(j['captured_at']);
  final String id, kind, status;
  final String? method;
  final Money amount;
  final DateTime? capturedAt;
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
        serviceId = (j['service'] as Map)['id'] as String,
        service = (j['service'] as Map)['title'] as String? ?? '',
        packageName = (j['package'] as Map?)?['name'] as String?,
        eventName = (j['event'] as Map?)?['name'] as String?,
        vendorId = (j['vendor'] as Map)['id'] as String,
        vendorName = (j['vendor'] as Map)['name'] as String? ?? '',
        vendorPhone = (j['vendor'] as Map)['phone'] as String?,
        vendorLogo = (j['vendor'] as Map)['logo_url'] as String?,
        lines = [
          for (final l in j['lines'] as List)
            (type: (l as Map)['type'] as String, name: l['name'] as String, qty: (l['qty'] as num).toDouble(), amount: Money.fromJson(l['amount'])!)
        ],
        totals = {for (final e in (j['totals'] as Map).entries) e.key as String: Money.fromJson(e.value) ?? Money.zero()},
        schedule = [
          for (final s in (j['schedule'] as List? ?? const []))
            (kind: (s as Map)['kind'] as String, amountMinor: (s['amount_minor'] as num? ?? 0).toInt(), dueAt: parseTime(s['due_at']))
        ],
        onlinePayment = j['online_payment'] as bool? ?? true,
        holdKind = (j['hold'] as Map?)?['kind'] as String?,
        holdExpiresAt = parseTime((j['hold'] as Map?)?['expires_at']),
        respondBy = parseTime(j['respond_by']),
        payments = [for (final p in j['payments'] as List) BookingPayment.fromJson(p as Map<String, dynamic>)],
        history = [for (final h in j['history'] as List) (to: (h as Map)['to'] as String, event: h['event'] as String?, reason: h['reason'] as String?, at: parseTime(h['at'])!)];
  final String id, code, status, serviceId, service, vendorId, vendorName;
  final String? paymentStatus, notes, packageName, eventName, vendorPhone, vendorLogo, holdKind;
  final DateTime startsAt;
  final DateTime? endsAt, holdExpiresAt, respondBy;
  final int? guests;
  final List<({String type, String name, double qty, Money amount})> lines;
  final Map<String, Money> totals;
  final List<({String kind, int amountMinor, DateTime? dueAt})> schedule;
  final bool onlinePayment;
  final List<BookingPayment> payments;
  final List<({String to, String? event, String? reason, DateTime at})> history;

  Money get due => totals['due'] ?? Money.zero();
  bool get hasAdvance => schedule.any((s) => s.kind == 'ADVANCE');
  bool get awaitingPayment => status == 'AWAITING_PAYMENT';
  bool get canPayBalance => onlinePayment && (status == 'CONFIRMED' || status == 'IN_PROGRESS' || status == 'COMPLETED') && due.amountMinor > 0;
  bool get canCancel => const {'PENDING_VENDOR_APPROVAL', 'AWAITING_PAYMENT', 'CONFIRMED'}.contains(status);
  bool get canReview => status == 'COMPLETED' && DateTime.now().difference(endsAt ?? startsAt).inDays <= 60;
  bool get canDispute => status == 'IN_PROGRESS' || (status == 'COMPLETED' && DateTime.now().difference(endsAt ?? startsAt).inHours <= 48);

  /// First payment kind the server expects while awaiting payment.
  String get firstPaymentKind => hasAdvance ? 'ADVANCE' : 'FULL';
}

class CancellationPreview {
  CancellationPreview.fromJson(Map<String, dynamic> j)
      : refundMinor = (j['refund_minor'] as num).toInt(),
        refundPct = (j['refund_pct'] as num?)?.toInt(),
        paidMinor = (j['paid_minor'] as num? ?? 0).toInt(),
        nonRefundableFeeMinor = (j['non_refundable_fee_minor'] as num? ?? 0).toInt(),
        daysBefore = (j['days_before_event'] as num?)?.toInt();
  final int refundMinor, paidMinor, nonRefundableFeeMinor;
  final int? refundPct, daysBefore;
}

class Refund {
  Refund.fromJson(Map<String, dynamic> j)
      : id = j['id'] as String,
        amount = Money.fromJson(j['amount']) ?? Money(((j['amount_minor'] as num?) ?? 0).toInt(), rupees(((j['amount_minor'] as num?) ?? 0).toInt())),
        status = j['status'] as String,
        reason = j['reason'] as String?,
        createdAt = parseTime(j['created_at']),
        processedAt = parseTime(j['processed_at']);
  final String id, status;
  final Money amount;
  final String? reason;
  final DateTime? createdAt, processedAt;
}

class InvoiceItem {
  InvoiceItem.fromJson(Map<String, dynamic> j)
      : id = j['id'] as String,
        number = j['number'] as String,
        kind = j['kind'] as String,
        title = j['title'] as String? ?? '',
        total = Money.fromJson(j['total']),
        issuedAt = parseTime(j['issued_at']);
  final String id, number, kind, title;
  final Money? total;
  final DateTime? issuedAt;
}

/// Tabs map to the server's `status_group` (docs/14 C18).
const bookingTabs = <(String, String)>[('Upcoming', 'upcoming'), ('Requests', 'requests'), ('Past', 'past'), ('Cancelled', 'cancelled')];

class BookingsRepository {
  BookingsRepository(this.api);
  final ApiClient api;

  Future<({List<BookingListItem> items, String? next})> list(String group, {String? cursor}) async {
    final r = await api.get<Map<String, dynamic>>('/bookings', query: {'status_group': group, 'cursor': cursor, 'limit': 20});
    return (items: [for (final b in r['data'] as List) BookingListItem.fromJson(b as Map<String, dynamic>)], next: (r['page'] as Map)['next_cursor'] as String?);
  }

  Future<BookingDetail> detail(String id) async => BookingDetail.fromJson(await api.get<Map<String, dynamic>>('/bookings/$id'));
  Future<CancellationPreview> cancellationPreview(String id) async => CancellationPreview.fromJson(await api.get<Map<String, dynamic>>('/bookings/$id/cancellation-preview'));
  Future<void> cancel(String id, String? reason) => api.post<dynamic>('/bookings/$id/cancel', body: {if (reason != null && reason.trim().isNotEmpty) 'reason': reason.trim()}, idempotencyKey: newIdempotencyKey());

  Future<List<Refund>> refunds(String id) async {
    final r = await api.get<dynamic>('/bookings/$id/refunds');
    final list = r is Map ? r['data'] as List : r as List;
    return [for (final x in list) Refund.fromJson(x as Map<String, dynamic>)];
  }

  Future<List<InvoiceItem>> invoices(String id) async {
    final r = await api.get<dynamic>('/bookings/$id/invoices');
    final list = r is Map ? r['data'] as List : r as List;
    return [for (final x in list) InvoiceItem.fromJson(x as Map<String, dynamic>)];
  }

  Future<String> invoicePdf(String invoiceId) async => (await api.get<Map<String, dynamic>>('/invoices/$invoiceId/pdf'))['url'] as String;
}

final bookingsRepositoryProvider = Provider((ref) => BookingsRepository(ref.watch(apiProvider)));

final bookingDetailProvider = FutureProvider.autoDispose.family<BookingDetail, String>((ref, id) => ref.watch(bookingsRepositoryProvider).detail(id));
final bookingRefundsProvider = FutureProvider.autoDispose.family<List<Refund>, String>((ref, id) => ref.watch(bookingsRepositoryProvider).refunds(id));
final bookingInvoicesProvider = FutureProvider.autoDispose.family<List<InvoiceItem>, String>((ref, id) => ref.watch(bookingsRepositoryProvider).invoices(id));
