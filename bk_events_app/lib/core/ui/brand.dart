import 'dart:math' as math;

import 'package:flutter/material.dart';

import 'tokens.dart';

/// Thin concentric arches, like a torana over a venue entrance — the family signature shared with the
/// partner app. Used only on peacock hero panels (welcome, sign-in, home greeting, booking success).
class ArchMotif extends StatelessWidget {
  const ArchMotif({super.key, this.color, this.rings = 5, this.progress = 1, this.anchor = const Alignment(.72, 1.04)});
  final Color? color;
  final int rings;

  /// 0–1: how much of each arch is drawn (lets the motif "draw itself" on entrance).
  final double progress;

  /// Where the arches stand, in the panel's alignment space.
  final Alignment anchor;

  @override
  Widget build(BuildContext context) => IgnorePointer(
        child: CustomPaint(painter: _ArchPainter(color ?? context.tokens.waiting, rings, progress, anchor), size: Size.infinite),
      );
}

class _ArchPainter extends CustomPainter {
  _ArchPainter(this.color, this.rings, this.progress, this.anchor);
  final Color color;
  final int rings;
  final double progress;
  final Alignment anchor;

  @override
  void paint(Canvas canvas, Size size) {
    final base = math.min(size.width, size.height * 1.6);
    final center = anchor.withinRect(Offset.zero & size);
    for (var i = 0; i < rings; i++) {
      final r = base * (.22 + i * .11);
      final p = Paint()
        ..style = PaintingStyle.stroke
        ..strokeWidth = i == 0 ? 2.2 : 1.2
        ..strokeCap = StrokeCap.round
        ..color = color.withValues(alpha: (i == 0 ? .9 : .55 - i * .07).clamp(.12, 1));
      final sweep = math.pi * progress.clamp(0, 1);
      canvas.drawArc(Rect.fromCircle(center: center, radius: r), math.pi, sweep, false, p);
    }
    if (progress >= .98) {
      final r0 = base * .22;
      canvas.drawCircle(center - Offset(0, r0 + 9), 3, Paint()..color = color);
    }
  }

  @override
  bool shouldRepaint(_ArchPainter old) => old.color != color || old.progress != progress || old.rings != rings || old.anchor != anchor;
}

/// Peacock gradient panel with the arch motif drawing itself in once.
class HeroPanel extends StatelessWidget {
  const HeroPanel({super.key, required this.child, this.padding = const EdgeInsets.all(Space.xl), this.radius, this.animateMotif = true, this.motifColor, this.anchor = const Alignment(.72, 1.04)});
  final Widget child;
  final EdgeInsets padding;
  final BorderRadius? radius;
  final bool animateMotif;
  final Color? motifColor;
  final Alignment anchor;

  @override
  Widget build(BuildContext context) {
    final tk = context.tokens;
    return Container(
      decoration: BoxDecoration(
        borderRadius: radius ?? Radii.rHero,
        gradient: LinearGradient(begin: Alignment.topLeft, end: Alignment.bottomRight, colors: [tk.heroStart, tk.heroEnd]),
        boxShadow: raised(context, level: 1.2),
      ),
      clipBehavior: Clip.antiAlias,
      child: Stack(children: [
        Positioned.fill(
          child: animateMotif && !Motion.reduced(context)
              ? TweenAnimationBuilder<double>(
                  tween: Tween(begin: 0, end: 1),
                  duration: const Duration(milliseconds: 1100),
                  curve: Motion.emphasized,
                  builder: (_, v, _) => ArchMotif(progress: v, color: motifColor, anchor: anchor),
                )
              : ArchMotif(color: motifColor, anchor: anchor),
        ),
        Padding(padding: padding, child: DefaultTextStyle.merge(style: TextStyle(color: tk.onHero), child: IconTheme.merge(data: IconThemeData(color: tk.onHero), child: child))),
      ]),
    );
  }
}

/// The customer signature: a "jharokha" window — a photo with an arched top, like looking at the venue
/// through a carved doorway. Used for category tiles, the listing gallery and celebration moments.
class ArchClipper extends CustomClipper<Path> {
  const ArchClipper({this.bottomRadius = Radii.card, this.rise = .5});

  /// Corner radius of the flat bottom edge.
  final double bottomRadius;

  /// Arch height as a fraction of width (capped to half the height). .5 = a full semicircle.
  final double rise;

  @override
  Path getClip(Size size) {
    final w = size.width, h = size.height;
    final archH = math.min(w * rise, h * .5);
    final br = math.min(bottomRadius, math.min(w, h) / 2);
    return Path()
      ..moveTo(0, archH)
      ..arcToPoint(Offset(w, archH), radius: Radius.elliptical(w / 2, archH))
      ..lineTo(w, h - br)
      ..arcToPoint(Offset(w - br, h), radius: Radius.circular(br))
      ..lineTo(br, h)
      ..arcToPoint(Offset(0, h - br), radius: Radius.circular(br))
      ..close();
  }

  @override
  bool shouldReclip(ArchClipper old) => old.bottomRadius != bottomRadius || old.rise != rise;
}

/// [child] clipped to an arched window, with a hairline frame that follows the arch.
class ArchWindow extends StatelessWidget {
  const ArchWindow({super.key, required this.child, this.rise = .5, this.bottomRadius = Radii.card, this.frameColor});
  final Widget child;
  final double rise;
  final double bottomRadius;
  final Color? frameColor;

  @override
  Widget build(BuildContext context) {
    final clipper = ArchClipper(rise: rise, bottomRadius: bottomRadius);
    return CustomPaint(
      foregroundPainter: _ArchFramePainter(clipper, frameColor ?? context.tokens.hairline),
      child: ClipPath(clipper: clipper, child: child),
    );
  }
}

class _ArchFramePainter extends CustomPainter {
  _ArchFramePainter(this.clipper, this.color);
  final ArchClipper clipper;
  final Color color;

  @override
  void paint(Canvas canvas, Size size) => canvas.drawPath(
        clipper.getClip(size),
        Paint()
          ..style = PaintingStyle.stroke
          ..strokeWidth = 1
          ..color = color,
      );

  @override
  bool shouldRepaint(_ArchFramePainter old) => old.color != color;
}

/// "BK" monogram mark in a rounded square.
class BrandMark extends StatelessWidget {
  const BrandMark({super.key, this.size = 48, this.onHero = true});
  final double size;
  final bool onHero;

  @override
  Widget build(BuildContext context) {
    final tk = context.tokens;
    final cs = context.colors;
    return Container(
      width: size,
      height: size,
      alignment: Alignment.center,
      decoration: BoxDecoration(
        color: onHero ? Colors.white.withValues(alpha: .14) : cs.primary,
        borderRadius: BorderRadius.circular(size * .3),
        border: onHero ? Border.all(color: Colors.white.withValues(alpha: .28)) : null,
      ),
      child: Text('BK',
          style: TextStyle(
            color: onHero ? tk.onHero : cs.onPrimary,
            fontSize: size * .36,
            fontWeight: FontWeight.w800,
            letterSpacing: -0.5,
            height: 1,
          )),
    );
  }
}

/// Avatar with initials on a colour picked from the name, so the same person always looks the same.
class InitialsAvatar extends StatelessWidget {
  const InitialsAvatar({super.key, required this.name, this.size = 44, this.icon});
  final String name;
  final double size;
  final IconData? icon;

  static const _hues = [Color(0xFF0B6E69), Color(0xFF3F5F8A), Color(0xFF8A4F7D), Color(0xFFB7652A), Color(0xFF2F7D52), Color(0xFFB8436B)];

  @override
  Widget build(BuildContext context) {
    final trimmed = name.trim();
    final parts = trimmed.split(RegExp(r'\s+')).where((p) => p.isNotEmpty).toList();
    final initials = parts.isEmpty ? '?' : (parts.length == 1 ? parts.first[0] : '${parts.first[0]}${parts.last[0]}').toUpperCase();
    final hue = _hues[trimmed.codeUnits.fold<int>(0, (a, b) => a + b) % _hues.length];
    final dark = Theme.of(context).brightness == Brightness.dark;
    return Container(
      width: size,
      height: size,
      alignment: Alignment.center,
      decoration: BoxDecoration(shape: BoxShape.circle, color: hue.withValues(alpha: dark ? .3 : .14)),
      child: icon != null
          ? Icon(icon, size: size * .5, color: dark ? Color.lerp(hue, Colors.white, .5) : hue)
          : Text(initials,
              style: TextStyle(fontSize: size * .36, fontWeight: FontWeight.w700, color: dark ? Color.lerp(hue, Colors.white, .55) : hue, height: 1)),
    );
  }
}

/// One-shot burst of petals (marigold + lotus) falling from the top — the single celebration moment,
/// shown when a booking is confirmed. Skipped entirely with reduced motion. No timers.
class PetalBurst extends StatefulWidget {
  const PetalBurst({super.key, this.count = 26});
  final int count;

  @override
  State<PetalBurst> createState() => _PetalBurstState();
}

class _PetalBurstState extends State<PetalBurst> with SingleTickerProviderStateMixin {
  late final _c = AnimationController(vsync: this, duration: const Duration(milliseconds: 2200));
  bool _started = false;

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    if (_started) return;
    _started = true;
    if (!Motion.reduced(context)) _c.forward();
  }

  @override
  void dispose() {
    _c.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    if (Motion.reduced(context)) return const SizedBox.shrink();
    final tk = context.tokens;
    return IgnorePointer(
      child: AnimatedBuilder(
        animation: _c,
        builder: (_, _) => _c.isCompleted ? const SizedBox.shrink() : CustomPaint(painter: _PetalPainter(_c.value, widget.count, [tk.waiting, tk.celebrate, tk.waiting.withValues(alpha: .7)]), size: Size.infinite),
      ),
    );
  }
}

class _PetalPainter extends CustomPainter {
  _PetalPainter(this.t, this.count, this.colors);
  final double t;
  final int count;
  final List<Color> colors;

  @override
  void paint(Canvas canvas, Size size) {
    final rnd = math.Random(7);
    for (var i = 0; i < count; i++) {
      final x0 = rnd.nextDouble() * size.width;
      final delay = rnd.nextDouble() * .35;
      final speed = .7 + rnd.nextDouble() * .5;
      final p = ((t - delay) / (1 - delay)).clamp(0.0, 1.0);
      if (p <= 0) continue;
      final y = -20 + p * speed * size.height * .9;
      final sway = math.sin(p * math.pi * 3 + i) * 18;
      final fade = p > .75 ? (1 - p) / .25 : 1.0;
      canvas.save();
      canvas.translate(x0 + sway, y);
      canvas.rotate(p * math.pi * 2 * (i.isEven ? 1 : -1));
      final paint = Paint()..color = colors[i % colors.length].withValues(alpha: .9 * fade);
      canvas.drawOval(const Rect.fromLTWH(-5, -3, 10, 6), paint);
      canvas.restore();
    }
  }

  @override
  bool shouldRepaint(_PetalPainter old) => old.t != t;
}
