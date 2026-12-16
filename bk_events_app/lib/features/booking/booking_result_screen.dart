import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';

import '../../core/widgets/common.dart';

/// C14: after creating a booking — request sent (vendor responds) or pay now to confirm.
class BookingResultScreen extends StatelessWidget {
  const BookingResultScreen({super.key, required this.bookingId, required this.status, required this.code});
  final String bookingId, status, code;

  @override
  Widget build(BuildContext context) {
    final payNow = status == 'AWAITING_PAYMENT';
    final confirmed = status == 'CONFIRMED'; // online payment is off: booked without paying in the app
    final tone = payNow ? Tone.waiting : (confirmed ? Tone.success : Tone.brand);
    return Scaffold(
      body: SafeArea(
        child: Center(
          child: SingleChildScrollView(
            padding: const EdgeInsets.all(Space.xl),
            child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
              Center(child: ResultMedallion(icon: payNow ? Icons.lock_clock_rounded : (confirmed ? Icons.celebration_rounded : Icons.mark_email_read_rounded), tone: tone, pulse: payNow)),
              const SizedBox(height: Space.xl),
              Reveal(index: 1, child: Text(payNow ? 'Date held for you' : (confirmed ? 'You are booked!' : 'Request sent!'), textAlign: TextAlign.center, style: context.text.headlineMedium)),
              const SizedBox(height: Space.xs),
              Reveal(
                index: 2,
                child: Text(
                  payNow
                      ? 'Pay the advance now to confirm $code. The hold ends soon.'
                      : confirmed
                          ? 'Booking $code is confirmed. Pay the vendor directly; their contact is on the booking.'
                          : 'The vendor usually responds within 48 hours. We will notify you. Booking $code.',
                  textAlign: TextAlign.center,
                  style: context.text.bodyLarge?.copyWith(color: context.tokens.muted),
                ),
              ),
              const SizedBox(height: Space.xxl),
              Reveal(
                index: 3,
                child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
                  if (payNow) PrimaryButton(icon: Icons.lock_rounded, onPressed: () => context.pushReplacement('/pay/$bookingId'), label: 'Pay now'),
                  if (payNow) const SizedBox(height: Space.sm),
                  PressScale(child: OutlinedButton(onPressed: () => context.pushReplacement('/booking/$bookingId'), child: const Text('View booking'))),
                  const SizedBox(height: Space.xs),
                  TextButton(onPressed: () => context.go('/home'), child: const Text('Back to home')),
                ]),
              ),
            ]),
          ),
        ),
      ),
    );
  }
}

/// Large icon inside an arched window that springs in; rings pulse softly for time-sensitive states.
class ResultMedallion extends StatelessWidget {
  const ResultMedallion({super.key, required this.icon, required this.tone, this.pulse = false});
  final IconData icon;
  final Tone tone;
  final bool pulse;

  @override
  Widget build(BuildContext context) {
    final (bg, _) = tone.colors(context);
    final accent = tone.accent(context);
    return TweenAnimationBuilder<double>(
      tween: Tween(begin: 0, end: 1),
      duration: Motion.of(context, const Duration(milliseconds: 820)),
      curve: Curves.elasticOut,
      builder: (_, v, child) => Transform.scale(scale: .55 + .45 * v, child: child),
      child: SizedBox(
        width: 132,
        height: 148,
        child: Stack(alignment: Alignment.center, children: [
          ClipPath(
            clipper: const ArchClipper(bottomRadius: 28),
            child: Container(width: 132, height: 148, color: bg),
          ),
          Positioned.fill(child: ArchMotif(color: accent.withValues(alpha: .5), rings: 3, anchor: const Alignment(0, 1.05))),
          Align(
            alignment: const Alignment(0, .3),
            child: pulse ? Stack(alignment: Alignment.center, children: [PulseDot(color: accent.withValues(alpha: .25), size: 34), Icon(icon, size: 48, color: accent)]) : Icon(icon, size: 52, color: accent),
          ),
        ]),
      ),
    );
  }
}
