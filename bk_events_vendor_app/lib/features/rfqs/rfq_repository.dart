import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../core/format.dart';
import '../../core/providers.dart';

class RfqSummary {
  RfqSummary.fromJson(Map<String, dynamic> j)
      : id = j['id'] as String,
        myStatus = j['my_status'] as String,
        status = j['status'] as String,
        category = j['category'] as String? ?? '',
        neededOn = j['needed_on'] as String,
        budget = Money.fromJson(j['budget']),
        customer = j['customer'] as String? ?? 'Customer',
        briefPreview = j['brief_preview'] as String? ?? '',
        expiresAt = parseTime(j['expires_at'])!;
  final String id, myStatus, status, category, neededOn, customer, briefPreview;
  final Money? budget;
  final DateTime expiresAt;
}

class QuoteLine {
  QuoteLine({this.name = '', this.qty = 1, this.unitMinor = 0});
  String name;
  int qty;
  int unitMinor;
  int get amountMinor => qty * unitMinor;
  Map<String, dynamic> toJson() => {'name': name.trim(), 'qty': qty, 'unit_price_minor': unitMinor};
}

class SentQuote {
  SentQuote.fromJson(Map<String, dynamic> j)
      : id = j['id'] as String,
        version = (j['version'] as num).toInt(),
        serviceId = j['service_id'] as String?,
        lines = [
          for (final l in j['lines'] as List)
            QuoteLine(name: (l as Map)['name'] as String, qty: (l['qty'] as num).toInt(), unitMinor: Money.fromJson(l['unit_price'])!.amountMinor)
        ],
        startsAt = parseTime(j['starts_at']),
        endsAt = parseTime(j['ends_at']),
        subtotal = Money.fromJson(j['subtotal'])!,
        validUntil = parseTime(j['valid_until'])!,
        terms = j['terms'] as String?,
        status = j['status'] as String;
  final String id, status;
  final int version;
  final String? serviceId, terms;
  final List<QuoteLine> lines;
  final DateTime? startsAt, endsAt;
  final Money subtotal;
  final DateTime validUntil;
}

class RfqDetail {
  RfqDetail.fromJson(Map<String, dynamic> j)
      : id = j['id'] as String,
        status = j['status'] as String,
        myStatus = j['my_status'] as String,
        category = j['category'] as String? ?? '',
        categoryId = j['category_id'] as String,
        brief = j['brief'] as String,
        budget = Money.fromJson(j['budget']),
        neededOn = j['needed_on'] as String,
        customer = j['customer'] as String? ?? 'Customer',
        expiresAt = parseTime(j['expires_at'])!,
        quotes = [for (final q in j['quotes'] as List) SentQuote.fromJson(q as Map<String, dynamic>)],
        bookingId = (j['booking'] as Map?)?['id'] as String?,
        bookingCode = (j['booking'] as Map?)?['code'] as String?;
  final String id, status, myStatus, category, categoryId, brief, neededOn, customer;
  final Money? budget;
  final DateTime expiresAt;
  final List<SentQuote> quotes; // newest version first
  final String? bookingId, bookingCode;

  SentQuote? get openQuote => quotes.where((q) => q.status == 'SENT').firstOrNull;
  bool get canQuote => status == 'OPEN' && myStatus != 'DECLINED' && myStatus != 'CLOSED' && myStatus != 'ACCEPTED';
}

/// Inbox tabs → server filter.
const rfqTabs = <(String, String)>[('New', 'NEW'), ('Quoted', 'QUOTED'), ('Closed', 'CLOSED')];

final rfqListProvider = FutureProvider.autoDispose.family<List<RfqSummary>, String>((ref, status) async {
  ref.watch(sessionProvider.select((s) => s.vendorId));
  final r = await ref.watch(apiProvider).get<Map<String, dynamic>>('/vendor/rfqs', query: {'status': status});
  return [for (final x in r['data'] as List) RfqSummary.fromJson(x as Map<String, dynamic>)];
});

final rfqDetailProvider = FutureProvider.autoDispose.family<RfqDetail, String>((ref, id) async {
  ref.watch(sessionProvider.select((s) => s.vendorId));
  return RfqDetail.fromJson(await ref.watch(apiProvider).get<Map<String, dynamic>>('/vendor/rfqs/$id'));
});

/// Client checks mirroring the server (rfqs.service.ts sendQuote).
String? validateQuote({required List<QuoteLine> lines, required DateTime? start, required DateTime? end, required DateTime? validUntil, required String? serviceId, DateTime? now}) {
  final t = now ?? DateTime.now();
  if (serviceId == null) return 'Choose the listing this quote is for';
  if (lines.isEmpty || lines.any((l) => l.name.trim().isEmpty || l.qty < 1)) return 'Every line needs a description and quantity';
  if (lines.fold<int>(0, (s, l) => s + l.amountMinor) <= 0) return 'Quote total must be more than ₹0';
  if (start == null || end == null) return 'Set the event start and end';
  if (!end.isAfter(start)) return 'End must be after start';
  if (start.isBefore(t)) return 'Event time is in the past';
  if (validUntil == null || !validUntil.isAfter(t) || validUntil.isAfter(t.add(const Duration(days: 14)))) return 'Valid until must be within 14 days';
  if (validUntil.isAfter(start)) return 'Quote must expire before the event starts';
  return null;
}
