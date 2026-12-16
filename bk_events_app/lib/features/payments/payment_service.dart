import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../core/api/api_client.dart';
import '../../core/format.dart';
import '../../core/ids.dart';
import '../../core/providers.dart';

/// Order created by POST /bookings/{id}/payments (server decides the amount; app never computes it).
class PaymentOrder {
  PaymentOrder.fromJson(Map<String, dynamic> j)
      : paymentId = j['payment_id'] as String,
        gateway = j['gateway'] as String? ?? 'razorpay',
        keyId = j['key_id'] as String?,
        orderId = j['gateway_order_id'] as String,
        amount = Money.fromJson(j['amount'])!,
        prefill = (j['prefill'] as Map?)?.cast<String, dynamic>() ?? const {},
        notes = (j['notes'] as Map?)?.cast<String, dynamic>() ?? const {};
  final String paymentId, gateway, orderId;
  final String? keyId; // publishable key id only — secrets stay on the server
  final Money amount;
  final Map<String, dynamic> prefill, notes;
}

class PaymentStatus {
  PaymentStatus.fromJson(Map<String, dynamic> j)
      : paymentId = j['payment_id'] as String,
        status = j['status'] as String,
        kind = j['kind'] as String,
        amount = Money.fromJson(j['amount'])!,
        bookingId = (j['booking'] as Map)['id'] as String,
        bookingCode = (j['booking'] as Map)['code'] as String,
        bookingStatus = (j['booking'] as Map)['status'] as String,
        bookingPaymentStatus = (j['booking'] as Map)['payment_status'] as String?;
  final String paymentId, status, kind, bookingId, bookingCode, bookingStatus;
  final Money amount;
  final String? bookingPaymentStatus;

  bool get captured => status == 'CAPTURED';
}

class PaymentService {
  PaymentService(this.api);
  final ApiClient api;

  /// One idempotency key per pay attempt: a double tap can't open two orders.
  Future<PaymentOrder> createOrder(String bookingId, String kind, {String? idempotencyKey}) async =>
      PaymentOrder.fromJson(await api.post<Map<String, dynamic>>('/bookings/$bookingId/payments', body: {'kind': kind}, idempotencyKey: idempotencyKey ?? newIdempotencyKey()));

  /// Server checks the HMAC signature and re-fetches the payment from the gateway — the checkout callback alone proves nothing.
  Future<PaymentStatus> verify(String paymentId, {required String gatewayPaymentId, required String gatewayOrderId, required String signature}) async =>
      PaymentStatus.fromJson(await api.post<Map<String, dynamic>>('/payments/$paymentId/verify',
          body: {'razorpay_payment_id': gatewayPaymentId, 'razorpay_order_id': gatewayOrderId, 'razorpay_signature': signature}));

  Future<PaymentStatus> status(String paymentId) async => PaymentStatus.fromJson(await api.get<Map<String, dynamic>>('/payments/$paymentId'));

  Future<String> receiptUrl(String paymentId) async => (await api.get<Map<String, dynamic>>('/payments/$paymentId/receipt'))['url'] as String;
}

final paymentServiceProvider = Provider((ref) => PaymentService(ref.watch(apiProvider)));
