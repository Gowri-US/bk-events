import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:razorpay_flutter/razorpay_flutter.dart';

import '../../core/api/api_exception.dart';
import '../../core/catalog.dart';
import '../../core/format.dart';
import '../../core/ids.dart';
import '../../core/widgets/common.dart';
import '../booking/booking_result_screen.dart';
import '../bookings/bookings_repository.dart';
import 'payment_service.dart';

/// Pays the amount the server asks for (advance/full while the date is held, or the balance later).
/// Flow: server order → Razorpay checkout → server verification (HMAC + gateway fetch) → status from server.
class CheckoutScreen extends ConsumerStatefulWidget {
  const CheckoutScreen({super.key, required this.bookingId});
  final String bookingId;
  @override
  ConsumerState<CheckoutScreen> createState() => _CheckoutScreenState();
}

enum _Phase { idle, creating, inGateway, verifying, done, failed }

class _CheckoutScreenState extends ConsumerState<CheckoutScreen> {
  Razorpay? _rzp;
  _Phase _phase = _Phase.idle;
  String? _error;
  PaymentOrder? _order;
  PaymentStatus? _result;
  String _attemptKey = newIdempotencyKey();

  static bool get _gatewaySupported => !kIsWeb && (defaultTargetPlatform == TargetPlatform.android || defaultTargetPlatform == TargetPlatform.iOS);

  @override
  void initState() {
    super.initState();
    if (_gatewaySupported) {
      _rzp = Razorpay()
        ..on(Razorpay.EVENT_PAYMENT_SUCCESS, _onSuccess)
        ..on(Razorpay.EVENT_PAYMENT_ERROR, _onError)
        ..on(Razorpay.EVENT_EXTERNAL_WALLET, _onExternalWallet);
    }
  }

  @override
  void dispose() {
    _rzp?.clear();
    super.dispose();
  }

  Future<void> _pay(BookingDetail b) async {
    final kind = b.awaitingPayment ? b.firstPaymentKind : 'BALANCE';
    setState(() {
      _phase = _Phase.creating;
      _error = null;
    });
    try {
      final order = await ref.read(paymentServiceProvider).createOrder(b.id, kind, idempotencyKey: _attemptKey);
      _order = order;
      if (order.keyId == null || order.keyId!.isEmpty) throw ApiException(null, 'GATEWAY_ERROR', 'Online payment is not configured yet. Please try again later.');
      if (!_gatewaySupported) throw ApiException(null, 'UNSUPPORTED', 'Online payment works in the Android and iOS apps.');
      final me = ref.read(meProvider).value;
      setState(() => _phase = _Phase.inGateway);
      _rzp!.open({
        'key': order.keyId,
        'order_id': order.orderId,
        'amount': order.amount.amountMinor,
        'currency': 'INR',
        'name': 'BK Events',
        'description': '${kind == 'BALANCE' ? 'Balance' : kind == 'FULL' ? 'Payment' : 'Advance'} · ${b.code}',
        'prefill': {'name': order.prefill['name'] ?? me?.fullName, 'email': order.prefill['email'] ?? me?.email, 'contact': order.prefill['contact'] ?? me?.phone},
        'notes': order.notes,
        'theme': {'color': '#0B6E69'},
        'retry': {'enabled': true, 'max_count': 2},
      });
    } catch (e) {
      final err = ApiException.from(e);
      setState(() {
        _phase = _Phase.failed;
        _error = err.code == 'HOLD_EXPIRED' ? 'The time to pay has ended and the date was released. Please book again.' : err.toString();
        _attemptKey = newIdempotencyKey();
      });
    }
  }

  Future<void> _onSuccess(PaymentSuccessResponse r) async {
    final order = _order;
    if (order == null || r.paymentId == null || r.signature == null) return _onFailure('Payment response was incomplete. If money was deducted, it will be confirmed or refunded automatically.');
    setState(() => _phase = _Phase.verifying);
    try {
      final st = await ref.read(paymentServiceProvider).verify(order.paymentId, gatewayPaymentId: r.paymentId!, gatewayOrderId: r.orderId ?? order.orderId, signature: r.signature!);
      _finish(st);
    } catch (e) {
      // The webhook still confirms the payment server-side; show the server's latest view.
      await _refreshStatus(fallbackError: ApiException.from(e).toString());
    }
  }

  void _onError(PaymentFailureResponse r) {
    if (r.code == Razorpay.PAYMENT_CANCELLED) {
      setState(() {
        _phase = _Phase.idle;
        _error = 'Payment cancelled. Your date stays held until the time shown.';
        _attemptKey = newIdempotencyKey();
      });
      return;
    }
    _onFailure(r.message?.isNotEmpty == true ? r.message! : 'Payment failed. No money was taken, or it will be refunded automatically.');
  }

  /// UPI/wallet apps finish outside our checkout; the server learns the result from the gateway webhook.
  Future<void> _onExternalWallet(ExternalWalletResponse r) async {
    setState(() => _phase = _Phase.verifying);
    await Future<void>.delayed(const Duration(seconds: 3));
    await _refreshStatus();
  }

  Future<void> _refreshStatus({String? fallbackError}) async {
    final order = _order;
    if (order == null) return;
    try {
      _finish(await ref.read(paymentServiceProvider).status(order.paymentId));
    } catch (_) {
      _onFailure(fallbackError ?? 'We could not confirm the payment yet. Check the booking in a minute.');
    }
  }

  void _finish(PaymentStatus st) {
    ref.invalidate(bookingDetailProvider(widget.bookingId));
    if (st.captured) {
      setState(() {
        _phase = _Phase.done;
        _result = st;
      });
    } else {
      _onFailure(st.status == 'FAILED' ? 'Payment failed. No money was taken.' : 'Payment is ${humanize(st.status).toLowerCase()}. We will update your booking as soon as the bank confirms.');
    }
  }

  void _onFailure(String message) => setState(() {
        _phase = _Phase.failed;
        _error = message;
        _attemptKey = newIdempotencyKey();
      });

  @override
  Widget build(BuildContext context) {
    final b = ref.watch(bookingDetailProvider(widget.bookingId));
    return PopScope(
      canPop: _phase != _Phase.verifying && _phase != _Phase.creating,
      child: Scaffold(
        appBar: AppBar(title: const Text('Payment')),
        body: AsyncView(
          value: b,
          onRetry: () => ref.invalidate(bookingDetailProvider(widget.bookingId)),
          skeleton: SkeletonKind.detail,
          builder: (d) => FadeSwitch(
            child: _phase == _Phase.done
                ? _Success(key: const ValueKey('done'), result: _result!, booking: d)
                : _Summary(key: const ValueKey('summary'), booking: d, phase: _phase, error: _error, onPay: () => _pay(d)),
          ),
        ),
      ),
    );
  }
}

class _Summary extends StatelessWidget {
  const _Summary({super.key, required this.booking, required this.phase, required this.error, required this.onPay});
  final BookingDetail booking;
  final _Phase phase;
  final String? error;
  final VoidCallback onPay;

  @override
  Widget build(BuildContext context) {
    final b = booking;
    final t = context.text;
    final tk = context.tokens;
    final payable = b.awaitingPayment ? b.schedule.where((s) => s.kind == b.firstPaymentKind).firstOrNull?.amountMinor : b.due.amountMinor;
    final busy = phase == _Phase.creating || phase == _Phase.inGateway || phase == _Phase.verifying;
    final canPay = b.awaitingPayment || b.canPayBalance;
    final total = b.totals['total']?.amountMinor ?? 0;
    final paid = b.totals['paid']?.amountMinor ?? 0;
    return ListView(padding: const EdgeInsets.all(Space.gutter), children: [
      Reveal(
        child: HeroPanel(
          padding: const EdgeInsets.all(Space.lg),
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Text(payable == null ? 'Amount due' : (b.awaitingPayment ? (b.firstPaymentKind == 'ADVANCE' ? 'Advance to pay now' : 'Pay now') : 'Balance to pay'), style: t.bodyMedium?.copyWith(color: tk.onHero.withValues(alpha: .8))),
            const SizedBox(height: 2),
            FittedBox(
              fit: BoxFit.scaleDown,
              alignment: Alignment.centerLeft,
              child: Text(payable == null ? '—' : rupees(payable), style: t.displaySmall?.copyWith(color: tk.onHero, fontWeight: FontWeight.w800, fontFeatures: tabular)),
            ),
            const SizedBox(height: Space.md),
            Text(b.service, maxLines: 2, overflow: TextOverflow.ellipsis, style: t.titleMedium?.copyWith(color: tk.onHero)),
            Text('${b.vendorName} · ${b.code}', maxLines: 1, overflow: TextOverflow.ellipsis, style: t.bodySmall?.copyWith(color: tk.onHero.withValues(alpha: .8))),
            Text(fmtDateTime(b.startsAt), style: t.bodySmall?.copyWith(color: tk.onHero.withValues(alpha: .8))),
          ]),
        ),
      ),
      const SizedBox(height: Space.md),
      Reveal(
        index: 1,
        child: Card(
          child: Padding(
            padding: const EdgeInsets.all(Space.md),
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              KeyValue('Booking total', b.totals['total']?.formatted ?? '—'),
              KeyValue('Paid so far', b.totals['paid']?.formatted ?? '₹0'),
              if (total > 0) ...[
                const SizedBox(height: Space.xs),
                SmoothProgress(value: paid / total, color: tk.success, backgroundColor: tk.neutralSoft),
              ],
              if (payable != null) ...[
                const Divider(height: Space.xl),
                KeyValue(b.awaitingPayment ? (b.firstPaymentKind == 'ADVANCE' ? 'Advance to pay now' : 'Pay now') : 'Balance to pay', rupees(payable), bold: true),
              ],
            ]),
          ),
        ),
      ),
      if (b.awaitingPayment && b.holdExpiresAt != null)
        Padding(
          padding: const EdgeInsets.only(top: Space.sm),
          child: Reveal(
            index: 2,
            child: InfoBanner(
              icon: Icons.timer_outlined,
              tone: Tone.waiting,
              text: 'Your date is held for ${timeLeft(b.holdExpiresAt)}. Pay before it ends to confirm.',
            ),
          ),
        ),
      if (!canPay) Padding(padding: const EdgeInsets.only(top: Space.md), child: InfoBanner(icon: Icons.check_circle_outline_rounded, tone: Tone.neutral, text: 'Nothing to pay right now.')),
      Collapse(
        show: error != null,
        child: Padding(padding: const EdgeInsets.only(top: Space.md), child: InfoBanner(icon: Icons.info_outline_rounded, tone: Tone.danger, text: error ?? '')),
      ),
      const SizedBox(height: Space.xl),
      PrimaryButton(
        icon: Icons.lock_rounded,
        busy: busy,
        onPressed: !canPay || busy ? null : onPay,
        label: switch (phase) {
          _Phase.creating => 'Preparing…',
          _Phase.inGateway => 'Waiting for payment…',
          _Phase.verifying => 'Confirming with bank…',
          _ => payable == null ? 'Pay' : 'Pay ${rupees(payable)}',
        },
      ),
      const SizedBox(height: Space.sm),
      Row(mainAxisAlignment: MainAxisAlignment.center, children: [
        Icon(Icons.verified_user_outlined, size: 16, color: tk.muted),
        const SizedBox(width: 6),
        Flexible(child: Text('Secured by Razorpay · UPI, cards, netbanking', textAlign: TextAlign.center, style: t.bodySmall)),
      ]),
    ]);
  }
}

class _Success extends StatelessWidget {
  const _Success({super.key, required this.result, required this.booking});
  final PaymentStatus result;
  final BookingDetail booking;
  @override
  Widget build(BuildContext context) {
    final confirmed = result.bookingStatus == 'CONFIRMED';
    return Stack(children: [
      // The app's one celebration: petals fall once when a booking is confirmed.
      if (confirmed) const Positioned.fill(child: PetalBurst()),
      Center(
        child: SingleChildScrollView(
          padding: const EdgeInsets.all(Space.xl),
          child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
            Center(child: ResultMedallion(icon: confirmed ? Icons.celebration_rounded : Icons.check_circle_rounded, tone: confirmed ? Tone.celebrate : Tone.success)),
            const SizedBox(height: Space.xl),
            Reveal(index: 1, child: Text(confirmed ? 'Booking confirmed!' : 'Payment received', textAlign: TextAlign.center, style: context.text.headlineMedium)),
            const SizedBox(height: Space.xs),
            Reveal(
              index: 2,
              child: Text('${result.amount.formatted} paid for ${result.bookingCode}. A receipt is in your booking.', textAlign: TextAlign.center, style: context.text.bodyLarge?.copyWith(color: context.tokens.muted)),
            ),
            const SizedBox(height: Space.xxl),
            Reveal(index: 3, child: PrimaryButton(onPressed: () => context.pushReplacement('/booking/${booking.id}'), label: 'View booking')),
          ]),
        ),
      ),
    ]);
  }
}
