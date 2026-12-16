import 'package:flutter/material.dart';

import 'tokens.dart';

/// Sweeping highlight over skeleton shapes. One controller per shimmer area, not per box.
class Shimmer extends StatefulWidget {
  const Shimmer({super.key, required this.child});
  final Widget child;

  @override
  State<Shimmer> createState() => _ShimmerState();
}

class _ShimmerState extends State<Shimmer> with SingleTickerProviderStateMixin {
  late final _c = AnimationController(vsync: this, duration: const Duration(milliseconds: 1400));

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    if (Motion.reduced(context)) {
      _c.stop();
    } else if (!_c.isAnimating) {
      _c.repeat();
    }
  }

  @override
  void dispose() {
    _c.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final tk = context.tokens;
    return Semantics(
      label: 'Loading',
      child: ExcludeSemantics(
        child: AnimatedBuilder(
          animation: _c,
          child: widget.child,
          builder: (_, child) => ShaderMask(
            blendMode: BlendMode.srcATop,
            shaderCallback: (rect) {
              final dx = (_c.value * 2.6 - 1.3) * rect.width;
              return LinearGradient(
                colors: [tk.skeleton, tk.skeletonHighlight, tk.skeleton],
                stops: const [.35, .5, .65],
                transform: _Slide(dx),
              ).createShader(rect);
            },
            child: child,
          ),
        ),
      ),
    );
  }
}

class _Slide extends GradientTransform {
  const _Slide(this.dx);
  final double dx;
  @override
  Matrix4 transform(Rect bounds, {TextDirection? textDirection}) => Matrix4.translationValues(dx, 0, 0);
}

/// A placeholder shape. Put several inside one [Shimmer].
class Bone extends StatelessWidget {
  const Bone({super.key, this.width, this.height = 12, this.radius = 6, this.circle = false});
  final double? width;
  final double height;
  final double radius;
  final bool circle;

  @override
  Widget build(BuildContext context) => Container(
        width: circle ? height : width,
        height: height,
        decoration: BoxDecoration(
          color: context.tokens.skeleton,
          shape: circle ? BoxShape.circle : BoxShape.rectangle,
          borderRadius: circle ? null : BorderRadius.circular(radius),
        ),
      );
}

/// Skeleton shapes that mirror the real content they stand in for.
enum SkeletonKind { list, cards, detail, compact }

class SkeletonView extends StatelessWidget {
  const SkeletonView({super.key, this.kind = SkeletonKind.cards, this.count = 4});
  final SkeletonKind kind;
  final int count;

  Widget _card(BuildContext context) => Container(
        padding: const EdgeInsets.all(Space.md),
        decoration: BoxDecoration(borderRadius: Radii.rCard, border: Border.all(color: context.tokens.hairline)),
        child: const Row(children: [
          Bone(width: 52, height: 56, radius: Radii.control),
          SizedBox(width: Space.md),
          Expanded(
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Bone(width: 160, height: 14),
              SizedBox(height: 10),
              Bone(width: 220, height: 10),
              SizedBox(height: 8),
              Bone(width: 120, height: 10),
            ]),
          ),
        ]),
      );

  Widget _row() => const Padding(
        padding: EdgeInsets.symmetric(horizontal: Space.gutter, vertical: Space.sm),
        child: Row(children: [
          Bone(height: 44, circle: true),
          SizedBox(width: Space.md),
          Expanded(
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Bone(width: 140, height: 13),
              SizedBox(height: 8),
              Bone(width: 220, height: 10),
            ]),
          ),
        ]),
      );

  Widget _detail(BuildContext context) => Padding(
        padding: const EdgeInsets.all(Space.gutter),
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          const Row(children: [Bone(width: 90, height: 24, radius: 12), SizedBox(width: 8), Bone(width: 70, height: 24, radius: 12)]),
          const SizedBox(height: Space.xl),
          const Bone(width: 240, height: 22),
          const SizedBox(height: Space.md),
          Container(height: 120, decoration: BoxDecoration(color: context.tokens.skeleton, borderRadius: Radii.rCard)),
          const SizedBox(height: Space.md),
          Container(height: 72, decoration: BoxDecoration(color: context.tokens.skeleton, borderRadius: Radii.rCard)),
          const SizedBox(height: Space.md),
          Container(height: 160, decoration: BoxDecoration(color: context.tokens.skeleton, borderRadius: Radii.rCard)),
        ]),
      );

  @override
  Widget build(BuildContext context) => Shimmer(
        child: switch (kind) {
          SkeletonKind.detail => _detail(context),
          SkeletonKind.compact => const Padding(
              padding: EdgeInsets.symmetric(vertical: Space.sm),
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [Bone(width: 200, height: 14), SizedBox(height: 10), Bone(width: 140, height: 10)]),
            ),
          SkeletonKind.list => Column(mainAxisSize: MainAxisSize.min, children: [for (var i = 0; i < count; i++) _row()]),
          SkeletonKind.cards => Padding(
              padding: const EdgeInsets.symmetric(horizontal: Space.md, vertical: Space.sm),
              child: Column(mainAxisSize: MainAxisSize.min, children: [
                for (var i = 0; i < count; i++) Padding(padding: const EdgeInsets.only(bottom: Space.sm), child: _card(context)),
              ]),
            ),
        },
      );
}
