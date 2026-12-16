import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../core/providers.dart';
import '../../core/widgets/common.dart';

/// C2: three slides — Plan · Compare · Book.
class OnboardingScreen extends ConsumerStatefulWidget {
  const OnboardingScreen({super.key});
  @override
  ConsumerState<OnboardingScreen> createState() => _OnboardingScreenState();
}

class _OnboardingScreenState extends ConsumerState<OnboardingScreen> {
  final _page = PageController();
  int _index = 0;

  static const _slides = [
    (Icons.event_note_rounded, 'Plan your event', 'Create your wedding or celebration, set a budget and see what is still to book.'),
    (Icons.compare_arrows_rounded, 'Compare with confidence', 'Verified halls, caterers, decorators and more — real prices, real availability.'),
    (Icons.verified_user_rounded, 'Book & pay securely', 'Your date is held while you pay. Every payment is verified and receipted.'),
  ];

  @override
  void dispose() {
    _page.dispose();
    super.dispose();
  }

  void _done() => ref.read(sessionProvider.notifier).finishOnboarding();

  @override
  Widget build(BuildContext context) {
    final last = _index == _slides.length - 1;
    final tk = context.tokens;
    final cs = context.colors;
    return Scaffold(
      body: SafeArea(
        child: Column(children: [
          Padding(
            padding: const EdgeInsets.fromLTRB(Space.xl, Space.xs, Space.xs, 0),
            child: Row(children: [
              const BrandMark(size: 36, onHero: false),
              const SizedBox(width: Space.sm),
              Expanded(child: Text('BK Events', style: context.text.titleMedium)),
              TextButton(onPressed: _done, child: const Text('Skip')),
            ]),
          ),
          Expanded(
            child: PageView(
              controller: _page,
              onPageChanged: (i) => setState(() => _index = i),
              children: [
                for (final (i, (icon, title, body)) in _slides.indexed)
                  Padding(
                    padding: const EdgeInsets.symmetric(horizontal: Space.xxl),
                    child: Column(mainAxisAlignment: MainAxisAlignment.center, children: [
                      Flexible(
                        child: ConstrainedBox(
                          constraints: const BoxConstraints(maxWidth: 240, maxHeight: 300),
                          child: AspectRatio(
                            aspectRatio: .8,
                            child: ArchWindow(
                              frameColor: Colors.transparent,
                              child: DecoratedBox(
                                decoration: BoxDecoration(gradient: LinearGradient(begin: Alignment.topLeft, end: Alignment.bottomRight, colors: [tk.heroStart, tk.heroEnd])),
                                child: Stack(children: [
                                  Positioned.fill(
                                    child: TweenAnimationBuilder<double>(
                                      key: ValueKey(i == _index),
                                      tween: Tween(begin: Motion.reduced(context) ? 1 : 0, end: 1),
                                      duration: const Duration(milliseconds: 1100),
                                      curve: Motion.emphasized,
                                      builder: (_, v, _) => ArchMotif(progress: v, anchor: const Alignment(0, 1.1), color: i == 2 ? tk.celebrate : tk.waiting),
                                    ),
                                  ),
                                  Align(alignment: const Alignment(0, .15), child: Icon(icon, size: 76, color: tk.onHero)),
                                ]),
                              ),
                            ),
                          ),
                        ),
                      ),
                      const SizedBox(height: Space.xxl),
                      Text(title, textAlign: TextAlign.center, style: context.text.headlineMedium),
                      const SizedBox(height: Space.sm),
                      ConstrainedBox(
                        constraints: const BoxConstraints(maxWidth: 320),
                        child: Text(body, textAlign: TextAlign.center, style: context.text.bodyLarge?.copyWith(color: tk.muted)),
                      ),
                    ]),
                  ),
              ],
            ),
          ),
          Semantics(
            label: 'Page ${_index + 1} of ${_slides.length}',
            child: Row(mainAxisAlignment: MainAxisAlignment.center, children: [
              for (var i = 0; i < _slides.length; i++)
                AnimatedContainer(
                  duration: Motion.of(context, Motion.medium),
                  curve: Motion.emphasized,
                  margin: const EdgeInsets.all(4),
                  width: i == _index ? 26 : 8,
                  height: 8,
                  decoration: BoxDecoration(color: i == _index ? cs.primary : tk.hairline, borderRadius: BorderRadius.circular(Radii.pill)),
                ),
            ]),
          ),
          Padding(
            padding: const EdgeInsets.all(Space.xl),
            child: SizedBox(
              width: double.infinity,
              child: PrimaryButton(
                onPressed: last ? _done : () {
                        if (Motion.reduced(context)) {
                          _page.jumpToPage(_index + 1);
                        } else {
                          _page.nextPage(duration: Motion.page, curve: Motion.emphasized);
                        }
                      },
                label: last ? 'Get started' : 'Next',
              ),
            ),
          ),
        ]),
      ),
    );
  }
}
