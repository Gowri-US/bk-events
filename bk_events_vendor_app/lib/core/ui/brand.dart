import 'dart:math' as math;

import 'package:flutter/material.dart';

import 'tokens.dart';

/// The one decorative signature of the app: thin concentric arches, like a torana over a venue
/// entrance. Used only on peacock hero panels (login, sign-up, home earnings).
class ArchMotif extends StatelessWidget {
  const ArchMotif({super.key, this.color, this.rings = 5, this.progress = 1});
  final Color? color;
  final int rings;

  /// 0–1: how much of each arch is drawn (lets the motif "draw itself" on entrance).
  final double progress;

  @override
  Widget build(BuildContext context) => IgnorePointer(
        child: CustomPaint(painter: _ArchPainter(color ?? context.tokens.waiting, rings, progress), size: Size.infinite),
      );
}

class _ArchPainter extends CustomPainter {
  _ArchPainter(this.color, this.rings, this.progress);
  final Color color;
  final int rings;
  final double progress;

  @override
  void paint(Canvas canvas, Size size) {
    final base = math.min(size.width, size.height * 1.6);
    final center = Offset(size.width * .86, size.height * 1.02);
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
    // A small finial dot on the innermost arch.
    if (progress >= .98) {
      final r0 = base * .22;
      canvas.drawCircle(center - Offset(0, r0 + 9), 3, Paint()..color = color);
    }
  }

  @override
  bool shouldRepaint(_ArchPainter old) => old.color != color || old.progress != progress || old.rings != rings;
}

/// Peacock gradient panel with the arch motif drawing itself in once.
class HeroPanel extends StatelessWidget {
  const HeroPanel({super.key, required this.child, this.padding = const EdgeInsets.all(Space.xl), this.radius, this.animateMotif = true});
  final Widget child;
  final EdgeInsets padding;
  final BorderRadius? radius;
  final bool animateMotif;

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
                  builder: (_, v, _) => ArchMotif(progress: v),
                )
              : const ArchMotif(),
        ),
        Padding(padding: padding, child: DefaultTextStyle.merge(style: TextStyle(color: tk.onHero), child: IconTheme.merge(data: IconThemeData(color: tk.onHero), child: child))),
      ]),
    );
  }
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

  static const _hues = [Color(0xFF0B6E69), Color(0xFF3F5F8A), Color(0xFF8A4F7D), Color(0xFFB7652A), Color(0xFF2F7D52), Color(0xFF6B5B95)];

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

/// Premium "wallet" surface for money heroes (Home → Available to withdraw): deep peacock gradient with a
/// marigold glow, a soft sheen and the torana arches, edged by a hairline of gold. Same tokens as [HeroPanel].
class WalletPanel extends StatelessWidget {
  const WalletPanel({super.key, required this.child, this.padding = const EdgeInsets.all(Space.lg)});
  final Widget child;
  final EdgeInsets padding;

  @override
  Widget build(BuildContext context) {
    final tk = context.tokens;
    final animate = !Motion.reduced(context);
    return Container(
      decoration: BoxDecoration(
        borderRadius: Radii.rHero,
        gradient: LinearGradient(
          begin: Alignment.topLeft,
          end: Alignment.bottomRight,
          stops: const [0, .55, 1],
          colors: [Color.lerp(tk.heroStart, Palette.peacockLight, .18)!, tk.heroStart, tk.heroEnd],
        ),
        border: Border.all(color: Palette.marigoldLight.withValues(alpha: .35), width: 1),
        boxShadow: raised(context, level: 1.6),
      ),
      clipBehavior: Clip.antiAlias,
      child: Stack(children: [
        // Marigold glow, top right: warmth without shouting.
        Positioned(
          right: -70,
          top: -90,
          child: Container(
            width: 230,
            height: 230,
            decoration: BoxDecoration(
              shape: BoxShape.circle,
              gradient: RadialGradient(colors: [Palette.marigold.withValues(alpha: .38), Palette.marigold.withValues(alpha: 0)]),
            ),
          ),
        ),
        // Diagonal sheen.
        Positioned.fill(
          child: DecoratedBox(
            decoration: BoxDecoration(
              gradient: LinearGradient(
                begin: Alignment.topCenter,
                end: Alignment.bottomCenter,
                colors: [Colors.white.withValues(alpha: .10), Colors.white.withValues(alpha: 0)],
                stops: const [0, .5],
              ),
            ),
          ),
        ),
        Positioned.fill(
          child: animate
              ? TweenAnimationBuilder<double>(
                  tween: Tween(begin: 0, end: 1),
                  duration: const Duration(milliseconds: 1100),
                  curve: Motion.emphasized,
                  builder: (_, v, _) => ArchMotif(progress: v),
                )
              : const ArchMotif(),
        ),
        Padding(padding: padding, child: DefaultTextStyle.merge(style: TextStyle(color: tk.onHero), child: IconTheme.merge(data: IconThemeData(color: tk.onHero), child: child))),
      ]),
    );
  }
}
