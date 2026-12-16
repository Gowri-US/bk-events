import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../core/widgets/common.dart';
import '../profile/profile_repository.dart';
import 'listing_repository.dart';

/// V9: the vendor's listings with status; create a new one (category + title + city → draft).
class ListingsScreen extends ConsumerWidget {
  const ListingsScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final list = ref.watch(listingsProvider);
    return Scaffold(
      appBar: AppBar(title: const Text('My listings')),
      floatingActionButton: PressScale(
        child: FloatingActionButton.extended(icon: const Icon(Icons.add), label: const Text('New listing'), onPressed: () => _create(context, ref)),
      ),
      body: RefreshIndicator(
        onRefresh: () => ref.refresh(listingsProvider.future),
        child: AsyncView(
          value: list,
          onRetry: () => ref.invalidate(listingsProvider),
          builder: (items) => items.isEmpty
              ? ListView(children: const [
                  SizedBox(height: 80),
                  EmptyState(icon: Icons.add_photo_alternate_outlined, title: 'No listings yet', text: 'Create your first listing so customers can book you.'),
                ])
              : ListView.separated(
                  padding: const EdgeInsets.fromLTRB(Space.md, Space.sm, Space.md, 104),
                  itemCount: items.length,
                  separatorBuilder: (_, _) => const SizedBox(height: Space.sm),
                  itemBuilder: (_, i) {
                    final s = items[i];
                    final t = context.text;
                    return Reveal(
                      index: i,
                      child: TapCard(
                        padding: const EdgeInsets.all(Space.sm),
                        onTap: () => context.push('/listings/${s.id}'),
                        child: Row(children: [
                          ClipRRect(
                            borderRadius: Radii.rControl,
                            child: SizedBox(
                              width: 76,
                              height: 76,
                              child: s.coverUrl == null
                                  ? ColoredBox(color: context.colors.surfaceContainerHigh, child: Icon(Icons.image_outlined, color: context.tokens.muted))
                                  : Image.network(
                                      s.coverUrl!,
                                      fit: BoxFit.cover,
                                      frameBuilder: (_, child, frame, sync) => sync
                                          ? child
                                          : AnimatedOpacity(opacity: frame == null ? 0 : 1, duration: Motion.of(context, Motion.medium), child: child),
                                      errorBuilder: (_, _, _) => Icon(Icons.broken_image_outlined, color: context.tokens.muted),
                                    ),
                            ),
                          ),
                          const SizedBox(width: Space.sm),
                          Expanded(
                            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                              Text(s.title.isEmpty ? 'Untitled' : s.title, style: t.titleSmall, maxLines: 2, overflow: TextOverflow.ellipsis),
                              const SizedBox(height: 2),
                              Text(s.category, style: t.bodySmall, maxLines: 1, overflow: TextOverflow.ellipsis),
                              const SizedBox(height: Space.xs),
                              Row(children: [
                                StatusChip(s.status),
                                const Spacer(),
                                if (s.priceFrom != null && s.priceFrom!.amountMinor > 0)
                                  Text('from ${s.priceFrom!.formatted}', style: t.labelMedium?.copyWith(fontFeatures: tabular)),
                              ]),
                              const SizedBox(height: 2),
                              Text('${s.bookings} bookings', style: t.labelSmall?.copyWith(fontFeatures: tabular)),
                            ]),
                          ),
                        ]),
                      ),
                    );
                  },
                ),
        ),
      ),
    );
  }

  Future<void> _create(BuildContext context, WidgetRef ref) async {
    final id = await showModalBottomSheet<String>(context: context, isScrollControlled: true, builder: (_) => const _CreateSheet());
    if (id != null && context.mounted) {
      ref.invalidate(listingsProvider);
      context.push('/listings/$id');
    }
  }
}

class _CreateSheet extends ConsumerStatefulWidget {
  const _CreateSheet();
  @override
  ConsumerState<_CreateSheet> createState() => _CreateSheetState();
}

class _CreateSheetState extends ConsumerState<_CreateSheet> {
  final _title = TextEditingController();
  String? _category, _city;
  bool _busy = false;

  @override
  void dispose() {
    _title.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final profile = ref.watch(profileProvider);
    final cities = ref.watch(citiesProvider);
    return Padding(
      padding: EdgeInsets.fromLTRB(Space.gutter, 0, Space.gutter, Space.lg + MediaQuery.of(context).viewInsets.bottom),
      child: AsyncView(
        value: profile,
        skeleton: SkeletonKind.compact,
        builder: (p) {
          final cats = [
            for (final c in (p.json['categories'] as List? ?? const []))
              if ((c as Map)['status'] != 'REJECTED') (id: c['id'] as String, name: l10n(c['name']).isEmpty ? c['slug'] as String : l10n(c['name']))
          ];
          _city ??= p.cityId;
          return Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.stretch, children: [
            Text('New listing', style: context.text.titleLarge),
            const SizedBox(height: Space.xxs),
            Text('Start with the basics. You can add photos, packages and prices next.', style: context.text.bodySmall),
            const SizedBox(height: Space.xs),
            const SizedBox(height: 12),
            DropdownButtonFormField<String>(
              initialValue: _category,
              decoration: const InputDecoration(labelText: 'Category'),
              items: [for (final c in cats) DropdownMenuItem(value: c.id, child: Text(c.name))],
              onChanged: (v) => setState(() => _category = v),
            ),
            const SizedBox(height: 12),
            TextField(controller: _title, maxLength: 150, decoration: const InputDecoration(labelText: 'Title, e.g. "Lotus Convention Hall – Main Hall"'), onChanged: (_) => setState(() {})),
            AsyncView(
              value: cities,
              builder: (list) => DropdownButtonFormField<String>(
                initialValue: list.any((c) => c.id == _city) ? _city : null,
                decoration: const InputDecoration(labelText: 'City'),
                items: [for (final c in list) DropdownMenuItem(value: c.id, child: Text(c.name))],
                onChanged: (v) => setState(() => _city = v),
              ),
            ),
            const SizedBox(height: 16),
            PrimaryButton(
              busy: _busy,
              label: _busy ? 'Creating…' : 'Create draft',
              onPressed: _busy || _category == null || _city == null || _title.text.trim().length < 3
                  ? null
                  : () async {
                      setState(() => _busy = true);
                      final nav = Navigator.of(context);
                      String? id;
                      final ok = await runAction(context, () async {
                        id = await ref.read(listingRepositoryProvider).create({'category_id': _category, 'title': {'en': _title.text.trim()}, 'city_id': _city});
                      });
                      if (!mounted) return;
                      setState(() => _busy = false);
                      if (ok) nav.pop(id);
                    },

            ),
          ]);
        },
      ),
    );
  }
}
