import 'package:flutter/material.dart';

import 'tokens.dart';

/// Page transition: the new page slides in a short distance and fades up while the old one
/// drifts back. Quick and directional, so pushes and pops read as "forward" and "back".
class SharedAxisPageTransitionsBuilder extends PageTransitionsBuilder {
  const SharedAxisPageTransitionsBuilder();

  @override
  Widget buildTransitions<T>(PageRoute<T> route, BuildContext context, Animation<double> animation, Animation<double> secondaryAnimation, Widget child) {
    if (Motion.reduced(context)) return child;
    final enter = CurvedAnimation(parent: animation, curve: Motion.emphasized, reverseCurve: Motion.exit);
    final fade = CurvedAnimation(parent: animation, curve: const Interval(0, .6, curve: Curves.easeOut));
    final leave = CurvedAnimation(parent: secondaryAnimation, curve: Motion.standard);
    return SlideTransition(
      position: Tween(begin: const Offset(0.08, 0), end: Offset.zero).animate(enter),
      child: FadeTransition(
        opacity: fade,
        child: SlideTransition(
          position: Tween(begin: Offset.zero, end: const Offset(-0.04, 0)).animate(leave),
          child: child,
        ),
      ),
    );
  }
}

/// One-shot entrance: fade + rise. [index] staggers siblings (capped at [Motion.maxStaggerItems]).
/// Uses a single controller with an interval instead of timers, so tests never see pending timers.
class Reveal extends StatefulWidget {
  const Reveal({super.key, required this.child, this.index = 0, this.offset = 14, this.duration = Motion.long});
  final Widget child;
  final int index;
  final double offset;
  final Duration duration;

  @override
  State<Reveal> createState() => _RevealState();
}

class _RevealState extends State<Reveal> with SingleTickerProviderStateMixin {
  AnimationController? _c;
  late Animation<double> _t;

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    if (_c != null) return;
    final skip = Motion.reduced(context) || widget.index >= Motion.maxStaggerItems + 4;
    final delay = Motion.stagger * widget.index.clamp(0, Motion.maxStaggerItems);
    final total = delay + widget.duration;
    _c = AnimationController(vsync: this, duration: total, value: skip ? 1 : 0);
    final start = total.inMicroseconds == 0 ? 0.0 : delay.inMicroseconds / total.inMicroseconds;
    _t = CurvedAnimation(parent: _c!, curve: Interval(start, 1, curve: Motion.emphasized));
    if (!skip) _c!.forward();
  }

  @override
  void dispose() {
    _c?.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => AnimatedBuilder(
        animation: _t,
        child: widget.child,
        builder: (_, child) => Opacity(
          opacity: _t.value.clamp(0, 1),
          child: Transform.translate(offset: Offset(0, (1 - _t.value) * widget.offset), child: child),
        ),
      );
}

/// Press feedback: scales the child down slightly while a pointer is down. Purely visual — taps
/// still go to the wrapped button.
class PressScale extends StatefulWidget {
  const PressScale({super.key, required this.child, this.scale = .97, this.enabled = true});
  final Widget child;
  final double scale;
  final bool enabled;

  @override
  State<PressScale> createState() => _PressScaleState();
}

class _PressScaleState extends State<PressScale> {
  bool _down = false;

  void _set(bool v) {
    if (widget.enabled && _down != v) setState(() => _down = v);
  }

  @override
  Widget build(BuildContext context) => Listener(
        onPointerDown: (_) => _set(true),
        onPointerUp: (_) => _set(false),
        onPointerCancel: (_) => _set(false),
        child: AnimatedScale(
          scale: _down ? widget.scale : 1,
          duration: Motion.of(context, _down ? Motion.instant : Motion.short),
          curve: _down ? Curves.easeOut : Motion.spring,
          child: widget.child,
        ),
      );
}

/// Progress bar that glides between values instead of jumping. `null` = indeterminate.
class SmoothProgress extends StatelessWidget {
  const SmoothProgress({super.key, required this.value, this.minHeight = 6, this.color, this.backgroundColor});
  final double? value;
  final double minHeight;
  final Color? color, backgroundColor;

  @override
  Widget build(BuildContext context) {
    final radius = BorderRadius.circular(Radii.pill);
    if (value == null) return LinearProgressIndicator(minHeight: minHeight, borderRadius: radius, color: color, backgroundColor: backgroundColor);
    return TweenAnimationBuilder<double>(
      tween: Tween(end: value!.clamp(0, 1)),
      duration: Motion.of(context, Motion.medium),
      curve: Motion.standard,
      builder: (_, v, _) => LinearProgressIndicator(value: v, minHeight: minHeight, borderRadius: radius, color: color, backgroundColor: backgroundColor),
    );
  }
}

/// Soft breathing dot for "something is in progress on our side" (e.g. verification).
class PulseDot extends StatefulWidget {
  const PulseDot({super.key, required this.color, this.size = 10});
  final Color color;
  final double size;

  @override
  State<PulseDot> createState() => _PulseDotState();
}

class _PulseDotState extends State<PulseDot> with SingleTickerProviderStateMixin {
  late final _c = AnimationController(vsync: this, duration: const Duration(milliseconds: 1600));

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
  Widget build(BuildContext context) => SizedBox.square(
        dimension: widget.size * 2.4,
        child: AnimatedBuilder(
          animation: _c,
          builder: (_, _) {
            final t = Curves.easeOut.transform(_c.value);
            return Stack(alignment: Alignment.center, children: [
              Container(
                width: widget.size * (1 + 1.4 * t),
                height: widget.size * (1 + 1.4 * t),
                decoration: BoxDecoration(shape: BoxShape.circle, color: widget.color.withValues(alpha: .35 * (1 - t))),
              ),
              Container(width: widget.size, height: widget.size, decoration: BoxDecoration(shape: BoxShape.circle, color: widget.color)),
            ]);
          },
        ),
      );
}

/// Cross-fades + slightly slides between children keyed by state (form steps, button labels).
class FadeSwitch extends StatelessWidget {
  const FadeSwitch({super.key, required this.child, this.duration = Motion.medium, this.axisOffset = .04, this.alignment = Alignment.topCenter});
  final Widget child;
  final Duration duration;
  final double axisOffset;
  final Alignment alignment;

  @override
  Widget build(BuildContext context) => AnimatedSwitcher(
        duration: Motion.of(context, duration),
        switchInCurve: Motion.emphasized,
        switchOutCurve: Motion.exit,
        layoutBuilder: (current, previous) => Stack(alignment: alignment, children: [...previous, ?current]),
        transitionBuilder: (child, a) => FadeTransition(
          opacity: a,
          child: SlideTransition(position: Tween(begin: Offset(0, axisOffset), end: Offset.zero).animate(a), child: child),
        ),
        child: child,
      );
}

/// Expands/collapses its child with a fade — for inline errors and conditional fields.
class Collapse extends StatelessWidget {
  const Collapse({super.key, required this.show, required this.child});
  final bool show;
  final Widget child;

  @override
  Widget build(BuildContext context) => AnimatedSize(
        duration: Motion.of(context, Motion.medium),
        curve: Motion.standard,
        alignment: Alignment.topCenter,
        child: AnimatedSwitcher(
          duration: Motion.of(context, Motion.short),
          child: show ? KeyedSubtree(key: const ValueKey(true), child: child) : const SizedBox(key: ValueKey(false), width: double.infinity),
        ),
      );
}
