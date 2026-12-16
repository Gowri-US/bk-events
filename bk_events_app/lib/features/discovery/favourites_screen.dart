import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../core/widgets/common.dart';
import 'discovery_repository.dart';
import 'service_card.dart';

/// Saved services (/me/favourites).
class FavouritesScreen extends ConsumerWidget {
  const FavouritesScreen({super.key});
  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final v = ref.watch(favouritesProvider);
    return Scaffold(
      appBar: AppBar(title: const Text('Saved services')),
      body: RefreshIndicator(
        onRefresh: () => ref.refresh(favouritesProvider.future),
        child: AsyncView(
          value: v,
          loading: const SingleChildScrollView(physics: NeverScrollableScrollPhysics(), padding: EdgeInsets.all(Space.gutter), child: ServiceCardSkeleton()),
          onRetry: () => ref.invalidate(favouritesProvider),
          builder: (list) => list.isEmpty
              ? ListView(children: [
                  const SizedBox(height: 80),
                  EmptyState(
                    icon: Icons.favorite_border_rounded,
                    tone: Tone.celebrate,
                    title: 'Nothing saved yet',
                    message: 'Tap the heart on any service to keep it here.',
                    action: FilledButton(onPressed: () => context.go('/search'), child: const Text('Explore services')),
                  ),
                ])
              : ListView.separated(
                  padding: const EdgeInsets.all(Space.gutter),
                  itemCount: list.length,
                  separatorBuilder: (_, _) => const SizedBox(height: Space.md),
                  itemBuilder: (_, i) => Reveal(index: i, child: ServiceCardView(card: list[i])),
                ),
        ),
      ),
    );
  }
}
