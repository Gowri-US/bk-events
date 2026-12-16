import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../core/format.dart';
import '../../core/widgets/common.dart';
import '../discovery/discovery_repository.dart';
import '../discovery/service_card.dart';
import 'service_repository.dart';

/// C10: gallery, title/vendor/rating, key facts (category-driven), packages, add-ons, policy, reviews, sticky CTA.
class ServiceDetailScreen extends ConsumerWidget {
  const ServiceDetailScreen({super.key, required this.id, this.heroTag});
  final String id;

  /// Tag of the card that was tapped, so its cover flies into this screen.
  final String? heroTag;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final value = ref.watch(serviceProvider(id));
    return value.when(
      loading: () => Scaffold(appBar: AppBar(), body: const SkeletonView(kind: SkeletonKind.detail)),
      error: (e, _) => Scaffold(appBar: AppBar(), body: ErrorPanel(error: e, onRetry: () => ref.invalidate(serviceProvider(id)))),
      data: (s) => FadeIn(child: _Detail(s: s, heroTag: heroTag ?? 'service-$id')),
    );
  }
}

/// Back/close and other toolbar buttons that stay legible over photos.
class _GlassButton extends StatelessWidget {
  const _GlassButton({required this.child});
  final Widget child;

  @override
  Widget build(BuildContext context) => Padding(
        padding: const EdgeInsets.all(6),
        child: DecoratedBox(
          decoration: BoxDecoration(color: Colors.black.withValues(alpha: .38), shape: BoxShape.circle),
          child: IconTheme.merge(data: const IconThemeData(color: Colors.white), child: child),
        ),
      );
}

class _Detail extends ConsumerWidget {
  const _Detail({required this.s, required this.heroTag});
  final String heroTag;
  final ServiceDetail s;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final t = context.text;
    final tk = context.tokens;
    final cs = context.colors;
    final fav = ref.watch(favouriteIdsProvider).contains(s.id);
    final labels = ref.watch(attrLabelsProvider(s.categoryId)).value ?? const {};
    final facts = [
      if (s.guestsMax != null) ('Guests', '${s.guestsMin ?? 1}–${s.guestsMax}'),
      for (final e in s.attributes.entries)
        if (e.value != null && e.value != false && labels[e.key] != null) (labels[e.key]!.label, attrValue(labels[e.key], e.value)),
    ];
    var section = 0;
    Widget reveal(Widget child) => Reveal(index: section++, child: child);

    return Scaffold(
      body: CustomScrollView(slivers: [
        SliverAppBar(
          expandedHeight: 320,
          pinned: true,
          stretch: true,
          backgroundColor: cs.surface,
          leading: const _GlassButton(child: BackButton(color: Colors.white)),
          actions: [FavouriteButton(serviceId: s.id, active: fav), const SizedBox(width: Space.xxs)],
          flexibleSpace: FlexibleSpaceBar(
            stretchModes: const [StretchMode.zoomBackground],
            background: Stack(fit: StackFit.expand, children: [
              _Gallery(s: s, heroTag: heroTag),
              // A rounded lip so the content reads as a sheet pulled up over the photos.
              Positioned(
                left: 0,
                right: 0,
                bottom: -1,
                height: Space.xl,
                child: IgnorePointer(
                  child: DecoratedBox(decoration: BoxDecoration(color: cs.surface, borderRadius: const BorderRadius.vertical(top: Radius.circular(Radii.hero)))),
                ),
              ),
            ]),
          ),
        ),
        SliverToBoxAdapter(
          child: Padding(
            padding: const EdgeInsets.fromLTRB(Space.gutter, 0, Space.gutter, 0),
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              reveal(Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Container(
                  padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 3),
                  decoration: BoxDecoration(color: cs.primaryContainer, borderRadius: BorderRadius.circular(Radii.pill)),
                  child: Text(s.categoryName, style: t.labelMedium?.copyWith(color: cs.onPrimaryContainer)),
                ),
                const SizedBox(height: Space.xs),
                Text(s.title, style: t.headlineMedium),
                const SizedBox(height: Space.xs),
                Wrap(spacing: Space.sm, runSpacing: Space.xxs, crossAxisAlignment: WrapCrossAlignment.center, children: [
                  Stars(rating: s.rating, count: s.ratingCount),
                  if (s.place.isNotEmpty)
                    Row(mainAxisSize: MainAxisSize.min, children: [
                      Icon(Icons.place_outlined, size: 16, color: tk.muted),
                      const SizedBox(width: 2),
                      Flexible(child: Text(s.place, overflow: TextOverflow.ellipsis, style: t.bodyMedium?.copyWith(color: tk.muted))),
                    ]),
                ]),
              ])),
              const SizedBox(height: Space.lg),
              reveal(_VendorTile(s: s)),
              if (facts.isNotEmpty) ...[
                const _Heading('Highlights'),
                reveal(LayoutBuilder(builder: (context, box) {
                  final w = (box.maxWidth - Space.xs) / 2;
                  return Wrap(spacing: Space.xs, runSpacing: Space.xs, children: [
                    for (final (k, v) in facts)
                      Container(
                        width: w,
                        padding: const EdgeInsets.symmetric(horizontal: Space.sm, vertical: 10),
                        decoration: BoxDecoration(color: tk.card, borderRadius: Radii.rControl, border: Border.all(color: tk.hairline)),
                        child: Column(crossAxisAlignment: CrossAxisAlignment.start, mainAxisSize: MainAxisSize.min, children: [
                          Text(k, maxLines: 1, overflow: TextOverflow.ellipsis, style: t.bodySmall),
                          const SizedBox(height: 2),
                          Text(v, maxLines: 2, overflow: TextOverflow.ellipsis, style: t.titleSmall),
                        ]),
                      ),
                  ]);
                })),
              ],
              if (s.description != null && s.description!.isNotEmpty) ...[
                const _Heading('About'),
                reveal(_ExpandableText(s.description!)),
              ],
              if (s.packages.isNotEmpty) ...[
                const _Heading('Packages'),
                for (final p in s.packages) Padding(padding: const EdgeInsets.only(bottom: Space.sm), child: reveal(_PackageCard(p: p))),
              ],
              if (s.addons.isNotEmpty) ...[
                const _Heading('Add-ons'),
                reveal(Card(
                  child: Padding(
                    padding: const EdgeInsets.symmetric(horizontal: Space.md, vertical: Space.xs),
                    child: Column(children: [for (final a in s.addons) KeyValue(a.name, '${a.price.formatted}${_unit(a.priceModel)}')]),
                  ),
                )),
              ],
              const _Heading('Booking & cancellation'),
              reveal(Card(
                child: Padding(
                  padding: const EdgeInsets.symmetric(horizontal: Space.md, vertical: Space.sm),
                  child: Column(children: [
                    KeyValue('Confirmation', s.quoteOnly ? 'Custom quote from vendor' : (s.onlinePayment ? (s.instantBook ? 'Instant — pay to confirm' : 'Vendor accepts, then you pay') : (s.instantBook ? 'Instant, pay the vendor directly' : 'Vendor accepts, you pay them directly'))),
                    if (!s.quoteOnly) KeyValue('Advance to confirm', '${s.advancePct}% (+ convenience fee)'),
                    if (s.policyName != null) KeyValue('Policy', s.policyName!),
                    for (final tier in s.policyTiers..sort((a, b) => b.minDays.compareTo(a.minDays)))
                      KeyValue(tier.minDays == 0 ? 'Less than ${s.policyTiers.where((x) => x.minDays > 0).map((x) => x.minDays).fold<int?>(null, (m, d) => m == null || d < m ? d : m) ?? 0} days before' : '${tier.minDays}+ days before', '${tier.refundPct}% refund'),
                  ]),
                ),
              )),
              const SizedBox(height: Space.md),
              _ReviewsPreview(s: s),
              const SizedBox(height: Space.xxxl),
            ]),
          ),
        ),
      ]),
      bottomNavigationBar: StickyCta(
        leading: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.start, children: [
          if (s.priceFrom != null && s.priceFrom!.amountMinor > 0) ...[
            Text('from', style: t.bodySmall),
            FittedBox(fit: BoxFit.scaleDown, alignment: Alignment.centerLeft, child: Text(s.priceFrom!.formatted, style: t.titleLarge?.copyWith(color: cs.primary, fontWeight: FontWeight.w800, fontFeatures: tabular))),
          ] else
            Text('Price on request', style: t.titleSmall),
        ]),
        child: FilledButton(
          onPressed: () => s.quoteOnly ? context.push('/rfq/new?service_id=${s.id}&vendor_id=${s.vendorId}&vendor_name=${Uri.encodeComponent(s.vendorName)}&category_id=${s.categoryId}') : context.push('/book/${s.id}'),
          child: Text(s.quoteOnly ? 'Request a quote' : 'Check availability', maxLines: 1, overflow: TextOverflow.ellipsis),
        ),
      ),
    );
  }

  static String _unit(String model) => switch (model) {
        'PER_PERSON' => ' / guest',
        'PER_HOUR' => ' / hour',
        'PER_DAY' => ' / day',
        'PER_NIGHT' => ' / night',
        'PER_KM' => ' / km',
        _ => '',
      };
}

class _Heading extends StatelessWidget {
  const _Heading(this.text);
  final String text;
  @override
  Widget build(BuildContext context) => Padding(
        padding: const EdgeInsets.only(top: Space.xl, bottom: Space.sm),
        child: Text(text, style: context.text.titleLarge),
      );
}

class _Gallery extends StatefulWidget {
  const _Gallery({required this.s, required this.heroTag});
  final ServiceDetail s;
  final String heroTag;
  @override
  State<_Gallery> createState() => _GalleryState();
}

class _GalleryState extends State<_Gallery> {
  int _i = 0;
  @override
  Widget build(BuildContext context) {
    final photos = widget.s.media.where((m) => m.kind == 'IMAGE').toList();
    if (photos.isEmpty) return Hero(tag: widget.heroTag, child: const NetImage(null));
    return Stack(fit: StackFit.expand, children: [
      PageView.builder(
        itemCount: photos.length,
        onPageChanged: (i) => setState(() => _i = i),
        itemBuilder: (_, i) => GestureDetector(
          onTap: () => Navigator.of(context).push(MaterialPageRoute<void>(builder: (_) => _PhotoViewer(urls: [for (final p in photos) p.url], initial: i))),
          child: i == 0 ? Hero(tag: widget.heroTag, child: NetImage(photos[i].url)) : NetImage(photos[i].url),
        ),
      ),
      // Soft top scrim keeps the toolbar buttons readable on bright photos.
      const Positioned(
        left: 0,
        right: 0,
        top: 0,
        height: 110,
        child: IgnorePointer(child: DecoratedBox(decoration: BoxDecoration(gradient: LinearGradient(begin: Alignment.topCenter, end: Alignment.bottomCenter, colors: [Color(0x66000000), Color(0x00000000)])))),
      ),
      if (photos.length > 1)
        Positioned(
          right: Space.md,
          bottom: Space.xl + Space.sm,
          child: PhotoPill(icon: Icons.photo_library_outlined, label: '${_i + 1} / ${photos.length}'),
        ),
    ]);
  }
}

class _PhotoViewer extends StatefulWidget {
  const _PhotoViewer({required this.urls, required this.initial});
  final List<String> urls;
  final int initial;
  @override
  State<_PhotoViewer> createState() => _PhotoViewerState();
}

class _PhotoViewerState extends State<_PhotoViewer> {
  late final _page = PageController(initialPage: widget.initial);
  late int _i = widget.initial;

  @override
  void dispose() {
    _page.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => Scaffold(
        backgroundColor: Colors.black,
        appBar: AppBar(
          backgroundColor: Colors.black,
          foregroundColor: Colors.white,
          title: Text('${_i + 1} of ${widget.urls.length}', style: const TextStyle(color: Colors.white, fontFeatures: tabular)),
        ),
        body: PageView(
          controller: _page,
          onPageChanged: (i) => setState(() => _i = i),
          children: [for (final u in widget.urls) InteractiveViewer(child: Center(child: NetImage(u, fit: BoxFit.contain)))],
        ),
      );
}

class _VendorTile extends StatelessWidget {
  const _VendorTile({required this.s});
  final ServiceDetail s;
  @override
  Widget build(BuildContext context) {
    final tk = context.tokens;
    return TapCard(
      padding: const EdgeInsets.all(Space.sm),
      onTap: () => context.push('/vendor/${s.vendorId}?name=${Uri.encodeComponent(s.vendorName)}&service_id=${s.id}'),
      child: Row(children: [
        s.vendorLogo == null
            ? InitialsAvatar(name: s.vendorName, size: 46)
            : ClipOval(child: SizedBox.square(dimension: 46, child: NetImage(s.vendorLogo))),
        const SizedBox(width: Space.sm),
        Expanded(
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Row(children: [
              Flexible(child: Text(s.vendorName, overflow: TextOverflow.ellipsis, style: context.text.titleSmall)),
              if (s.vendorVerified) Padding(padding: const EdgeInsets.only(left: 4), child: Icon(Icons.verified_rounded, size: 16, color: tk.info, semanticLabel: 'Verified')),
            ]),
            Text(s.vendorVerified ? 'Verified by BK Events' : 'Vendor', style: context.text.bodySmall),
          ]),
        ),
        Icon(Icons.chevron_right_rounded, color: tk.muted),
      ]),
    );
  }
}

class _PackageCard extends StatelessWidget {
  const _PackageCard({required this.p});
  final Package p;
  @override
  Widget build(BuildContext context) {
    final t = context.text;
    final tk = context.tokens;
    return Card(
      child: Padding(
        padding: const EdgeInsets.all(Space.md),
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Expanded(child: Text(p.name, style: t.titleMedium)),
            const SizedBox(width: Space.sm),
            Flexible(
              child: Text.rich(
                TextSpan(children: [
                  TextSpan(text: p.price.formatted, style: t.titleMedium?.copyWith(fontWeight: FontWeight.w800, color: context.colors.primary, fontFeatures: tabular)),
                  if (p.unit.isNotEmpty) TextSpan(text: ' ${p.unit}', style: t.bodySmall),
                ]),
                textAlign: TextAlign.end,
              ),
            ),
          ]),
          if (p.description != null && p.description!.isNotEmpty) Padding(padding: const EdgeInsets.only(top: Space.xs), child: Text(p.description!, style: t.bodyMedium?.copyWith(color: tk.muted))),
          if (p.items.isNotEmpty) ...[
            const SizedBox(height: Space.xs),
            for (final item in p.items)
              Padding(
                padding: const EdgeInsets.only(top: 4),
                child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Padding(padding: const EdgeInsets.only(top: 2), child: Icon(Icons.check_rounded, size: 16, color: tk.success)),
                  const SizedBox(width: Space.xs),
                  Expanded(child: Text(item, style: t.bodyMedium)),
                ]),
              ),
          ],
          if (p.minQty != null && p.minQty! > 1) Padding(padding: const EdgeInsets.only(top: Space.xs), child: Text('Minimum ${p.minQty}${p.maxQty != null ? ', maximum ${p.maxQty}' : ''}', style: t.bodySmall)),
        ]),
      ),
    );
  }
}

class _ExpandableText extends StatefulWidget {
  const _ExpandableText(this.text);
  final String text;
  @override
  State<_ExpandableText> createState() => _ExpandableTextState();
}

class _ExpandableTextState extends State<_ExpandableText> {
  bool _open = false;
  @override
  Widget build(BuildContext context) {
    final long = widget.text.length > 220;
    return Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
      AnimatedSize(
        duration: Motion.of(context, Motion.medium),
        curve: Motion.standard,
        alignment: Alignment.topCenter,
        child: Text(widget.text, maxLines: _open || !long ? null : 4, overflow: _open || !long ? null : TextOverflow.ellipsis, style: context.text.bodyLarge?.copyWith(height: 1.5)),
      ),
      if (long) TextButton(onPressed: () => setState(() => _open = !_open), style: TextButton.styleFrom(padding: EdgeInsets.zero), child: Text(_open ? 'Show less' : 'Read more')),
    ]);
  }
}

class _ReviewsPreview extends ConsumerWidget {
  const _ReviewsPreview({required this.s});
  final ServiceDetail s;
  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final page = ref.watch(reviewsProvider((s.id, 'recent')));
    return Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
      Padding(
        padding: const EdgeInsets.only(top: Space.md),
        child: Row(children: [
          Expanded(child: Text('Reviews', style: context.text.titleLarge)),
          if (s.ratingCount > 0) TextButton(onPressed: () => context.push('/service/${s.id}/reviews?title=${Uri.encodeComponent(s.title)}'), child: Text('All ${s.ratingCount}')),
        ]),
      ),
      page.when(
        loading: () => const SkeletonView(kind: SkeletonKind.list, count: 2),
        error: (e, _) => ErrorPanel(error: e, compact: true, onRetry: () => ref.invalidate(reviewsProvider((s.id, 'recent')))),
        data: (p) => p.items.isEmpty
            ? Padding(
                padding: const EdgeInsets.symmetric(vertical: Space.xs),
                child: InfoBanner(icon: Icons.rate_review_outlined, tone: Tone.neutral, text: 'No reviews yet. Reviews come from customers with completed bookings.'),
              )
            : Column(children: [for (final (i, r) in p.items.take(3).indexed) Reveal(index: i, child: ReviewTile(r: r))]),
      ),
    ]);
  }
}

class ReviewTile extends StatelessWidget {
  const ReviewTile({super.key, required this.r});
  final ReviewItem r;
  @override
  Widget build(BuildContext context) {
    final t = context.text;
    final tk = context.tokens;
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: Space.sm),
      child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
        InitialsAvatar(name: r.author, size: 38),
        const SizedBox(width: Space.sm),
        Expanded(
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Row(children: [
              Expanded(child: Text(r.author, maxLines: 1, overflow: TextOverflow.ellipsis, style: t.titleSmall)),
              Text(fmtDate(r.at), style: t.bodySmall),
            ]),
            const SizedBox(height: 2),
            Row(children: [
              Stars(rating: r.rating.toDouble(), size: 13),
              if (r.eventType != null) Flexible(child: Text('  ·  ${r.eventType}', maxLines: 1, overflow: TextOverflow.ellipsis, style: t.bodySmall)),
            ]),
            if (r.title != null && r.title!.isNotEmpty) Padding(padding: const EdgeInsets.only(top: Space.xs), child: Text(r.title!, style: t.titleSmall)),
            if (r.body != null && r.body!.isNotEmpty) Padding(padding: const EdgeInsets.only(top: 2), child: Text(r.body!, style: t.bodyMedium)),
            if (r.media.isNotEmpty)
              Padding(
                padding: const EdgeInsets.only(top: Space.xs),
                child: SizedBox(
                  height: 68,
                  child: ListView(scrollDirection: Axis.horizontal, children: [
                    for (final m in r.media) Padding(padding: const EdgeInsets.only(right: 6), child: SizedBox(width: 68, child: NetImage(m, radius: Radii.sm))),
                  ]),
                ),
              ),
            if (r.reply != null)
              Container(
                margin: const EdgeInsets.only(top: Space.xs),
                padding: const EdgeInsets.fromLTRB(Space.sm, 10, Space.sm, 10),
                width: double.infinity,
                decoration: BoxDecoration(
                  color: tk.neutralSoft,
                  borderRadius: const BorderRadius.only(topRight: Radius.circular(Radii.control), bottomRight: Radius.circular(Radii.control), bottomLeft: Radius.circular(Radii.control)),
                  border: Border(left: BorderSide(color: context.colors.primary, width: 3)),
                ),
                child: Text('Vendor reply: ${r.reply}', style: t.bodySmall?.copyWith(color: context.colors.onSurface)),
              ),
          ]),
        ),
      ]),
    );
  }
}

/// Full reviews list with rating distribution and sort.
class ReviewsScreen extends ConsumerStatefulWidget {
  const ReviewsScreen({super.key, required this.serviceId, this.title});
  final String serviceId;
  final String? title;
  @override
  ConsumerState<ReviewsScreen> createState() => _ReviewsScreenState();
}

class _ReviewsScreenState extends ConsumerState<ReviewsScreen> {
  String _sort = 'recent';
  @override
  Widget build(BuildContext context) {
    final page = ref.watch(reviewsProvider((widget.serviceId, _sort)));
    final tk = context.tokens;
    return Scaffold(
      appBar: AppBar(title: Text(widget.title ?? 'Reviews')),
      body: AsyncView(
        value: page,
        onRetry: () => ref.invalidate(reviewsProvider((widget.serviceId, _sort))),
        skeleton: SkeletonKind.list,
        skeletonCount: 5,
        builder: (p) => ListView(padding: const EdgeInsets.all(Space.gutter), children: [
          Card(
            child: Padding(
              padding: const EdgeInsets.all(Space.lg),
              child: Row(children: [
                Column(children: [
                  TweenAnimationBuilder<double>(
                    tween: Tween(begin: 0, end: p.avg),
                    duration: Motion.of(context, Motion.long),
                    curve: Motion.emphasized,
                    builder: (_, v, _) => Text(v.toStringAsFixed(1), style: context.text.displaySmall?.copyWith(fontWeight: FontWeight.w800, fontFeatures: tabular)),
                  ),
                  Row(mainAxisSize: MainAxisSize.min, children: [for (var i = 1; i <= 5; i++) Icon(i <= p.avg.round() ? Icons.star_rounded : Icons.star_outline_rounded, size: 16, color: tk.star)]),
                  const SizedBox(height: 2),
                  Text('${p.count} reviews', style: context.text.bodySmall),
                ]),
                const SizedBox(width: Space.xl),
                Expanded(
                  child: Column(children: [
                    for (final star in [5, 4, 3, 2, 1])
                      Padding(
                        padding: const EdgeInsets.symmetric(vertical: 2),
                        child: Row(children: [
                          SizedBox(width: 14, child: Text('$star', style: context.text.labelMedium?.copyWith(fontFeatures: tabular))),
                          const SizedBox(width: 6),
                          Expanded(child: SmoothProgress(value: p.count == 0 ? 0 : (p.distribution[star] ?? 0) / p.count, color: tk.star, backgroundColor: tk.neutralSoft)),
                        ]),
                      ),
                  ]),
                ),
              ]),
            ),
          ),
          const SizedBox(height: Space.md),
          Wrap(spacing: Space.xs, children: [
            for (final (k, l) in [('recent', 'Most recent'), ('highest', 'Highest'), ('lowest', 'Lowest')]) ChoiceChip(label: Text(l), selected: _sort == k, onSelected: (_) => setState(() => _sort = k)),
          ]),
          const SizedBox(height: Space.xs),
          if (p.items.isEmpty) const EmptyState(icon: Icons.rate_review_outlined, title: 'No reviews yet'),
          for (final (i, r) in p.items.indexed) ...[
            if (i > 0) const Divider(),
            Reveal(index: i, child: ReviewTile(r: r)),
          ],
        ]),
      ),
    );
  }
}
