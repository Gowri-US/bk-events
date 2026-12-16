import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../api/api_exception.dart';
import '../format.dart';
import '../ui/motion.dart';
import '../ui/skeleton.dart';
import '../ui/tokens.dart';

export '../ui/brand.dart';
export '../ui/motion.dart';
export '../ui/skeleton.dart';
export '../ui/tokens.dart';

/// Loading (skeleton) / error (with retry) / data for an AsyncValue, cross-fading between states.
class AsyncView<T> extends StatelessWidget {
  const AsyncView({super.key, required this.value, required this.builder, this.onRetry, this.skeleton = SkeletonKind.cards, this.skeletonCount = 3});
  final AsyncValue<T> value;
  final Widget Function(T data) builder;
  final VoidCallback? onRetry;
  final SkeletonKind skeleton;
  final int skeletonCount;

  @override
  Widget build(BuildContext context) {
    // Each state fades in when it appears (keyed, so a data refresh doesn't re-animate). The old state
    // is dropped at once rather than overlapped, which keeps layout safe inside scroll views.
    return value.when(
      data: (d) => _FadeIn(key: const ValueKey('data'), child: builder(d)),
      loading: () => _FadeIn(key: const ValueKey('loading'), child: SkeletonView(kind: skeleton, count: skeletonCount)),
      error: (e, _) => _FadeIn(key: const ValueKey('error'), child: ErrorPanel(error: e, onRetry: onRetry)),
    );
  }
}

class _FadeIn extends StatelessWidget {
  const _FadeIn({super.key, required this.child});
  final Widget child;

  @override
  Widget build(BuildContext context) => TweenAnimationBuilder<double>(
        tween: Tween(begin: 0, end: 1),
        duration: Motion.of(context, Motion.medium),
        curve: Curves.easeOut,
        builder: (_, v, c) => Opacity(opacity: v, child: c),
        child: child,
      );
}

/// Icon in a soft tinted disc that settles in with a small spring — used by empty and error states.
class _StateIcon extends StatelessWidget {
  const _StateIcon({required this.icon, required this.bg, required this.fg});
  final IconData icon;
  final Color bg, fg;

  @override
  Widget build(BuildContext context) => TweenAnimationBuilder<double>(
        tween: Tween(begin: 0, end: 1),
        duration: Motion.of(context, const Duration(milliseconds: 620)),
        curve: Curves.elasticOut,
        builder: (_, v, child) => Transform.scale(scale: .6 + .4 * v, child: Transform.rotate(angle: (1 - v) * -.25, child: child)),
        child: Container(
          width: 76,
          height: 76,
          decoration: BoxDecoration(color: bg, borderRadius: BorderRadius.circular(26)),
          child: Icon(icon, size: 34, color: fg),
        ),
      );
}

class ErrorPanel extends StatelessWidget {
  const ErrorPanel({super.key, required this.error, this.onRetry});
  final Object error;
  final VoidCallback? onRetry;

  @override
  Widget build(BuildContext context) {
    final tk = context.tokens;
    return Center(
      child: Padding(
        padding: const EdgeInsets.all(Space.xl),
        child: Reveal(
          child: Column(mainAxisSize: MainAxisSize.min, children: [
            _StateIcon(icon: Icons.cloud_off_outlined, bg: tk.dangerSoft, fg: tk.danger),
            const SizedBox(height: Space.md),
            Text('Couldn’t load this', style: context.text.titleMedium, textAlign: TextAlign.center),
            const SizedBox(height: Space.xxs),
            ConstrainedBox(
              constraints: const BoxConstraints(maxWidth: 320),
              child: Text(ApiException.from(error).toString(), textAlign: TextAlign.center, style: context.text.bodyMedium?.copyWith(color: tk.muted)),
            ),
            if (onRetry != null) ...[
              const SizedBox(height: Space.md),
              PressScale(child: OutlinedButton.icon(onPressed: onRetry, icon: const Icon(Icons.refresh, size: 18), label: const Text('Try again'))),
            ],
          ]),
        ),
      ),
    );
  }
}

class EmptyState extends StatelessWidget {
  const EmptyState({super.key, required this.icon, required this.text, this.title, this.action});
  final IconData icon;
  final String text;
  final String? title;
  final Widget? action;

  @override
  Widget build(BuildContext context) {
    final cs = context.colors;
    return Center(
      child: Padding(
        padding: const EdgeInsets.symmetric(horizontal: Space.xxl, vertical: Space.xl),
        child: Reveal(
          child: Column(mainAxisSize: MainAxisSize.min, children: [
            _StateIcon(icon: icon, bg: cs.primaryContainer.withValues(alpha: .6), fg: cs.primary),
            const SizedBox(height: Space.md),
            if (title != null) ...[Text(title!, style: context.text.titleMedium, textAlign: TextAlign.center), const SizedBox(height: Space.xxs)],
            ConstrainedBox(
              constraints: const BoxConstraints(maxWidth: 300),
              child: Text(text, textAlign: TextAlign.center, style: context.text.bodyMedium?.copyWith(color: context.tokens.muted)),
            ),
            if (action != null) ...[const SizedBox(height: Space.md), action!],
          ]),
        ),
      ),
    );
  }
}

enum Tone { waiting, success, danger, neutral, brand }

extension ToneColors on Tone {
  (Color bg, Color fg) colors(BuildContext context) {
    final tk = context.tokens;
    final cs = context.colors;
    return switch (this) {
      Tone.waiting => (tk.waitingSoft, tk.onWaitingSoft),
      Tone.success => (tk.successSoft, tk.onSuccessSoft),
      Tone.danger => (tk.dangerSoft, tk.onDangerSoft),
      Tone.neutral => (tk.neutralSoft, cs.onSurfaceVariant),
      Tone.brand => (cs.primaryContainer, cs.onPrimaryContainer),
    };
  }

  Color accent(BuildContext context) => switch (this) {
        Tone.waiting => context.tokens.waiting,
        Tone.success => context.tokens.success,
        Tone.danger => context.tokens.danger,
        Tone.neutral => context.tokens.muted,
        Tone.brand => context.colors.primary,
      };
}

/// Coloured status pill; colour by meaning, always with text (never colour alone).
class StatusChip extends StatelessWidget {
  const StatusChip(this.status, {super.key});
  final String? status;

  static const _good = {'ACTIVE', 'APPROVED', 'CONFIRMED', 'COMPLETED', 'PAID', 'CAPTURED', 'PUBLISHED', 'VERIFIED'};
  static const _warn = {'PENDING', 'PENDING_VENDOR_APPROVAL', 'AWAITING_PAYMENT', 'UNDER_REVIEW', 'RESUBMITTED', 'REQUESTED', 'PARTIALLY_PAID', 'PENDING_REVIEW', 'PROCESSING'};
  static const _bad = {'REJECTED', 'CANCELLED', 'DISPUTED', 'FAILED', 'SUSPENDED', 'EXPIRED'};

  static Tone toneOf(String? s) => _good.contains(s)
      ? Tone.success
      : _warn.contains(s)
          ? Tone.waiting
          : _bad.contains(s)
              ? Tone.danger
              : Tone.neutral;

  @override
  Widget build(BuildContext context) {
    final tone = toneOf(status);
    final (bg, fg) = tone.colors(context);
    return AnimatedContainer(
      duration: Motion.of(context, Motion.medium),
      padding: const EdgeInsets.fromLTRB(7, 3, 9, 3),
      decoration: BoxDecoration(color: bg, borderRadius: BorderRadius.circular(Radii.pill)),
      child: Row(mainAxisSize: MainAxisSize.min, children: [
        Container(width: 6, height: 6, decoration: BoxDecoration(shape: BoxShape.circle, color: tone.accent(context))),
        const SizedBox(width: 5),
        Flexible(child: Text(humanize(status ?? ''), maxLines: 1, overflow: TextOverflow.ellipsis, style: context.text.labelMedium?.copyWith(color: fg, fontSize: 12))),
      ]),
    );
  }
}

/// Runs [action], shows a SnackBar with the API message on failure; returns success.
Future<bool> runAction(BuildContext context, Future<void> Function() action, {String? success}) async {
  final messenger = ScaffoldMessenger.of(context);
  final tk = context.tokens;
  try {
    await action();
    if (success != null) {
      messenger.showSnackBar(SnackBar(
        content: Row(children: [Icon(Icons.check_circle, color: tk.success, size: 20), const SizedBox(width: Space.sm), Expanded(child: Text(success))]),
      ));
    }
    return true;
  } catch (e) {
    messenger.showSnackBar(SnackBar(
      backgroundColor: tk.danger,
      content: Row(children: [
        const Icon(Icons.error_outline, color: Colors.white, size: 20),
        const SizedBox(width: Space.sm),
        Expanded(child: Text(ApiException.from(e).toString(), style: const TextStyle(color: Colors.white))),
      ]),
    ));
    return false;
  }
}

class KeyValue extends StatelessWidget {
  const KeyValue(this.label, this.value, {super.key, this.bold = false});
  final String label;
  final String value;
  final bool bold;

  @override
  Widget build(BuildContext context) => Padding(
        padding: const EdgeInsets.symmetric(vertical: 6),
        child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Expanded(flex: 2, child: Text(label, style: context.text.bodyMedium?.copyWith(color: context.tokens.muted))),
          const SizedBox(width: Space.sm),
          Expanded(
            flex: 3,
            child: Text(value,
                textAlign: TextAlign.end,
                style: (bold ? context.text.titleSmall : context.text.bodyMedium)?.copyWith(fontFeatures: tabular)),
          ),
        ]),
      );
}

/// Section title with an optional trailing action. Sentence case, no eyebrow labels.
class SectionHeader extends StatelessWidget {
  const SectionHeader(this.title, {super.key, this.trailing, this.count, this.padding = const EdgeInsets.fromLTRB(0, Space.lg, 0, Space.xs)});
  final String title;
  final Widget? trailing;
  final int? count;
  final EdgeInsets padding;

  @override
  Widget build(BuildContext context) => Padding(
        padding: padding,
        child: Row(children: [
          Flexible(child: Text(title, style: context.text.titleMedium)),
          if (count != null && count! > 0) ...[
            const SizedBox(width: Space.xs),
            Container(
              padding: const EdgeInsets.symmetric(horizontal: 7, vertical: 1),
              decoration: BoxDecoration(color: context.tokens.waitingSoft, borderRadius: BorderRadius.circular(Radii.pill)),
              child: Text('$count', style: context.text.labelMedium?.copyWith(color: context.tokens.onWaitingSoft, fontFeatures: tabular)),
            ),
          ],
          const Spacer(),
          ?trailing,
        ]),
      );
}

/// Card surface with press feedback. [onTap] null = static.
class TapCard extends StatelessWidget {
  const TapCard({super.key, required this.child, this.onTap, this.padding = const EdgeInsets.all(Space.md), this.color, this.borderColor});
  final Widget child;
  final VoidCallback? onTap;
  final EdgeInsets padding;
  final Color? color, borderColor;

  @override
  Widget build(BuildContext context) {
    final card = Card(
      color: color,
      shape: borderColor == null ? null : RoundedRectangleBorder(borderRadius: Radii.rCard, side: BorderSide(color: borderColor!)),
      child: InkWell(onTap: onTap, child: Padding(padding: padding, child: child)),
    );
    return onTap == null ? card : PressScale(scale: .985, child: card);
  }
}

/// Inline notice with a tone (waiting / success / danger / neutral / brand).
class InfoBanner extends StatelessWidget {
  const InfoBanner({super.key, required this.icon, required this.text, this.title, this.tone = Tone.waiting, this.onTap, this.leading});
  final IconData icon;
  final String text;
  final String? title;
  final Tone tone;
  final VoidCallback? onTap;
  final Widget? leading;

  @override
  Widget build(BuildContext context) {
    final (bg, fg) = tone.colors(context);
    final body = Padding(
      padding: const EdgeInsets.all(Space.md),
      child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
        leading ?? Padding(padding: const EdgeInsets.only(top: 1), child: Icon(icon, color: tone.accent(context), size: 22)),
        const SizedBox(width: Space.sm),
        Expanded(
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            if (title != null) ...[Text(title!, style: context.text.titleSmall?.copyWith(color: fg)), const SizedBox(height: 2)],
            Text(text, style: context.text.bodyMedium?.copyWith(color: fg)),
          ]),
        ),
        if (onTap != null) Padding(padding: const EdgeInsets.only(left: Space.xs), child: Icon(Icons.chevron_right, color: fg)),
      ]),
    );
    final box = Material(
      color: bg,
      borderRadius: Radii.rCard,
      clipBehavior: Clip.antiAlias,
      child: onTap == null ? body : InkWell(onTap: onTap, child: body),
    );
    return onTap == null ? box : PressScale(scale: .985, child: box);
  }
}

/// Grouped list container: rows separated by hairlines inside one rounded surface.
class GroupedList extends StatelessWidget {
  const GroupedList({super.key, required this.children, this.title});
  final List<Widget> children;
  final String? title;

  @override
  Widget build(BuildContext context) {
    final tk = context.tokens;
    final items = <Widget>[];
    for (var i = 0; i < children.length; i++) {
      if (i > 0) items.add(Divider(height: 1, indent: 56, color: tk.hairline));
      items.add(children[i]);
    }
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      if (title != null) Padding(padding: const EdgeInsets.fromLTRB(Space.xxs, Space.lg, 0, Space.xs), child: Text(title!, style: context.text.labelMedium?.copyWith(color: tk.muted))),
      Card(child: Column(children: items)),
    ]);
  }
}

/// Leading icon in a soft rounded square — consistent row icon treatment.
class IconTile extends StatelessWidget {
  const IconTile(this.icon, {super.key, this.tone = Tone.brand, this.size = 36});
  final IconData icon;
  final Tone tone;
  final double size;

  @override
  Widget build(BuildContext context) {
    final (bg, _) = tone.colors(context);
    return Container(
      width: size,
      height: size,
      decoration: BoxDecoration(color: bg, borderRadius: BorderRadius.circular(size * .32)),
      child: Icon(icon, size: size * .54, color: tone.accent(context)),
    );
  }
}

/// Primary call-to-action: full-width filled button with press feedback and a label that
/// cross-fades between idle and busy text.
class PrimaryButton extends StatelessWidget {
  const PrimaryButton({super.key, required this.label, required this.onPressed, this.busy = false, this.icon, this.style});
  final String label;
  final VoidCallback? onPressed;
  final bool busy;
  final IconData? icon;
  final ButtonStyle? style;

  @override
  Widget build(BuildContext context) => PressScale(
        enabled: onPressed != null,
        child: FilledButton(
          style: style,
          onPressed: onPressed,
          child: Row(mainAxisSize: MainAxisSize.min, children: [
            AnimatedSize(
              duration: Motion.of(context, Motion.short),
              child: busy
                  ? Padding(
                      padding: const EdgeInsets.only(right: 10),
                      child: SizedBox.square(dimension: 16, child: CircularProgressIndicator(strokeWidth: 2, color: context.colors.onSurface.withValues(alpha: .5))),
                    )
                  : (icon != null ? Padding(padding: const EdgeInsets.only(right: 8), child: Icon(icon, size: 20)) : const SizedBox.shrink()),
            ),
            Flexible(child: Text(label, overflow: TextOverflow.ellipsis)),
          ]),
        ),
      );
}
