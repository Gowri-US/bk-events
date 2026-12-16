import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:razorpay_flutter/razorpay_flutter.dart';

import '../../core/api/api_exception.dart';
import '../../core/format.dart';
import '../../core/ids.dart';
import '../../core/widgets/common.dart';
import '../profile/profile_repository.dart';
import 'billing_repository.dart';

/// How the business pays BK Events: commission, or a plan with its end date, renewal and payment.
class BillingScreen extends ConsumerStatefulWidget {
  const BillingScreen({super.key});
  @override
  ConsumerState<BillingScreen> createState() => _BillingScreenState();
}

class _BillingScreenState extends ConsumerState<BillingScreen> {
  Razorpay? _rzp;
  SubscriptionOrder? _order;
  String? _planId, _error;
  bool _busy = false;
  String _attemptKey = newIdempotencyKey();

  static bool get _gatewaySupported => !kIsWeb && (defaultTargetPlatform == TargetPlatform.android || defaultTargetPlatform == TargetPlatform.iOS);

  @override
  void dispose() {
    _rzp?.clear();
    super.dispose();
  }

  Future<void> _pay(String? planId) async {
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      final order = _order = await ref.read(billingRepositoryProvider).checkout(planId, idempotencyKey: _attemptKey);
      if (!_gatewaySupported) throw ApiException(null, 'UNSUPPORTED', 'Online payment works in the Android and iOS apps.');
      _rzp ??= Razorpay()
        ..on(Razorpay.EVENT_PAYMENT_SUCCESS, _onSuccess)
        ..on(Razorpay.EVENT_PAYMENT_ERROR, _onError)
        ..on(Razorpay.EVENT_EXTERNAL_WALLET, (ExternalWalletResponse _) => _reload());
      _rzp!.open({
        'key': order.keyId,
        'order_id': order.orderId,
        'amount': order.amount.amountMinor,
        'currency': 'INR',
        'name': 'BK Events',
        'description': '${order.plan} subscription',
        'prefill': order.prefill,
        'theme': {'color': '#0B6E69'},
      });
    } catch (e) {
      _fail(ApiException.from(e).message);
    }
  }

  Future<void> _onSuccess(PaymentSuccessResponse r) async {
    final order = _order;
    if (order == null || r.paymentId == null || r.signature == null) return _reload();
    try {
      await ref.read(billingRepositoryProvider).verify(order.subscriptionId, paymentId: r.paymentId!, orderId: r.orderId ?? order.orderId, signature: r.signature!);
      if (mounted) ScaffoldMessenger.of(context).showSnackBar(const SnackBar(content: Text('Paid. Your plan is active.')));
      _reload();
    } catch (_) {
      // Razorpay also tells the server directly, so a lost connection here does not lose the payment.
      _fail('We could not confirm the payment yet. Pull down to refresh in a minute before paying again.');
      ref.invalidate(billingProvider);
    }
  }

  void _onError(PaymentFailureResponse r) =>
      _fail(r.code == Razorpay.PAYMENT_CANCELLED ? 'Payment cancelled. Nothing was charged.' : 'The payment did not go through. Please try again.');

  void _reload() {
    if (!mounted) return;
    setState(() {
      _busy = false;
      _attemptKey = newIdempotencyKey();
    });
    ref.invalidate(billingProvider);
  }

  void _fail(String message) {
    if (!mounted) return;
    setState(() {
      _busy = false;
      _error = message;
      _attemptKey = newIdempotencyKey();
    });
  }

  @override
  Widget build(BuildContext context) {
    final owner = ref.watch(profileProvider).value?.isOwner ?? false;
    return Scaffold(
      appBar: AppBar(title: const Text('Subscription')),
      body: RefreshIndicator(
        onRefresh: () => ref.refresh(billingProvider.future),
        child: AsyncView(
          value: ref.watch(billingProvider),
          onRetry: () => ref.invalidate(billingProvider),
          builder: (b) => _content(b, owner),
        ),
      ),
    );
  }

  Widget _content(Billing b, bool owner) {
    final t = context.text;
    final tk = context.tokens;
    // Default choice: the plan waiting for payment, else the one that ran last.
    final selected = _planId ?? b.pending?.planId ?? b.current?.planId ?? b.history.firstOrNull?.planId;
    final plan = b.plans.where((p) => p.id == selected).firstOrNull;
    final (icon, tone, title, text) = b.mustPay
        ? (
            Icons.visibility_off_outlined,
            Tone.danger,
            b.expiredAt != null ? 'Expired on ${fmtDate(b.expiredAt)}' : 'Not paid yet',
            'Customers cannot see your listings until you pay. Bookings you already have are not affected.',
          )
        : b.current != null
            ? (Icons.verified_outlined, Tone.success, '${b.current!.planName} plan is active', 'Paid until ${fmtDate(b.paidUntil)}.')
            : (Icons.percent_rounded, Tone.brand, 'You are on commission', 'BK Events keeps a share of each booking. With a plan you pay a fixed price instead.');

    return ListView(padding: const EdgeInsets.fromLTRB(Space.gutter, Space.sm, Space.gutter, Space.xxl), children: [
      InfoBanner(icon: icon, tone: tone, title: title, text: text),
      if (b.plans.isNotEmpty) ...[
        SectionHeader(b.current != null ? 'Renew or change plan' : 'Choose a plan'),
        RadioGroup<String>(
          groupValue: selected,
          onChanged: (v) => _busy ? null : setState(() => _planId = v),
          child: Card(
            child: Column(children: [
              for (final p in b.plans)
                RadioListTile<String>(
                  value: p.id,
                  title: Text(p.name),
                  subtitle: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                    for (final line in [
                      ...p.features,
                      p.commissionBps == 0 ? 'No commission on bookings' : '${(p.commissionBps / 100).toStringAsFixed(p.commissionBps % 100 == 0 ? 0 : 2)}% commission on bookings',
                    ])
                      Padding(
                        padding: const EdgeInsets.only(top: 4),
                        child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
                          Icon(Icons.check_rounded, size: 16, color: tk.success),
                          const SizedBox(width: 6),
                          Expanded(child: Text(line)),
                        ]),
                      ),
                  ]),
                  secondary: Column(mainAxisAlignment: MainAxisAlignment.center, crossAxisAlignment: CrossAxisAlignment.end, children: [
                    Text(p.price.formatted, style: t.titleSmall?.copyWith(fontFeatures: tabular)),
                    Text(p.per, style: t.bodySmall),
                  ]),
                ),
            ]),
          ),
        ),
        if (b.current != null)
          Padding(padding: const EdgeInsets.only(top: Space.xs), child: Text('The new period starts when the current one ends, so no days are lost.', style: t.bodySmall)),
        const SizedBox(height: Space.md),
        Collapse(show: _error != null, child: Padding(padding: const EdgeInsets.only(bottom: Space.md), child: InfoBanner(icon: Icons.error_outline, tone: Tone.danger, text: _error ?? ''))),
        if (!owner)
          Text('Only the business owner can pay.', textAlign: TextAlign.center, style: t.bodySmall)
        else if (b.onlineAvailable)
          PrimaryButton(busy: _busy, icon: Icons.lock_outline, onPressed: _busy || plan == null ? null : () => _pay(plan.id), label: _busy ? 'Please wait…' : plan == null ? 'Choose a plan' : 'Pay ${plan.price.formatted}')
        else
          const InfoBanner(icon: Icons.payments_outlined, tone: Tone.neutral, text: 'Online payment is not available yet. Pay BK Events directly and we will activate your plan.'),
      ],
      if (b.pending != null && b.pending!.cash)
        Padding(
          padding: const EdgeInsets.only(top: Space.md),
          child: InfoBanner(icon: Icons.hourglass_top_rounded, text: 'BK Events is waiting for your payment of ${b.pending!.amount.formatted} for ${b.pending!.planName}.'),
        ),
      if (b.history.isNotEmpty) ...[
        const SectionHeader('Payment history'),
        Card(
          child: Column(children: [
            for (final (i, s) in b.history.indexed) ...[
              if (i > 0) const Divider(indent: Space.md, endIndent: Space.md),
              ListTile(
                title: Text('${s.planName}, ${s.amount.formatted}'),
                subtitle: Text(s.paidAt == null ? (s.status == 'CANCELLED' ? 'Cancelled' : 'Not paid') : '${fmtDate(s.startsAt)} to ${fmtDate(s.endsAt)}', style: t.bodySmall?.copyWith(color: tk.muted, fontFeatures: tabular)),
                trailing: StatusChip(s.status),
              ),
            ],
          ]),
        ),
      ],
    ]);
  }
}
