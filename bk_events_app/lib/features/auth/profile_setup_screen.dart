import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../core/catalog.dart';
import '../../core/providers.dart';
import '../../core/widgets/common.dart';

/// C5: name + city for new accounts (PATCH /me).
class ProfileSetupScreen extends ConsumerStatefulWidget {
  const ProfileSetupScreen({super.key});
  @override
  ConsumerState<ProfileSetupScreen> createState() => _ProfileSetupScreenState();
}

class _ProfileSetupScreenState extends ConsumerState<ProfileSetupScreen> {
  final _name = TextEditingController();
  String? _city;
  bool _busy = false;

  @override
  void dispose() {
    _name.dispose();
    super.dispose();
  }

  Future<void> _save() async {
    setState(() => _busy = true);
    final ok = await runAction(context, () async {
      await ref.read(apiProvider).patch<dynamic>('/me', body: {'full_name': _name.text.trim(), 'default_city_id': ?_city});
      if (_city != null) await ref.read(selectedCityProvider.notifier).select(_city!);
      ref.invalidate(meProvider);
    });
    if (!mounted) return;
    setState(() => _busy = false);
    if (ok) ref.read(sessionProvider.notifier).profileCompleted();
  }

  @override
  Widget build(BuildContext context) {
    final cities = ref.watch(citiesProvider);
    final tk = context.tokens;
    return Scaffold(
      body: SafeArea(
        child: ListView(padding: const EdgeInsets.all(Space.xl), children: [
          const SizedBox(height: Space.lg),
          const Reveal(child: Align(alignment: Alignment.centerLeft, child: IconTile(Icons.waving_hand_rounded, size: 52, tone: Tone.celebrate))),
          const SizedBox(height: Space.lg),
          Reveal(index: 1, child: Text('Welcome! Tell us about you', style: context.text.headlineMedium)),
          const SizedBox(height: Space.xxs),
          Reveal(index: 2, child: Text('So vendors know who they are talking to, and we show services near you.', style: context.text.bodyLarge?.copyWith(color: tk.muted))),
          const SizedBox(height: Space.xl),
          Reveal(
            index: 3,
            child: TextField(
              controller: _name,
              textCapitalization: TextCapitalization.words,
              maxLength: 120,
              decoration: const InputDecoration(labelText: 'Your name', prefixIcon: Icon(Icons.person_outline_rounded)),
              onChanged: (_) => setState(() {}),
            ),
          ),
          const SizedBox(height: Space.xs),
          Text('Your city', style: context.text.titleMedium),
          const SizedBox(height: Space.sm),
          AsyncView(
            value: cities,
            onRetry: () => ref.invalidate(citiesProvider),
            loading: const Shimmer(child: Wrap(spacing: 8, runSpacing: 8, children: [Bone(width: 96, height: 38, radius: 19), Bone(width: 120, height: 38, radius: 19), Bone(width: 80, height: 38, radius: 19)])),
            builder: (list) => Wrap(spacing: Space.xs, runSpacing: Space.xs, children: [
              for (final c in list)
                ChoiceChip(
                  avatar: _city == c.id ? null : Icon(Icons.place_outlined, size: 16, color: tk.muted),
                  label: Text(c.name),
                  selected: _city == c.id,
                  onSelected: (_) => setState(() => _city = c.id),
                ),
            ]),
          ),
          const SizedBox(height: Space.xxl),
          PrimaryButton(onPressed: _name.text.trim().isEmpty || _busy ? null : _save, busy: _busy, label: _busy ? 'Saving…' : 'Continue'),
        ]),
      ),
    );
  }
}
