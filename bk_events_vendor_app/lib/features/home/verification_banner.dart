import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';

import '../../core/widgets/common.dart';

/// Shown on Home/Profile while the business waits for admin approval (or needs changes).
class VerificationBanner extends StatelessWidget {
  const VerificationBanner({super.key, required this.status});
  final String status;

  static const waiting = {'PENDING', 'UNDER_REVIEW', 'RESUBMITTED'};

  @override
  Widget build(BuildContext context) {
    if (waiting.contains(status)) return _Waiting(status: status);
    if (status == 'REJECTED') {
      return InfoBanner(
        icon: Icons.report_outlined,
        tone: Tone.danger,
        title: 'Changes needed',
        text: 'Our team asked for corrections. Tap to see what to fix.',
        onTap: () => context.push('/verification'),
      );
    }
    if (status == 'SUSPENDED') {
      return const InfoBanner(icon: Icons.block, tone: Tone.danger, title: 'Account suspended', text: 'Contact support for details.');
    }
    if (status == 'DRAFT') {
      return InfoBanner(
        icon: Icons.assignment_outlined,
        tone: Tone.brand,
        title: 'Finish your registration',
        text: 'Add the remaining details and submit for verification.',
        onTap: () => context.push('/verification'),
      );
    }
    return const SizedBox.shrink();
  }
}

/// Marigold card with a breathing dot and a three-stop track: Submitted → In review → Live.
class _Waiting extends StatelessWidget {
  const _Waiting({required this.status});
  final String status;

  @override
  Widget build(BuildContext context) {
    final tk = context.tokens;
    // Submitted is always done here; In review fills further once a reviewer has picked it up.
    final review = status == 'UNDER_REVIEW' ? .65 : .2;
    return Container(
      padding: const EdgeInsets.all(Space.md),
      decoration: BoxDecoration(
        color: tk.waitingSoft,
        borderRadius: Radii.rCard,
        border: Border.all(color: tk.waiting.withValues(alpha: .35)),
      ),
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Row(children: [
          PulseDot(color: tk.waiting),
          const SizedBox(width: Space.xs),
          Expanded(child: Text('Under verification', style: context.text.titleMedium?.copyWith(color: tk.onWaitingSoft))),
        ]),
        const SizedBox(height: Space.xxs),
        Text('We are checking your details. You can set up your listings meanwhile — customers see them once you are approved.',
            style: context.text.bodyMedium?.copyWith(color: tk.onWaitingSoft)),
        const SizedBox(height: Space.md),
        Row(children: [
          for (final (i, label) in const ['Submitted', 'In review', 'Live'].indexed) ...[
            Expanded(
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                TweenAnimationBuilder<double>(
                  tween: Tween(begin: 0, end: i == 0 ? 1 : (i == 1 ? review : 0)),
                  duration: Motion.of(context, const Duration(milliseconds: 900)),
                  curve: Motion.emphasized,
                  builder: (_, v, _) => ClipRRect(
                    borderRadius: BorderRadius.circular(2),
                    child: LinearProgressIndicator(value: v, minHeight: 4, color: tk.waiting, backgroundColor: tk.waiting.withValues(alpha: .18)),
                  ),
                ),
                const SizedBox(height: 6),
                Text(label, style: context.text.labelSmall?.copyWith(color: i <= 1 ? tk.onWaitingSoft : tk.onWaitingSoft.withValues(alpha: .55))),
              ]),
            ),
            if (i < 2) const SizedBox(width: Space.xs),
          ],
        ]),
      ]),
    );
  }
}
