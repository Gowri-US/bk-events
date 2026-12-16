import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../core/catalog.dart';
import '../../core/widgets/common.dart';
import '../discovery/discovery_repository.dart';
import '../discovery/service_card.dart';
import 'service_repository.dart';

/// Listings by one vendor. Backend gap: there is no public vendor-profile endpoint yet, so this matches
/// search results on the vendor's business name (search covers vendor names) and keeps exact matches only.
final vendorListingsProvider = FutureProvider.autoDispose.family<List<ServiceCard>, String>((ref, name) async {
  final city = ref.watch(selectedCityProvider);
  final page = await ref.watch(discoveryRepositoryProvider).search(SearchFilters(q: name), city);
  return page.items.where((c) => c.vendorName.toLowerCase() == name.toLowerCase()).toList();
});

class VendorScreen extends ConsumerWidget {
  const VendorScreen({super.key, required this.vendorId, required this.name, this.fromServiceId});
  final String vendorId, name;
  final String? fromServiceId;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final listings = ref.watch(vendorListingsProvider(name));
    final from = fromServiceId == null ? null : ref.watch(serviceProvider(fromServiceId!)).value;
    final tk = context.tokens;
    return Scaffold(
      appBar: AppBar(title: Text(name)),
      body: ListView(padding: const EdgeInsets.all(Space.gutter), children: [
        Reveal(
          child: HeroPanel(
            padding: const EdgeInsets.all(Space.lg),
            child: Row(children: [
              Container(
                padding: const EdgeInsets.all(3),
                decoration: BoxDecoration(shape: BoxShape.circle, color: Colors.white.withValues(alpha: .2)),
                child: from?.vendorLogo == null
                    ? CircleAvatar(radius: 30, backgroundColor: Colors.white, child: Text(name.trim().isEmpty ? '?' : name.trim()[0].toUpperCase(), style: TextStyle(fontSize: 24, fontWeight: FontWeight.w800, color: tk.heroStart)))
                    : ClipOval(child: SizedBox.square(dimension: 60, child: NetImage(from!.vendorLogo))),
              ),
              const SizedBox(width: Space.md),
              Expanded(
                child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Row(children: [
                    Flexible(child: Text(name, maxLines: 2, overflow: TextOverflow.ellipsis, style: context.text.titleLarge?.copyWith(color: tk.onHero))),
                    if (from?.vendorVerified == true) const Padding(padding: EdgeInsets.only(left: 6), child: Icon(Icons.verified_rounded, color: Colors.white, semanticLabel: 'Verified')),
                  ]),
                  if (from != null) ...[const SizedBox(height: Space.xxs), Stars(rating: from.vendorRating, color: tk.onHero)],
                ]),
              ),
            ]),
          ),
        ),
        const SizedBox(height: Space.md),
        if (from != null)
          Reveal(
            index: 1,
            child: PressScale(
              child: OutlinedButton.icon(
                icon: const Icon(Icons.chat_bubble_outline_rounded),
                label: const Text('Message vendor'),
                onPressed: () => context.push('/chat/start?vendor_id=$vendorId&service_id=${from.id}&name=${Uri.encodeComponent(name)}'),
              ),
            ),
          ),
        const SectionHeader('Services', padding: EdgeInsets.fromLTRB(0, Space.xl, 0, Space.xs)),
        AsyncView(
          value: listings,
          onRetry: () => ref.invalidate(vendorListingsProvider(name)),
          loading: const ServiceCardSkeleton(),
          builder: (items) => items.isEmpty
              ? const EmptyState(icon: Icons.storefront_outlined, title: 'No other listings in your city', tone: Tone.neutral)
              : Column(children: [for (final (i, c) in items.indexed) Padding(padding: const EdgeInsets.only(bottom: Space.md), child: Reveal(index: i, child: ServiceCardView(card: c)))]),
        ),
      ]),
    );
  }
}
