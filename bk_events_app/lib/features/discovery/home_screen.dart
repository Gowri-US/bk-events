import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../chat/chat_repository.dart';
import '../events/events_repository.dart';
import '../notifications/notifications.dart';
import '../../core/catalog.dart';
import '../../core/providers.dart';
import '../../core/widgets/common.dart';
import 'discovery_repository.dart';
import 'service_card.dart';

/// Recently viewed services (ids kept on the device; details fetched, unlisted ones skipped).
final recentlyViewedProvider = FutureProvider.autoDispose<List<ServiceCard>>((ref) async {
  final ids = ref.watch(tokenStoreProvider).recentlyViewed.take(8).toList();
  if (ids.isEmpty) return [];
  final api = ref.watch(apiProvider);
  final results = await Future.wait(ids.map((id) => api.get<Map<String, dynamic>>('/services/$id').then<Map<String, dynamic>?>((v) => v, onError: (_) => null)));
  return [
    for (final s in results.whereType<Map<String, dynamic>>())
      ServiceCard.fromJson({
        'id': s['id'],
        'slug': s['slug'],
        'title': s['title'],
        'vendor': s['vendor'],
        'cover_url': ((s['media'] as List?)?.isNotEmpty ?? false) ? ((s['media'] as List).first as Map)['thumb_url'] : null,
        'rating': s['rating'],
        'price_from': s['price_from'],
      }),
  ];
});

/// C6: city, greeting + search, event chips, curated offers (admin banners), categories, curated rails, recently viewed.
class HomeScreen extends ConsumerWidget {
  const HomeScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final feed = ref.watch(homeProvider);
    final cities = ref.watch(citiesProvider).value ?? const <City>[];
    final cityId = ref.watch(selectedCityProvider) ?? ref.watch(meProvider).value?.defaultCityId;
    final city = cities.where((c) => c.id == cityId).firstOrNull;
    final me = ref.watch(meProvider).value;
    final cityName = city?.name;

    return Scaffold(
      body: RefreshIndicator(
        onRefresh: () async {
          ref.invalidate(homeProvider);
          ref.invalidate(recentlyViewedProvider);
          await ref.read(homeProvider.future);
        },
        child: CustomScrollView(slivers: [
          SliverToBoxAdapter(
            child: _HomeHeader(
              firstName: me?.firstName ?? '',
              cityLabel: city == null ? 'Choose city' : [city.name, if (city.state != null) _stateCode(city.state!)].join(', '),
              verifiedVendors: feed.value?.verifiedVendors,
            ),
          ),
          ...feed.when(
            loading: () => [const SliverToBoxAdapter(child: _HomeSkeleton())],
            error: (e, _) => [SliverFillRemaining(hasScrollBody: false, child: ErrorPanel(error: e, onRetry: () => ref.invalidate(homeProvider)))],
            data: (h) => [
              if (h.banners.isNotEmpty) SliverToBoxAdapter(child: Reveal(child: _Offers(banners: h.banners, cityName: cityName))),
              if (h.categories.isNotEmpty) ...[
                SliverToBoxAdapter(
                  child: _HeaderRow(
                    title: 'Browse by category',
                    trailing: Text('${h.categories.length} core services', style: context.text.bodySmall?.copyWith(color: context.tokens.muted)),
                  ),
                ),
                SliverToBoxAdapter(child: _CategoryRow(categories: h.categories)),
              ],
              for (final s in h.sections) ...[
                SliverToBoxAdapter(
                  child: SectionHeader(
                    sectionTitle(s.key, s.title),
                    subtitle: _sectionSubtitle(s.key, cityName),
                    action: s.categoryId != null ? 'See all' : null,
                    onAction: () => context.go('/search?category_id=${s.categoryId}&category_name=${Uri.encodeComponent(s.title ?? '')}'),
                  ),
                ),
                SliverToBoxAdapter(child: _Rail(items: s.items)),
              ],
              if (h.sections.isEmpty)
                SliverToBoxAdapter(
                  child: EmptyState(
                    icon: Icons.storefront_outlined,
                    title: "We're coming to ${cityName ?? 'your city'} soon",
                    message: 'Try another city to explore services.',
                    action: OutlinedButton(onPressed: () => showCityPicker(context, ref), child: const Text('Change city')),
                  ),
                ),
              const SliverToBoxAdapter(child: _RecentlyViewed()),
              const SliverToBoxAdapter(child: SizedBox(height: Space.xxl)),
            ],
          ),
        ]),
      ),
    );
  }

  static String? _sectionSubtitle(String key, String? city) {
    final where = city == null ? '' : ' in $city';
    return switch (key) {
      'featured' => 'Hand-picked$where',
      'top_rated' => 'Rated 4★ and above$where',
      'nearby' => 'Within 15 km of you',
      _ => 'Most booked$where',
    };
  }

  /// "Kerala" → "KL" for the city pill; other states keep their first two letters.
  static String _stateCode(String state) => const {'kerala': 'KL', 'tamil nadu': 'TN', 'karnataka': 'KA'}[state.toLowerCase()] ?? state.substring(0, state.length.clamp(0, 2)).toUpperCase();
}

/// Peacock header: city pill, messages/notifications, greeting, search and event chips — over the torana arches.
class _HomeHeader extends ConsumerWidget {
  const _HomeHeader({required this.firstName, required this.cityLabel, required this.verifiedVendors});
  final String firstName, cityLabel;
  final int? verifiedVendors;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tk = context.tokens;
    final t = context.text;
    final onHero = tk.onHero;
    final soft = onHero.withValues(alpha: .72);
    final eyebrow = [
      firstName.isNotEmpty ? 'HI ${firstName.toUpperCase()}' : 'HELLO',
      if (verifiedVendors != null && verifiedVendors! > 0) '$verifiedVendors verified vendors nearby',
    ];
    return Container(
      decoration: BoxDecoration(
        gradient: LinearGradient(begin: Alignment.topLeft, end: Alignment.bottomRight, colors: [tk.heroStart, tk.heroEnd]),
        borderRadius: const BorderRadius.vertical(bottom: Radius.circular(Radii.sheet)),
      ),
      clipBehavior: Clip.antiAlias,
      child: Stack(children: [
        const Positioned(right: -40, top: -30, width: 260, height: 220, child: IgnorePointer(child: ArchMotif())),
        SafeArea(
          bottom: false,
          child: Padding(
            padding: const EdgeInsets.fromLTRB(Space.gutter, Space.xs, Space.gutter, Space.lg),
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Row(children: [
                _CityPill(label: cityLabel, onTap: () => showCityPicker(context, ref)),
                const Spacer(),
                _HeroIcon(
                  tooltip: 'Messages',
                  icon: Icons.chat_bubble_outline_rounded,
                  dot: ref.watch(unreadChatsProvider) > 0,
                  onTap: () => context.push('/chats'),
                ),
                const SizedBox(width: Space.xs),
                _HeroIcon(
                  tooltip: 'Notifications',
                  icon: Icons.notifications_none_rounded,
                  dot: (ref.watch(unreadNotificationsProvider).value ?? 0) > 0,
                  dotColor: tk.success,
                  onTap: () async {
                    await context.push('/notifications');
                    ref.invalidate(unreadNotificationsProvider);
                  },
                ),
              ]),
              const SizedBox(height: Space.lg),
              Reveal(
                child: Text.rich(
                  TextSpan(children: [
                    TextSpan(text: eyebrow.first, style: const TextStyle(color: Palette.marigoldLight)),
                    if (eyebrow.length > 1) TextSpan(text: '  •  ${eyebrow[1]}'),
                  ]),
                  style: t.labelMedium?.copyWith(color: soft, letterSpacing: .6, fontWeight: FontWeight.w600),
                ),
              ),
              const SizedBox(height: Space.xxs),
              Reveal(index: 1, child: Text('What are you planning?', style: t.headlineMedium?.copyWith(color: onHero, fontWeight: FontWeight.w800, letterSpacing: -.5))),
              const SizedBox(height: Space.md),
              Reveal(index: 2, child: _SearchBar(onHero: onHero)),
              const SizedBox(height: Space.md),
              const Reveal(index: 3, child: _EventChips()),
            ]),
          ),
        ),
      ]),
    );
  }
}

class _CityPill extends StatelessWidget {
  const _CityPill({required this.label, required this.onTap});
  final String label;
  final VoidCallback onTap;
  @override
  Widget build(BuildContext context) {
    final on = context.tokens.onHero;
    return Semantics(
      button: true,
      label: 'City: $label. Change city',
      child: Material(
        color: on.withValues(alpha: .10),
        shape: StadiumBorder(side: BorderSide(color: on.withValues(alpha: .18))),
        child: InkWell(
          customBorder: const StadiumBorder(),
          onTap: onTap,
          child: Padding(
            padding: const EdgeInsets.symmetric(horizontal: Space.sm, vertical: Space.xs),
            child: Row(mainAxisSize: MainAxisSize.min, children: [
              Container(width: 9, height: 9, decoration: BoxDecoration(color: context.tokens.success, shape: BoxShape.circle, border: Border.all(color: on.withValues(alpha: .6), width: 1.5))),
              const SizedBox(width: Space.xs),
              ConstrainedBox(constraints: const BoxConstraints(maxWidth: 170), child: Text(label, maxLines: 1, overflow: TextOverflow.ellipsis, style: context.text.titleSmall?.copyWith(color: on))),
              const SizedBox(width: 2),
              Icon(Icons.keyboard_arrow_down_rounded, size: 20, color: on),
            ]),
          ),
        ),
      ),
    );
  }
}

class _HeroIcon extends StatelessWidget {
  const _HeroIcon({required this.tooltip, required this.icon, required this.onTap, this.dot = false, this.dotColor});
  final String tooltip;
  final IconData icon;
  final VoidCallback onTap;
  final bool dot;
  final Color? dotColor;
  @override
  Widget build(BuildContext context) {
    final on = context.tokens.onHero;
    return Tooltip(
      message: tooltip,
      child: Material(
        color: on.withValues(alpha: .10),
        shape: CircleBorder(side: BorderSide(color: on.withValues(alpha: .18))),
        child: InkWell(
          customBorder: const CircleBorder(),
          onTap: onTap,
          child: SizedBox.square(
            dimension: 44,
            child: Stack(alignment: Alignment.center, children: [
              Icon(icon, color: on, size: 22),
              if (dot)
                Positioned(
                  right: 10,
                  top: 10,
                  child: Container(width: 8, height: 8, decoration: BoxDecoration(color: dotColor ?? Palette.marigold, shape: BoxShape.circle, border: Border.all(color: context.tokens.heroStart, width: 1.5))),
                ),
            ]),
          ),
        ),
      ),
    );
  }
}

class _SearchBar extends StatelessWidget {
  const _SearchBar({required this.onHero});
  final Color onHero;
  @override
  Widget build(BuildContext context) => PressScale(
        scale: .985,
        child: Material(
          color: Colors.black.withValues(alpha: .18),
          shape: RoundedRectangleBorder(borderRadius: Radii.rControl, side: BorderSide(color: onHero.withValues(alpha: .22))),
          child: InkWell(
            borderRadius: Radii.rControl,
            onTap: () => context.go('/search'),
            child: Padding(
              padding: const EdgeInsets.fromLTRB(Space.md, 4, 4, 4),
              child: Row(children: [
                const Icon(Icons.search_rounded, color: Palette.marigoldLight),
                const SizedBox(width: Space.sm),
                Expanded(
                  child: Text('Search halls, photographers, caterers…', maxLines: 1, overflow: TextOverflow.ellipsis, style: context.text.bodyMedium?.copyWith(color: onHero.withValues(alpha: .62))),
                ),
                IconButton(
                  tooltip: 'Filters',
                  onPressed: () => context.go('/search'),
                  icon: const Icon(Icons.tune_rounded, color: Palette.marigoldLight),
                ),
              ]),
            ),
          ),
        ),
      );
}

/// "All Events" + the admin-defined event types (data, not hardcoded). A type opens search for it.
class _EventChips extends ConsumerWidget {
  const _EventChips();
  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final types = ref.watch(eventTypesProvider).value ?? const <EventType>[];
    final on = context.tokens.onHero;
    Widget chip(String label, {IconData? icon, bool selected = false, VoidCallback? onTap}) => Padding(
          padding: const EdgeInsets.only(right: Space.xs),
          child: Material(
            color: selected ? Palette.marigoldLight : on.withValues(alpha: .08),
            shape: StadiumBorder(side: BorderSide(color: selected ? Colors.transparent : on.withValues(alpha: .22))),
            child: InkWell(
              customBorder: const StadiumBorder(),
              onTap: onTap,
              child: Padding(
                padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 9),
                child: Row(mainAxisSize: MainAxisSize.min, children: [
                  if (icon != null) ...[Icon(icon, size: 16, color: selected ? Palette.ink : on), const SizedBox(width: 6)],
                  Text(label, style: context.text.labelLarge?.copyWith(color: selected ? Palette.ink : on, fontWeight: FontWeight.w600)),
                ]),
              ),
            ),
          ),
        );
    return SizedBox(
      height: 40,
      child: ListView(
        scrollDirection: Axis.horizontal,
        clipBehavior: Clip.none,
        children: [
          chip('All Events', selected: true, onTap: () => context.go('/search')),
          for (final e in types) chip(e.name, icon: _eventIcon(e.key), onTap: () => context.go('/search?q=${Uri.encodeComponent(e.name)}')),
        ],
      ),
    );
  }

  /// Decorative glyph only, picked by keyword; behaviour never depends on it.
  static IconData _eventIcon(String key) {
    final k = key.toLowerCase();
    if (k.contains('wedding') || k.contains('marriage')) return Icons.favorite_border_rounded;
    if (k.contains('engage')) return Icons.diamond_outlined;
    if (k.contains('birth')) return Icons.cake_outlined;
    if (k.contains('corporate') || k.contains('conference')) return Icons.business_center_outlined;
    if (k.contains('baptism') || k.contains('naming') || k.contains('house')) return Icons.home_outlined;
    return Icons.auto_awesome_outlined;
  }
}

/// Section title row with an optional trailing widget (used where [SectionHeader]'s text action doesn't fit).
class _HeaderRow extends StatelessWidget {
  const _HeaderRow({required this.title, this.trailing});
  final String title;
  final Widget? trailing;
  @override
  Widget build(BuildContext context) => Padding(
        padding: const EdgeInsets.fromLTRB(Space.gutter, Space.xl, Space.gutter, Space.sm),
        child: Row(children: [
          Expanded(child: Text(title, style: context.text.titleLarge?.copyWith(fontWeight: FontWeight.w700))),
          ?trailing,
        ]),
      );
}

class _HomeSkeleton extends StatelessWidget {
  const _HomeSkeleton();
  @override
  Widget build(BuildContext context) => Shimmer(
        child: Padding(
          padding: const EdgeInsets.all(Space.gutter),
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            const Bone(width: double.infinity, height: 150, radius: Radii.hero),
            const SizedBox(height: Space.xl),
            const Bone(width: 170, height: 18),
            const SizedBox(height: Space.md),
            Row(children: [
              for (var i = 0; i < 4; i++) ...[
                if (i > 0) const SizedBox(width: Space.sm),
                Expanded(child: ClipPath(clipper: const ArchClipper(), child: Container(height: 84, color: context.tokens.skeleton))),
              ],
            ]),
            const SizedBox(height: Space.xl),
            const Bone(width: 140, height: 18),
            const SizedBox(height: Space.md),
            const Row(children: [
              Expanded(child: Bone(width: double.infinity, height: 200, radius: Radii.card)),
              SizedBox(width: Space.sm),
              Expanded(child: Bone(width: double.infinity, height: 200, radius: Radii.card)),
            ]),
          ]),
        ),
      );
}

/// "Curated offers": admin banners as wide cards with title + call to action, arrows and page dots.
class _Offers extends StatefulWidget {
  const _Offers({required this.banners, required this.cityName});
  final List<({String id, String? imageUrl, String? title, String? deepLink})> banners;
  final String? cityName;
  @override
  State<_Offers> createState() => _OffersState();
}

class _OffersState extends State<_Offers> {
  final _page = PageController(viewportFraction: .88);
  int _index = 0;

  @override
  void dispose() {
    _page.dispose();
    super.dispose();
  }

  void _go(int i) => _page.animateToPage(i, duration: Motion.of(context, Motion.medium), curve: Motion.emphasized);

  @override
  Widget build(BuildContext context) {
    final n = widget.banners.length;
    final tk = context.tokens;
    return Column(children: [
      Padding(
        padding: const EdgeInsets.fromLTRB(Space.gutter, Space.lg, Space.sm, Space.sm),
        child: Row(children: [
          Expanded(
            child: Text(
              'CURATED OFFERS${widget.cityName == null ? '' : ' FOR ${widget.cityName!.toUpperCase()}'}',
              style: context.text.labelMedium?.copyWith(color: tk.muted, letterSpacing: 1.1, fontWeight: FontWeight.w700),
            ),
          ),
          if (n > 1) ...[
            _ArrowButton(icon: Icons.chevron_left_rounded, tooltip: 'Previous offer', onTap: _index > 0 ? () => _go(_index - 1) : null),
            const SizedBox(width: Space.xs),
            _ArrowButton(icon: Icons.chevron_right_rounded, tooltip: 'Next offer', onTap: _index < n - 1 ? () => _go(_index + 1) : null),
          ],
        ]),
      ),
      SizedBox(
        height: 178,
        child: PageView.builder(
          controller: _page,
          padEnds: false,
          itemCount: n,
          onPageChanged: (i) => setState(() => _index = i),
          itemBuilder: (_, i) => Padding(
            padding: EdgeInsets.only(left: i == 0 ? Space.gutter : Space.xs, right: i == n - 1 ? Space.gutter : 0),
            child: _OfferCard(banner: widget.banners[i]),
          ),
        ),
      ),
      if (n > 1) ...[
        const SizedBox(height: Space.sm),
        ExcludeSemantics(
          child: Row(mainAxisAlignment: MainAxisAlignment.center, children: [
            for (var i = 0; i < n; i++)
              AnimatedContainer(
                duration: Motion.of(context, Motion.medium),
                curve: Motion.emphasized,
                margin: const EdgeInsets.symmetric(horizontal: 3),
                width: i == _index ? 22 : 6,
                height: 6,
                decoration: BoxDecoration(color: i == _index ? Palette.marigold : tk.hairline, borderRadius: BorderRadius.circular(Radii.pill)),
              ),
          ]),
        ),
      ],
    ]);
  }
}

class _ArrowButton extends StatelessWidget {
  const _ArrowButton({required this.icon, required this.tooltip, required this.onTap});
  final IconData icon;
  final String tooltip;
  final VoidCallback? onTap;
  @override
  Widget build(BuildContext context) => Tooltip(
        message: tooltip,
        child: Material(
          shape: CircleBorder(side: BorderSide(color: context.tokens.hairline)),
          color: Colors.transparent,
          child: InkWell(
            customBorder: const CircleBorder(),
            onTap: onTap,
            child: SizedBox.square(dimension: 34, child: Icon(icon, size: 20, color: onTap == null ? context.tokens.muted.withValues(alpha: .4) : context.colors.onSurface)),
          ),
        ),
      );
}

class _OfferCard extends StatelessWidget {
  const _OfferCard({required this.banner});
  final ({String id, String? imageUrl, String? title, String? deepLink}) banner;
  @override
  Widget build(BuildContext context) {
    final b = banner;
    final link = b.deepLink;
    final inApp = link != null && link.startsWith('/');
    final t = context.text;
    return PressScale(
      scale: .985,
      child: ClipRRect(
        borderRadius: Radii.rHero,
        child: Stack(fit: StackFit.expand, children: [
          NetImage(b.imageUrl),
          // Readable text on any photo: dark wash from the left.
          const DecoratedBox(
            decoration: BoxDecoration(
              gradient: LinearGradient(begin: Alignment.centerLeft, end: Alignment.centerRight, colors: [Color(0xE60D1514), Color(0x990D1514), Color(0x000D1514)], stops: [0, .55, 1]),
            ),
          ),
          DecoratedBox(decoration: BoxDecoration(borderRadius: Radii.rHero, border: Border.all(color: Palette.marigold.withValues(alpha: .45)))),
          Padding(
            padding: const EdgeInsets.all(Space.md),
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Container(
                padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
                decoration: BoxDecoration(color: Palette.marigoldLight, borderRadius: BorderRadius.circular(6)),
                child: Text('★ OFFER', style: t.labelSmall?.copyWith(color: Palette.ink, fontWeight: FontWeight.w800, letterSpacing: .6)),
              ),
              const SizedBox(height: Space.xs),
              if (b.title != null && b.title!.isNotEmpty)
                ConstrainedBox(
                  constraints: const BoxConstraints(maxWidth: 230),
                  child: Text(b.title!, maxLines: 2, overflow: TextOverflow.ellipsis, style: t.titleLarge?.copyWith(color: Colors.white, fontWeight: FontWeight.w800, height: 1.15)),
                ),
              const Spacer(),
              if (inApp)
                Material(
                  color: Colors.white.withValues(alpha: .12),
                  shape: StadiumBorder(side: BorderSide(color: Colors.white.withValues(alpha: .5))),
                  child: InkWell(
                    customBorder: const StadiumBorder(),
                    onTap: () => context.push(link),
                    child: Padding(
                      padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 8),
                      child: Text('Explore  →', style: t.labelLarge?.copyWith(color: Colors.white, fontWeight: FontWeight.w700)),
                    ),
                  ),
                ),
            ]),
          ),
        ]),
      ),
    );
  }
}

/// Main categories as a horizontal row of tinted tiles with a live-listing count badge.
class _CategoryRow extends StatelessWidget {
  const _CategoryRow({required this.categories});
  final List<Category> categories;

  static const _tones = [Tone.brand, Tone.waiting, Tone.celebrate, Tone.info];

  @override
  Widget build(BuildContext context) => SizedBox(
        height: 132,
        child: ListView.separated(
          padding: const EdgeInsets.symmetric(horizontal: Space.gutter),
          scrollDirection: Axis.horizontal,
          itemCount: categories.length,
          separatorBuilder: (_, _) => const SizedBox(width: Space.sm),
          itemBuilder: (_, i) => Reveal(index: i, child: _CategoryTile(category: categories[i], tone: _tones[i % _tones.length], icon: _iconFor(categories[i].slug))),
        ),
      );

  /// Fallback glyph when the admin hasn't uploaded an icon. Keyword match only — behaviour never depends on it.
  static IconData _iconFor(String slug) {
    if (slug.contains('hall') || slug.contains('venue') || slug.contains('auditor')) return Icons.account_balance_rounded;
    if (slug.contains('cater') || slug.contains('food') || slug.contains('sadya')) return Icons.restaurant_rounded;
    if (slug.contains('photo') || slug.contains('video')) return Icons.photo_camera_outlined;
    if (slug.contains('decor')) return Icons.local_florist_outlined;
    if (slug.contains('car') || slug.contains('vehicle') || slug.contains('transport')) return Icons.directions_car_rounded;
    if (slug.contains('makeup') || slug.contains('beaut')) return Icons.face_retouching_natural_rounded;
    if (slug.contains('music') || slug.contains('band') || slug.contains('dj')) return Icons.music_note_rounded;
    return Icons.celebration_rounded;
  }
}

class _CategoryTile extends StatelessWidget {
  const _CategoryTile({required this.category, required this.tone, required this.icon});
  final Category category;
  final Tone tone;
  final IconData icon;

  @override
  Widget build(BuildContext context) {
    final c = category;
    final accent = tone.accent(context);
    final count = c.listingCount;
    return SizedBox(
      width: 82,
      child: PressScale(
        child: InkWell(
          borderRadius: Radii.rCard,
          onTap: () => context.go('/search?category_id=${c.id}&category_name=${Uri.encodeComponent(c.name)}'),
          child: Column(children: [
            Stack(clipBehavior: Clip.none, children: [
              Container(
                width: 76,
                height: 76,
                decoration: BoxDecoration(
                  borderRadius: BorderRadius.circular(20),
                  gradient: LinearGradient(begin: Alignment.topLeft, end: Alignment.bottomRight, colors: [accent.withValues(alpha: .30), accent.withValues(alpha: .12)]),
                  border: Border.all(color: accent.withValues(alpha: .55)),
                ),
                alignment: Alignment.center,
                child: c.iconUrl == null ? Icon(icon, color: accent, size: 28) : SizedBox.square(dimension: 32, child: NetImage(c.iconUrl, fit: BoxFit.contain)),
              ),
              if (count != null && count > 0)
                Positioned(
                  right: -4,
                  top: -6,
                  child: Container(
                    padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 2),
                    decoration: BoxDecoration(color: context.colors.surface, borderRadius: BorderRadius.circular(Radii.pill), border: Border.all(color: accent.withValues(alpha: .5))),
                    child: Text('$count', style: context.text.labelSmall?.copyWith(fontWeight: FontWeight.w800, fontFeatures: tabular)),
                  ),
                ),
            ]),
            const SizedBox(height: Space.xs),
            Text(c.name, maxLines: 2, textAlign: TextAlign.center, overflow: TextOverflow.ellipsis, style: context.text.labelMedium?.copyWith(height: 1.2, fontWeight: FontWeight.w600)),
          ]),
        ),
      ),
    );
  }
}

class _Rail extends StatelessWidget {
  const _Rail({required this.items});
  final List<ServiceCard> items;
  @override
  Widget build(BuildContext context) => SizedBox(
        height: 290,
        child: ListView.separated(
          padding: const EdgeInsets.fromLTRB(Space.gutter, Space.xxs, Space.gutter, Space.xs),
          scrollDirection: Axis.horizontal,
          itemCount: items.length,
          separatorBuilder: (_, _) => const SizedBox(width: Space.sm),
          itemBuilder: (_, i) => SizedBox(width: 232, child: Reveal(index: i, offset: 0, child: _RailSlide(index: i, child: ServiceCardView(card: items[i], compact: true)))),
        ),
      );
}

/// Horizontal counterpart of [Reveal]'s rise: rail cards slide in from the right on first build.
class _RailSlide extends StatelessWidget {
  const _RailSlide({required this.index, required this.child});
  final int index;
  final Widget child;

  @override
  Widget build(BuildContext context) => TweenAnimationBuilder<double>(
        tween: Tween(begin: Motion.reduced(context) || index > 4 ? 0 : 24.0 + index * 8, end: 0),
        duration: Motion.of(context, Motion.long + Motion.stagger * index.clamp(0, 4)),
        curve: Motion.emphasized,
        builder: (_, dx, c) => Transform.translate(offset: Offset(dx, 0), child: c),
        child: child,
      );
}

class _RecentlyViewed extends ConsumerWidget {
  const _RecentlyViewed();
  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final items = ref.watch(recentlyViewedProvider).value ?? const [];
    if (items.isEmpty) return const SizedBox.shrink();
    return Column(crossAxisAlignment: CrossAxisAlignment.start, children: [const SectionHeader('Recently viewed'), _Rail(items: items)]);
  }
}

Future<void> showCityPicker(BuildContext context, WidgetRef ref) => showModalBottomSheet<void>(
      context: context,
      builder: (c) => Consumer(
        builder: (c, ref, _) {
          final cities = ref.watch(citiesProvider);
          final selected = ref.watch(selectedCityProvider);
          return SafeArea(
            child: Padding(
              padding: const EdgeInsets.fromLTRB(Space.md, 0, Space.md, Space.md),
              child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.stretch, children: [
                Padding(padding: const EdgeInsets.symmetric(horizontal: Space.xs), child: Text('Choose your city', style: Theme.of(c).textTheme.titleLarge)),
                const SizedBox(height: Space.xs),
                Flexible(
                  child: SingleChildScrollView(
                    child: AsyncView(
                      value: cities,
                      onRetry: () => ref.invalidate(citiesProvider),
                      skeleton: SkeletonKind.list,
                      builder: (list) => Column(children: [
                        for (final (i, city) in list.indexed)
                          Reveal(
                            index: i,
                            child: ListTile(
                              leading: IconTile(Icons.location_city_rounded, tone: city.id == selected ? Tone.brand : Tone.neutral),
                              title: Text(city.name),
                              subtitle: city.state == null ? null : Text(city.state!),
                              selected: city.id == selected,
                              trailing: city.id == selected ? Icon(Icons.check_circle_rounded, color: Theme.of(c).colorScheme.primary) : null,
                              onTap: () {
                                ref.read(selectedCityProvider.notifier).select(city.id);
                                Navigator.pop(c);
                              },
                            ),
                          ),
                      ]),
                    ),
                  ),
                ),
              ]),
            ),
          );
        },
      ),
    );
