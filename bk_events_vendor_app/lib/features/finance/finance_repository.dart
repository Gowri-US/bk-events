import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../core/format.dart';
import '../../core/ids.dart';
import '../../core/providers.dart';
import '../chat/chat_repository.dart';

class FinanceSummary {
  FinanceSummary.fromJson(Map<String, dynamic> j)
      : earned = Money.fromJson(j['earned'])!,
        deductions = Money.fromJson(j['deductions'])!,
        refunds = Money.fromJson(j['refunds'])!,
        penalties = Money.fromJson(j['penalties'])!,
        paidOut = Money.fromJson(j['paid_out'])!,
        balance = Money.fromJson(j['balance'])!,
        availableNow = Money.fromJson(j['available_now'])!,
        pendingRelease = Money.fromJson(j['pending_release'])!,
        inPayout = Money.fromJson(j['in_payout'])!,
        minPayout = Money.fromJson(j['min_payout'])!,
        bankLast4 = (j['bank'] as Map?)?['account_last4'] as String?,
        bankStatus = (j['bank'] as Map?)?['status'] as String?,
        bankCoolingUntil = parseTime((j['bank'] as Map?)?['cooling_until']);
  final Money earned, deductions, refunds, penalties, paidOut, balance, availableNow, pendingRelease, inPayout, minPayout;
  final String? bankLast4, bankStatus;
  final DateTime? bankCoolingUntil;

  /// Mirrors the server rules so the button is only offered when a request can succeed.
  String? get payoutBlocker {
    if (bankLast4 == null) return 'Add a bank account to receive payouts.';
    if (bankStatus != 'VERIFIED') return 'Your bank account is still being verified.';
    if (bankCoolingUntil != null && bankCoolingUntil!.isAfter(DateTime.now())) return 'New bank account: payouts open ${fmtDateTime(bankCoolingUntil)}.';
    if (inPayout.amountMinor > 0) return 'A payout is already in progress.';
    if (availableNow.amountMinor < minPayout.amountMinor) return 'Minimum payout is ${minPayout.formatted}.';
    return null;
  }
}

class LedgerRow {
  LedgerRow.fromJson(Map<String, dynamic> j)
      : type = j['type'] as String,
        amount = Money.fromJson(j['amount'])!,
        bookingCode = j['booking_code'] as String?,
        memo = j['memo'] as String?,
        releasesAt = parseTime(j['releases_at']),
        at = parseTime(j['at'])!;
  final String type;
  final Money amount;
  final String? bookingCode, memo;
  final DateTime? releasesAt;
  final DateTime at;
}

class Payout {
  Payout.fromJson(Map<String, dynamic> j)
      : id = j['id'] as String,
        amount = Money.fromJson(j['amount'])!,
        status = j['status'] as String,
        utr = j['utr'] as String?,
        requestedAt = parseTime(j['requested_at'])!,
        paidAt = parseTime(j['paid_at']),
        note = j['note'] as String?;
  final String id, status;
  final Money amount;
  final String? utr, note;
  final DateTime requestedAt;
  final DateTime? paidAt;
}

String _vendor(Ref ref) => ref.watch(sessionProvider.select((s) => s.vendorId)) ?? '';

final financeSummaryProvider = FutureProvider.autoDispose<FinanceSummary>((ref) async {
  _vendor(ref);
  refreshOnBookingEvents(ref);
  return FinanceSummary.fromJson(await ref.watch(apiProvider).get<Map<String, dynamic>>('/vendor/finance/summary'));
});

final ledgerProvider = FutureProvider.autoDispose<List<LedgerRow>>((ref) async {
  _vendor(ref);
  final r = await ref.watch(apiProvider).get<Map<String, dynamic>>('/vendor/finance/ledger', query: {'limit': 50});
  return [for (final x in r['data'] as List) LedgerRow.fromJson(x as Map<String, dynamic>)];
});

final payoutsProvider = FutureProvider.autoDispose<List<Payout>>((ref) async {
  _vendor(ref);
  final r = await ref.watch(apiProvider).get<dynamic>('/vendor/payouts');
  final list = r is Map ? r['data'] as List : r as List;
  return [for (final x in list) Payout.fromJson(x as Map<String, dynamic>)];
});

Future<void> requestPayout(WidgetRef ref) async {
  await ref.read(apiProvider).post<dynamic>('/vendor/payouts', body: {}, idempotencyKey: newIdempotencyKey());
  ref.invalidate(financeSummaryProvider);
  ref.invalidate(payoutsProvider);
  ref.invalidate(ledgerProvider);
}
