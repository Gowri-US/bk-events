import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../core/widgets/common.dart';
import 'discovery_repository.dart';

/// Shared `ServiceCard` (docs/14): cover, title, vendor + verified, rating, place, chips, "from" price, favourite.
/// Photo first: status and the heart sit on the photo as frosted pills so the body stays calm.
class ServiceCardView extends ConsumerStatefulWidget {
  const ServiceCardView({super.key, required this.card, this.compact = false});
  final ServiceCard card;

  /// Narrow version for horizontal rails.
  final bool compact;

  @override
  ConsumerState<ServiceCardView> createState() => _ServiceCardViewState();
}

class _ServiceCardViewState extends ConsumerState<ServiceCardView> {
  static int _made = 0;

  /// One listing can be in several rails of the same screen, so the tag belongs to this card, not to the listing.
  final _heroTag = 'cover-${_made++}';

  @override
  Widget build(BuildContext context) {
    final c = widget.card;
    final compact = widget.compact;
    final t = context.text;
    final tk = context.tokens;
    final fav = ref.watch(favouriteIdsProvider).contains(c.id);
    return PressScale(
      scale: .985,
      child: Card(
        clipBehavior: Clip.antiAlias,
        child: InkWell(
          onTap: () => context.push('/service/${c.id}', extra: _heroTag),
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Stack(children: [
              Hero(tag: _heroTag, child: NetImage(c.coverUrl, aspectRatio: compact ? 16 / 10 : 16 / 9)),
              if (c.featured) Positioned(left: Space.sm, top: Space.sm, child: PhotoPill(icon: Icons.auto_awesome_rounded, iconColor: tk.star, label: 'Featured')),
              Positioned(right: Space.xxs, top: Space.xxs, child: FavouriteButton(serviceId: c.id, active: fav)),
              if (c.availability != null) Positioned(left: Space.sm, bottom: Space.sm, child: AvailabilityBadge(c.availability!)),
            ]),
            Padding(
              padding: const EdgeInsets.fromLTRB(Space.md, Space.sm, Space.md, Space.md),
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Expanded(child: Text(c.title, maxLines: compact ? 1 : 2, overflow: TextOverflow.ellipsis, style: t.titleMedium)),
                  const SizedBox(width: Space.xs),
                  Padding(padding: const EdgeInsets.only(top: 2), child: Stars(rating: c.rating, count: compact ? null : c.ratingCount, size: 14)),
                ]),
                const SizedBox(height: 2),
                Row(children: [
                  Flexible(child: Text(c.vendorName, maxLines: 1, overflow: TextOverflow.ellipsis, style: t.bodyMedium?.copyWith(color: tk.muted))),
                  if (c.verified) Padding(padding: const EdgeInsets.only(left: 4), child: Icon(Icons.verified_rounded, size: 15, color: tk.info, semanticLabel: 'Verified')),
                ]),
                if (!compact && c.place.isNotEmpty) ...[
                  const SizedBox(height: Space.xxs),
                  Row(children: [
                    Icon(Icons.place_outlined, size: 15, color: tk.muted),
                    const SizedBox(width: 2),
                    Flexible(child: Text('${c.place}${c.distanceKm != null ? ' · ${c.distanceKm} km' : ''}', maxLines: 1, overflow: TextOverflow.ellipsis, style: t.bodySmall)),
                  ]),
                ],
                if (!compact && c.chips.isNotEmpty) ...[
                  const SizedBox(height: Space.xs),
                  Wrap(spacing: 6, runSpacing: 6, children: [
                    for (final chip in c.chips.take(3))
                      Container(
                        padding: const EdgeInsets.symmetric(horizontal: Space.xs, vertical: 3),
                        decoration: BoxDecoration(color: tk.neutralSoft, borderRadius: BorderRadius.circular(Radii.sm)),
                        child: Text(chip, style: t.labelMedium?.copyWith(color: context.colors.onSurfaceVariant)),
                      ),
                  ]),
                ],
                const SizedBox(height: Space.sm),
                if (c.priceFrom != null && c.priceFrom!.amountMinor > 0)
                  Text.rich(TextSpan(children: [
                    TextSpan(text: 'from ', style: t.bodySmall),
                    TextSpan(text: c.priceFrom!.formatted, style: t.titleMedium?.copyWith(fontWeight: FontWeight.w800, color: context.colors.primary, fontFeatures: tabular)),
                  ]))
                else
                  Text('Price on request', style: t.bodyMedium?.copyWith(color: tk.muted)),
              ]),
            ),
          ]),
        ),
      ),
    );
  }
}

/// Small frosted pill that sits on top of photos.
class PhotoPill extends StatelessWidget {
  const PhotoPill({super.key, required this.label, this.icon, this.iconColor, this.dot});
  final String label;
  final IconData? icon;
  final Color? iconColor;

  /// Coloured status dot instead of an icon.
  final Color? dot;

  @override
  Widget build(BuildContext context) => Container(
        padding: const EdgeInsets.fromLTRB(8, 4, 10, 4),
        decoration: BoxDecoration(color: Colors.black.withValues(alpha: .55), borderRadius: BorderRadius.circular(Radii.pill)),
        child: Row(mainAxisSize: MainAxisSize.min, children: [
          if (dot != null) Container(width: 7, height: 7, decoration: BoxDecoration(shape: BoxShape.circle, color: dot)),
          if (icon != null) Icon(icon, size: 13, color: iconColor ?? Colors.white),
          if (dot != null || icon != null) const SizedBox(width: 5),
          Flexible(child: Text(label, maxLines: 1, overflow: TextOverflow.ellipsis, style: const TextStyle(color: Colors.white, fontWeight: FontWeight.w600, fontSize: 12, height: 1.2))),
        ]),
      );
}

class AvailabilityBadge extends StatelessWidget {
  const AvailabilityBadge(this.status, {super.key});
  final String status;
  @override
  Widget build(BuildContext context) {
    // Light variants: these always sit on a dark frosted pill over a photo.
    final (label, color) = switch (status) {
      'AVAILABLE' => ('Available', const Color(0xFF6CC495)),
      'LIMITED' => ('Few left', Palette.marigoldLight),
      'ON_REQUEST' => ('On request', const Color(0xFFA8C6F0)),
      _ => ('Not available', const Color(0xFFF08A76)),
    };
    return PhotoPill(label: label, dot: color);
  }
}

/// Card-shaped placeholders that mirror [ServiceCardView].
class ServiceCardSkeleton extends StatelessWidget {
  const ServiceCardSkeleton({super.key, this.count = 2, this.compact = false});
  final int count;
  final bool compact;

  Widget _one(BuildContext context) => Container(
        clipBehavior: Clip.antiAlias,
        decoration: BoxDecoration(borderRadius: Radii.rCard, border: Border.all(color: context.tokens.hairline)),
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          AspectRatio(aspectRatio: compact ? 16 / 10 : 16 / 9, child: Container(color: context.tokens.skeleton)),
          const Padding(
            padding: EdgeInsets.all(Space.md),
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Bone(width: 170, height: 15),
              SizedBox(height: 8),
              Bone(width: 110, height: 11),
              SizedBox(height: 14),
              Bone(width: 84, height: 16),
            ]),
          ),
        ]),
      );

  @override
  Widget build(BuildContext context) => Shimmer(
        child: Column(mainAxisSize: MainAxisSize.min, children: [
          for (var i = 0; i < count; i++) Padding(padding: EdgeInsets.only(bottom: i == count - 1 ? 0 : Space.md), child: _one(context)),
        ]),
      );
}

/// Heart toggle with optimistic UI; reverts and explains on failure. Pops with a spring when saved.
class FavouriteButton extends ConsumerStatefulWidget {
  const FavouriteButton({super.key, required this.serviceId, required this.active, this.onSurface = false});
  final String serviceId;
  final bool active;
  final bool onSurface;
  @override
  ConsumerState<FavouriteButton> createState() => _FavouriteButtonState();
}

class _FavouriteButtonState extends ConsumerState<FavouriteButton> {
  bool? _optimistic;
  bool _busy = false;

  @override
  Widget build(BuildContext context) {
    final on = _optimistic ?? widget.active;
    final tk = context.tokens;
    return IconButton(
      tooltip: on ? 'Remove from saved' : 'Save',
      style: IconButton.styleFrom(backgroundColor: widget.onSurface ? null : Colors.black.withValues(alpha: .38), shape: const CircleBorder()),
      icon: TweenAnimationBuilder<double>(
        key: ValueKey(on),
        tween: Tween(begin: on && !Motion.reduced(context) ? .5 : 1, end: 1),
        duration: Motion.of(context, const Duration(milliseconds: 520)),
        curve: Curves.elasticOut,
        builder: (_, v, child) => Transform.scale(scale: v, child: child),
        child: Icon(on ? Icons.favorite_rounded : Icons.favorite_border_rounded, color: on ? tk.celebrate : (widget.onSurface ? context.colors.onSurface : Colors.white)),
      ),
      onPressed: _busy
          ? null
          : () async {
              setState(() {
                _busy = true;
                _optimistic = !on;
              });
              final ok = await runAction(context, () => ref.read(discoveryRepositoryProvider).setFavourite(widget.serviceId, !on));
              if (!mounted) return;
              if (ok) ref.invalidate(favouritesProvider);
              setState(() {
                _busy = false;
                _optimistic = ok ? !on : null;
              });
            },
    );
  }
}
