import 'package:cached_network_image/cached_network_image.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../api/api_exception.dart';
import '../format.dart';
import '../ui/brand.dart';
import '../ui/motion.dart';
import '../ui/skeleton.dart';
import '../ui/tokens.dart';

export '../ui/brand.dart';
export '../ui/motion.dart';
export '../ui/skeleton.dart';
export '../ui/tokens.dart';

/// Loading (skeleton) / error (with retry) / data for an AsyncValue. Each state fades in when it
/// appears; the old state is dropped at once rather than overlapped, which keeps layout safe inside
/// scroll views.
class AsyncView<T> extends StatelessWidget {
  const AsyncView({super.key, required this.value, required this.builder, this.onRetry, this.loading, this.skeleton = SkeletonKind.cards, this.skeletonCount = 3});
  final AsyncValue<T> value;
  final Widget Function(T data) builder;
  final VoidCallback? onRetry;

  /// Custom loading placeholder; defaults to a [SkeletonView] of [skeleton].
  final Widget? loading;
  final SkeletonKind skeleton;
  final int skeletonCount;

  @override
  Widget build(BuildContext context) => value.when(
        data: (d) => FadeIn(key: const ValueKey('data'), child: builder(d)),
        loading: () => FadeIn(key: const ValueKey('loading'), child: loading ?? SkeletonView(kind: skeleton, count: skeletonCount)),
        error: (e, _) => FadeIn(key: const ValueKey('error'), child: ErrorPanel(error: e, onRetry: onRetry)),
      );
}

/// Simple one-shot fade for a state that just appeared.
class FadeIn extends StatelessWidget {
  const FadeIn({super.key, required this.child, this.duration = Motion.medium});
  final Widget child;
  final Duration duration;

  @override
  Widget build(BuildContext context) => TweenAnimationBuilder<double>(
        tween: Tween(begin: 0, end: 1),
        duration: Motion.of(context, duration),
        curve: Curves.easeOut,
        builder: (_, v, c) => Opacity(opacity: v, child: c),
        child: child,
      );
}

/// Icon in a soft tinted arch-topped tile that settles in with a small spring — empty and error states.
class _StateIcon extends StatelessWidget {
  const _StateIcon({required this.icon, required this.bg, required this.fg});
  final IconData icon;
  final Color bg, fg;
  static const size = 84.0;

  @override
  Widget build(BuildContext context) => TweenAnimationBuilder<double>(
        tween: Tween(begin: 0, end: 1),
        duration: Motion.of(context, const Duration(milliseconds: 620)),
        curve: Curves.elasticOut,
        builder: (_, v, child) => Transform.scale(scale: .6 + .4 * v, child: Transform.rotate(angle: (1 - v) * -.2, child: child)),
        child: ClipPath(
          clipper: ArchClipperProxy.instance,
          child: Container(
            width: size,
            height: size * 1.1,
            color: bg,
            alignment: const Alignment(0, .25),
            child: Icon(icon, size: size * .42, color: fg),
          ),
        ),
      );
}

class ErrorPanel extends StatelessWidget {
  const ErrorPanel({super.key, required this.error, this.onRetry, this.compact = false});
  final Object error;
  final VoidCallback? onRetry;
  final bool compact;

  @override
  Widget build(BuildContext context) {
    final tk = context.tokens;
    final e = ApiException.from(error);
    final offline = e.code == 'OFFLINE';
    final title = offline ? 'You are offline' : "Couldn't load";
    final message = offline ? 'Check your connection and try again.' : e.toString();
    final retry = onRetry == null
        ? null
        : PressScale(child: OutlinedButton.icon(onPressed: onRetry, icon: const Icon(Icons.refresh_rounded, size: 18), label: const Text('Retry')));

    if (compact) {
      return Padding(
        padding: const EdgeInsets.all(Space.sm),
        child: Reveal(
          child: Row(children: [
            Icon(offline ? Icons.wifi_off_rounded : Icons.error_outline_rounded, color: offline ? tk.muted : tk.danger),
            const SizedBox(width: Space.sm),
            Expanded(
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Text(title, style: context.text.titleSmall),
                Text(message, maxLines: 3, overflow: TextOverflow.ellipsis, style: context.text.bodySmall),
              ]),
            ),
            if (retry != null) ...[const SizedBox(width: Space.xs), retry],
          ]),
        ),
      );
    }
    return Center(
      child: Padding(
        padding: const EdgeInsets.all(Space.xl),
        child: Reveal(
          child: Column(mainAxisSize: MainAxisSize.min, children: [
            _StateIcon(icon: offline ? Icons.wifi_off_rounded : Icons.cloud_off_rounded, bg: offline ? tk.neutralSoft : tk.dangerSoft, fg: offline ? tk.muted : tk.danger),
            const SizedBox(height: Space.md),
            Text(title, style: context.text.titleMedium, textAlign: TextAlign.center),
            const SizedBox(height: Space.xxs),
            ConstrainedBox(
              constraints: const BoxConstraints(maxWidth: 320),
              child: Text(message, textAlign: TextAlign.center, style: context.text.bodyMedium?.copyWith(color: tk.muted)),
            ),
            if (retry != null) ...[const SizedBox(height: Space.md), retry],
          ]),
        ),
      ),
    );
  }
}

class EmptyState extends StatelessWidget {
  const EmptyState({super.key, required this.icon, required this.title, this.message, this.action, this.tone = Tone.brand});
  final IconData icon;
  final String title;
  final String? message;
  final Widget? action;
  final Tone tone;

  @override
  Widget build(BuildContext context) {
    final (bg, _) = tone.colors(context);
    return Center(
      child: Padding(
        padding: const EdgeInsets.symmetric(horizontal: Space.xxl, vertical: Space.xl),
        child: Reveal(
          child: Column(mainAxisSize: MainAxisSize.min, children: [
            _StateIcon(icon: icon, bg: bg, fg: tone.accent(context)),
            const SizedBox(height: Space.lg),
            Text(title, style: context.text.titleMedium, textAlign: TextAlign.center),
            if (message != null) ...[
              const SizedBox(height: Space.xxs),
              ConstrainedBox(
                constraints: const BoxConstraints(maxWidth: 300),
                child: Text(message!, textAlign: TextAlign.center, style: context.text.bodyMedium?.copyWith(color: context.tokens.muted)),
              ),
            ],
            if (action != null) ...[const SizedBox(height: Space.lg), PressScale(child: action!)],
          ]),
        ),
      ),
    );
  }
}

/// Shared arch clipper for small state tiles (kept const so it isn't rebuilt per frame).
abstract final class ArchClipperProxy {
  static const instance = ArchClipper(rise: .5, bottomRadius: 22);
}

/// A single shimmering placeholder block.
class Skeleton extends StatelessWidget {
  const Skeleton({super.key, this.width, required this.height, this.radius = Radii.control});
  final double? width;
  final double height;
  final double radius;

  @override
  Widget build(BuildContext context) => Shimmer(child: Bone(width: width ?? double.infinity, height: height, radius: radius));
}

/// Column of shimmering card-shaped placeholders.
class SkeletonList extends StatelessWidget {
  const SkeletonList({super.key, this.count = 4, this.height = 96});
  final int count;
  final double height;

  @override
  Widget build(BuildContext context) => Shimmer(
        child: Column(mainAxisSize: MainAxisSize.min, children: [
          for (var i = 0; i < count; i++)
            Padding(padding: const EdgeInsets.only(bottom: Space.sm), child: Bone(width: double.infinity, height: height, radius: Radii.card)),
        ]),
      );
}

/// Network image with cache, a shimmer while loading and a quiet fallback.
class NetImage extends StatelessWidget {
  const NetImage(this.url, {super.key, this.fit = BoxFit.cover, this.radius = 0, this.aspectRatio});
  final String? url;
  final BoxFit fit;
  final double radius;
  final double? aspectRatio;

  @override
  Widget build(BuildContext context) {
    final tk = context.tokens;
    final placeholder = Container(color: tk.neutralSoft, child: Center(child: Icon(Icons.image_outlined, color: tk.muted.withValues(alpha: .6))));
    Widget img = url == null || url!.isEmpty
        ? placeholder
        : CachedNetworkImage(
            imageUrl: url!,
            fit: fit,
            fadeInDuration: Motion.of(context, Motion.medium),
            fadeInCurve: Curves.easeOut,
            placeholder: (_, _) => Shimmer(child: Container(color: tk.skeleton)),
            errorWidget: (_, _, _) => placeholder,
          );
    if (aspectRatio != null) img = AspectRatio(aspectRatio: aspectRatio!, child: img);
    return radius == 0 ? img : ClipRRect(borderRadius: BorderRadius.circular(radius), child: img);
  }
}

enum Tone { waiting, success, danger, neutral, brand, info, celebrate }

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
      Tone.info => (tk.infoSoft, tk.onInfoSoft),
      Tone.celebrate => (tk.celebrateSoft, tk.onCelebrateSoft),
    };
  }

  Color accent(BuildContext context) => switch (this) {
        Tone.waiting => context.tokens.waiting,
        Tone.success => context.tokens.success,
        Tone.danger => context.tokens.danger,
        Tone.neutral => context.tokens.muted,
        Tone.brand => context.colors.primary,
        Tone.info => context.tokens.info,
        Tone.celebrate => context.tokens.celebrate,
      };
}

/// Booking/payment status pill: colour by meaning, always with text (never colour alone).
class StatusChip extends StatelessWidget {
  const StatusChip(this.status, {super.key, this.label});
  final String? status;
  final String? label;

  static const _good = {'CONFIRMED', 'COMPLETED', 'PAID', 'CAPTURED', 'PROCESSED', 'ACTIVE', 'ACCEPTED', 'RESOLVED'};
  static const _warn = {'PENDING_VENDOR_APPROVAL', 'AWAITING_PAYMENT', 'PARTIALLY_PAID', 'PENDING', 'PROCESSING', 'CREATED', 'SENT', 'OPEN', 'IN_PROGRESS', 'PENDING_USER'};
  static const _bad = {'REJECTED', 'CANCELLED', 'EXPIRED', 'DISPUTED', 'FAILED', 'DECLINED_BY_CUSTOMER', 'WITHDRAWN'};

  static String friendly(String? s) => switch (s) {
        'PENDING_VENDOR_APPROVAL' => 'Awaiting vendor',
        'AWAITING_PAYMENT' => 'Pay to confirm',
        'IN_PROGRESS' => 'In progress',
        'PARTIALLY_PAID' => 'Advance paid',
        _ => humanize(s),
      };

  static Tone toneOf(String? s) => _good.contains(s)
      ? Tone.success
      : _warn.contains(s)
          ? Tone.waiting
          : _bad.contains(s)
              ? Tone.danger
              : Tone.neutral;

  @override
  Widget build(BuildContext context) {
    final tone = toneOf(status ?? '');
    final (bg, fg) = tone.colors(context);
    return AnimatedContainer(
      duration: Motion.of(context, Motion.medium),
      padding: const EdgeInsets.fromLTRB(7, 3, 9, 3),
      decoration: BoxDecoration(color: bg, borderRadius: BorderRadius.circular(Radii.pill)),
      child: Row(mainAxisSize: MainAxisSize.min, children: [
        Container(width: 6, height: 6, decoration: BoxDecoration(shape: BoxShape.circle, color: tone.accent(context))),
        const SizedBox(width: 5),
        Flexible(child: Text(label ?? friendly(status), maxLines: 1, overflow: TextOverflow.ellipsis, style: context.text.labelMedium?.copyWith(color: fg, fontSize: 12))),
      ]),
    );
  }
}

class Stars extends StatelessWidget {
  const Stars({super.key, required this.rating, this.size = 16, this.count, this.color});
  final double rating;
  final double size;
  final int? count;

  /// Text colour override (e.g. on photos).
  final Color? color;

  @override
  Widget build(BuildContext context) => Semantics(
        container: true,
        label: '${rating.toStringAsFixed(1)} out of 5 stars${count != null ? ', $count reviews' : ''}',
        child: ExcludeSemantics(
          child: Row(mainAxisSize: MainAxisSize.min, children: [
            Icon(Icons.star_rounded, size: size + 2, color: context.tokens.star),
            const SizedBox(width: 2),
            Text(rating == 0 ? 'New' : rating.toStringAsFixed(1),
                style: TextStyle(fontWeight: FontWeight.w700, fontSize: size - 2, fontFeatures: tabular, color: color ?? context.colors.onSurface)),
            if (count != null && count! > 0) Text(' ($count)', style: TextStyle(color: color?.withValues(alpha: .8) ?? context.tokens.muted, fontSize: size - 3, fontFeatures: tabular)),
          ]),
        ),
      );
}

/// Section title with an optional trailing text action. Sentence case, no eyebrow labels.
class SectionHeader extends StatelessWidget {
  const SectionHeader(this.title, {super.key, this.action, this.onAction, this.subtitle, this.padding = const EdgeInsets.fromLTRB(Space.gutter, Space.xl, Space.xs, Space.xs)});
  final String title;
  final String? action;
  final VoidCallback? onAction;
  final String? subtitle;
  final EdgeInsets padding;

  @override
  Widget build(BuildContext context) => Padding(
        padding: padding,
        child: Row(crossAxisAlignment: CrossAxisAlignment.end, children: [
          Expanded(
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text(title, style: context.text.titleLarge, maxLines: 2, overflow: TextOverflow.ellipsis),
              if (subtitle != null) Text(subtitle!, style: context.text.bodySmall, maxLines: 1, overflow: TextOverflow.ellipsis),
            ]),
          ),
          if (action != null) TextButton(onPressed: onAction, child: Text(action!)),
        ]),
      );
}

class KeyValue extends StatelessWidget {
  const KeyValue(this.label, this.value, {super.key, this.bold = false, this.color});
  final String label;
  final String value;
  final bool bold;
  final Color? color;

  @override
  Widget build(BuildContext context) => Padding(
        padding: const EdgeInsets.symmetric(vertical: 5),
        child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Expanded(
            flex: 3,
            child: Text(label, style: bold ? context.text.titleSmall : context.text.bodyMedium?.copyWith(color: context.tokens.muted)),
          ),
          const SizedBox(width: Space.sm),
          Expanded(
            flex: 2,
            child: Text(value,
                textAlign: TextAlign.end,
                style: (bold ? context.text.titleMedium : context.text.bodyMedium?.copyWith(fontWeight: FontWeight.w500))?.copyWith(fontFeatures: tabular, color: color)),
          ),
        ]),
      );
}

/// Sticky bottom CTA bar: floats on a hairline-topped surface that sits above content.
class StickyCta extends StatelessWidget {
  const StickyCta({super.key, required this.child, this.leading});
  final Widget child;
  final Widget? leading;

  @override
  Widget build(BuildContext context) {
    final tk = context.tokens;
    return DecoratedBox(
      decoration: BoxDecoration(
        color: tk.card,
        border: Border(top: BorderSide(color: tk.hairline)),
        boxShadow: [BoxShadow(color: tk.shadow, blurRadius: 24, offset: const Offset(0, -6), spreadRadius: -8)],
      ),
      child: SafeArea(
        top: false,
        child: Padding(
          padding: const EdgeInsets.fromLTRB(Space.gutter, Space.sm, Space.gutter, Space.sm),
          child: Row(children: [
            if (leading != null) ...[Expanded(child: leading!), const SizedBox(width: Space.sm)],
            Expanded(child: PressScale(child: child)),
          ]),
        ),
      ),
    );
  }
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

/// Inline notice with a tone.
class InfoBanner extends StatelessWidget {
  const InfoBanner({super.key, required this.icon, required this.text, this.title, this.tone = Tone.waiting, this.onTap, this.trailing});
  final IconData icon;
  final String text;
  final String? title;
  final Tone tone;
  final VoidCallback? onTap;
  final Widget? trailing;

  @override
  Widget build(BuildContext context) {
    final (bg, fg) = tone.colors(context);
    final body = Padding(
      padding: const EdgeInsets.all(Space.md),
      child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Padding(padding: const EdgeInsets.only(top: 1), child: Icon(icon, color: tone.accent(context), size: 22)),
        const SizedBox(width: Space.sm),
        Expanded(
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            if (title != null) ...[Text(title!, style: context.text.titleSmall?.copyWith(color: fg)), const SizedBox(height: 2)],
            Text(text, style: context.text.bodyMedium?.copyWith(color: fg)),
          ]),
        ),
        if (trailing != null) Padding(padding: const EdgeInsets.only(left: Space.xs), child: trailing),
        if (onTap != null && trailing == null) Padding(padding: const EdgeInsets.only(left: Space.xs), child: Icon(Icons.chevron_right_rounded, color: fg)),
      ]),
    );
    final box = Material(color: bg, borderRadius: Radii.rCard, clipBehavior: Clip.antiAlias, child: onTap == null ? body : InkWell(onTap: onTap, child: body));
    return onTap == null ? box : PressScale(scale: .985, child: box);
  }
}

/// Grouped list container: rows separated by hairlines inside one rounded surface.
class GroupedList extends StatelessWidget {
  const GroupedList({super.key, required this.children, this.title, this.indent = 64});
  final List<Widget> children;
  final String? title;
  final double indent;

  @override
  Widget build(BuildContext context) {
    final tk = context.tokens;
    final items = <Widget>[];
    for (var i = 0; i < children.length; i++) {
      if (i > 0) items.add(Divider(height: 1, indent: indent, color: tk.hairline));
      items.add(children[i]);
    }
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      if (title != null) Padding(padding: const EdgeInsets.fromLTRB(Space.xxs, Space.lg, 0, Space.xs), child: Text(title!, style: context.text.labelLarge?.copyWith(color: tk.muted))),
      Card(child: Column(children: items)),
    ]);
  }
}

/// Leading icon in a soft rounded square — consistent row icon treatment.
class IconTile extends StatelessWidget {
  const IconTile(this.icon, {super.key, this.tone = Tone.brand, this.size = 38});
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

/// Full-width filled button with press feedback; a small spinner slides in while [busy].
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
            Flexible(child: FadeSwitch(alignment: Alignment.center, child: Text(label, key: ValueKey(label), overflow: TextOverflow.ellipsis, maxLines: 1))),
          ]),
        ),
      );
}

/// Inline form error that slides open when [message] appears.
class InlineError extends StatelessWidget {
  const InlineError(this.message, {super.key});
  final String? message;

  @override
  Widget build(BuildContext context) => Collapse(
        show: message != null,
        child: Padding(
          padding: const EdgeInsets.only(top: Space.sm),
          child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Icon(Icons.error_outline_rounded, size: 18, color: context.tokens.danger),
            const SizedBox(width: Space.xs),
            Expanded(child: Text(message ?? '', style: context.text.bodyMedium?.copyWith(color: context.tokens.danger))),
          ]),
        ),
      );
}

/// Runs [action], shows the API message on failure; returns success.
Future<bool> runAction(BuildContext context, Future<void> Function() action, {String? success}) async {
  final messenger = ScaffoldMessenger.of(context);
  final tk = context.tokens;
  try {
    await action();
    if (success != null) {
      messenger.showSnackBar(SnackBar(
        content: Row(children: [Icon(Icons.check_circle_rounded, color: tk.success, size: 20), const SizedBox(width: Space.sm), Expanded(child: Text(success))]),
      ));
    }
    return true;
  } catch (e) {
    messenger.showSnackBar(SnackBar(
      backgroundColor: tk.danger,
      content: Row(children: [
        const Icon(Icons.error_outline_rounded, color: Colors.white, size: 20),
        const SizedBox(width: Space.sm),
        Expanded(child: Text(ApiException.from(e).toString(), style: const TextStyle(color: Colors.white))),
      ]),
    ));
    return false;
  }
}
