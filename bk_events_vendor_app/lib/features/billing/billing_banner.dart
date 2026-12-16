import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../core/format.dart';
import '../../core/widgets/common.dart';
import 'billing_repository.dart';

/// Home: says when the subscription must be paid (listings hidden) or is about to end. Silent otherwise.
class BillingBanner extends ConsumerWidget {
  const BillingBanner({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final b = ref.watch(billingProvider).value;
    if (b == null || !(b.mustPay || b.endsSoon())) return const SizedBox.shrink();
    return Padding(
      padding: const EdgeInsets.only(bottom: Space.md),
      child: InfoBanner(
        icon: b.mustPay ? Icons.visibility_off_outlined : Icons.schedule_outlined,
        tone: b.mustPay ? Tone.danger : Tone.waiting,
        title: b.mustPay ? (b.expiredAt != null ? 'Your subscription has expired' : 'Subscription not paid yet') : 'Your plan ends on ${fmtDate(b.paidUntil)}',
        text: b.mustPay ? 'Customers cannot see your listings. Pay to show them again.' : 'Renew now to stay visible. You keep the days you have left.',
        onTap: () => context.push('/subscription'),
      ),
    );
  }
}
