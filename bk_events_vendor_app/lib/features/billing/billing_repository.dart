import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../core/api/api_client.dart';
import '../../core/format.dart';
import '../../core/providers.dart';

class Plan {
  Plan.fromJson(Map<String, dynamic> j)
      : id = j['id'] as String,
        name = j['name'] as String? ?? 'Plan',
        price = Money.fromJson(j['price'])!,
        per = switch (j['interval']) { 'YEARLY' => 'per year', 'QUARTERLY' => 'per 3 months', _ => 'per month' },
        features = [for (final f in j['features'] as List? ?? const []) '$f'],
        commissionBps = (j['commission_bps'] as num? ?? 0).toInt();
  final String id, name;

  /// How often it is paid: 'per month', 'per 3 months', 'per year'.
  final String per;
  final Money price;

  /// What the vendor gets, one line each.
  final List<String> features;
  final int commissionBps;
}

class SubscriptionItem {
  SubscriptionItem.fromJson(Map<String, dynamic> j)
      : id = j['id'] as String,
        planId = (j['plan'] as Map)['id'] as String,
        planName = (j['plan'] as Map)['name'] as String? ?? 'Plan',
        status = j['status'] as String,
        amount = Money.fromJson(j['amount'])!,
        cash = j['method'] == 'CASH',
        paidAt = parseTime(j['paid_at']),
        startsAt = parseTime(j['starts_at']),
        endsAt = parseTime(j['ends_at']);
  final String id, planId, planName, status;
  final Money amount;
  final bool cash;
  final DateTime? paidAt, startsAt, endsAt;
}

/// GET /vendor/billing: how this business pays BK Events, and whether customers can see it.
class Billing {
  Billing.fromJson(Map<String, dynamic> j)
      : onSubscription = j['mode'] == 'SUBSCRIPTION',
        visible = j['visible_to_customers'] as bool? ?? false,
        current = j['current'] == null ? null : SubscriptionItem.fromJson(j['current'] as Map<String, dynamic>),
        pending = j['pending'] == null ? null : SubscriptionItem.fromJson(j['pending'] as Map<String, dynamic>),
        paidUntil = parseTime(j['paid_until']),
        expiredAt = parseTime(j['expired_at']),
        onlineAvailable = j['online_available'] as bool? ?? false,
        plans = [for (final p in j['plans'] as List? ?? const []) Plan.fromJson(p as Map<String, dynamic>)],
        history = [for (final s in j['history'] as List? ?? const []) SubscriptionItem.fromJson(s as Map<String, dynamic>)];
  final bool onSubscription, visible, onlineAvailable;
  final SubscriptionItem? current, pending;
  final DateTime? paidUntil, expiredAt;
  final List<Plan> plans;
  final List<SubscriptionItem> history;

  /// Subscription without a paid period: customers can't see the listings until it is paid.
  bool get mustPay => onSubscription && current == null;

  int? daysLeft([DateTime? now]) => paidUntil?.difference(now ?? DateTime.now()).inDays;

  /// Ends within a week and no renewal is paid yet.
  bool endsSoon([DateTime? now]) => onSubscription && current != null && (daysLeft(now) ?? 99) < 7;
}

/// What Razorpay needs to take the payment; the server decides the amount.
class SubscriptionOrder {
  SubscriptionOrder.fromJson(Map<String, dynamic> j)
      : subscriptionId = j['subscription_id'] as String,
        keyId = j['key_id'] as String? ?? '',
        orderId = j['gateway_order_id'] as String,
        amount = Money.fromJson(j['amount'])!,
        plan = j['plan'] as String? ?? 'Subscription',
        prefill = (j['prefill'] as Map? ?? const {}).cast<String, dynamic>();
  final String subscriptionId, keyId, orderId, plan;
  final Money amount;
  final Map<String, dynamic> prefill;
}

class BillingRepository {
  BillingRepository(this.api);
  final ApiClient api;

  Future<Billing> get() async => Billing.fromJson(await api.get<Map<String, dynamic>>('/vendor/billing'));

  Future<SubscriptionOrder> checkout(String? planId, {required String idempotencyKey}) async =>
      SubscriptionOrder.fromJson(await api.post<Map<String, dynamic>>('/vendor/billing/checkout', body: {'plan_id': ?planId}, idempotencyKey: idempotencyKey));

  Future<Billing> verify(String subscriptionId, {required String paymentId, required String orderId, required String signature}) async =>
      Billing.fromJson(await api.post<Map<String, dynamic>>('/vendor/billing/subscriptions/$subscriptionId/verify',
          body: {'razorpay_payment_id': paymentId, 'razorpay_order_id': orderId, 'razorpay_signature': signature}));
}

final billingRepositoryProvider = Provider((ref) => BillingRepository(ref.watch(apiProvider)));

final billingProvider = FutureProvider.autoDispose<Billing>((ref) {
  ref.watch(sessionProvider.select((s) => s.vendorId));
  return ref.watch(billingRepositoryProvider).get();
});
