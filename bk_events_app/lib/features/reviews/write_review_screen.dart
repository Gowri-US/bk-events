import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../core/api/media_upload.dart';
import '../../core/providers.dart';
import '../../core/widgets/common.dart';
import '../bookings/bookings_repository.dart';

/// C19: review a completed booking (once, within the window the server enforces). Up to 5 photos.
class WriteReviewScreen extends ConsumerStatefulWidget {
  const WriteReviewScreen({super.key, required this.bookingId, this.title});
  final String bookingId;
  final String? title;
  @override
  ConsumerState<WriteReviewScreen> createState() => _WriteReviewScreenState();
}

class _WriteReviewScreenState extends ConsumerState<WriteReviewScreen> {
  static const _subs = {'quality': 'Quality', 'value': 'Value for money', 'punctuality': 'Punctuality', 'communication': 'Communication'};
  int _rating = 0;
  final _sub = <String, int>{};
  final _title = TextEditingController();
  final _body = TextEditingController();
  final _photos = <({String id, String? url})>[];
  bool _busy = false, _uploading = false;

  @override
  void dispose() {
    _title.dispose();
    _body.dispose();
    super.dispose();
  }

  Future<void> _addPhoto() async {
    PickedFile? f;
    if (!await runAction(context, () async => f = await pickFile(imagesOnly: true)) || f == null || !mounted) return;
    setState(() => _uploading = true);
    await runAction(context, () async {
      final m = await uploadMedia(ref.read(apiProvider), MediaPurpose.reviewImage, f!);
      setState(() => _photos.add(m));
    });
    if (mounted) setState(() => _uploading = false);
  }

  Future<void> _submit() async {
    setState(() => _busy = true);
    final ok = await runAction(context, () => ref.read(apiProvider).post<dynamic>('/bookings/${widget.bookingId}/review', body: {
          'rating': _rating,
          if (_sub.isNotEmpty) 'sub_ratings': _sub,
          if (_title.text.trim().isNotEmpty) 'title': _title.text.trim(),
          if (_body.text.trim().isNotEmpty) 'body': _body.text.trim(),
          if (_photos.isNotEmpty) 'media_ids': [for (final p in _photos) p.id],
        }), success: 'Thanks for your review!');
    if (!mounted) return;
    setState(() => _busy = false);
    if (ok) {
      ref.invalidate(bookingDetailProvider(widget.bookingId));
      context.pop();
    }
  }

  Widget _stars(int value, ValueChanged<int> onTap, {double size = 36, String label = 'Rating'}) => Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          for (var i = 1; i <= 5; i++)
            IconButton(
              tooltip: '$label $i of 5',
              iconSize: size,
              visualDensity: VisualDensity.compact,
              onPressed: () => onTap(i),
              icon: AnimatedScale(
                scale: i <= value ? 1 : .86,
                duration: Motion.of(context, Motion.medium + Motion.stagger * i),
                curve: Motion.spring,
                child: Icon(i <= value ? Icons.star_rounded : Icons.star_outline_rounded, color: i <= value ? context.tokens.star : context.tokens.muted.withValues(alpha: .5)),
              ),
            ),
        ],
      );

  static const _moods = ['', 'Poor', 'Fair', 'Good', 'Great', 'Excellent'];

  @override
  Widget build(BuildContext context) {
    final t = context.text;
    final tk = context.tokens;
    return Scaffold(
      appBar: AppBar(title: const Text('Write a review')),
      body: ListView(padding: const EdgeInsets.all(Space.gutter), children: [
        Reveal(
          child: Card(
            child: Padding(
              padding: const EdgeInsets.fromLTRB(Space.md, Space.lg, Space.md, Space.md),
              child: Column(children: [
                if (widget.title != null) Text(widget.title!, textAlign: TextAlign.center, style: t.titleMedium),
                const SizedBox(height: Space.xxs),
                Text('How was it overall?', style: t.bodyMedium?.copyWith(color: tk.muted)),
                const SizedBox(height: Space.xs),
                FittedBox(fit: BoxFit.scaleDown, child: _stars(_rating, (v) => setState(() => _rating = v), size: 40)),
                FadeSwitch(
                  alignment: Alignment.center,
                  child: Text(_rating == 0 ? 'Tap a star' : _moods[_rating], key: ValueKey(_rating), style: t.titleSmall?.copyWith(color: _rating == 0 ? tk.muted : context.colors.primary)),
                ),
              ]),
            ),
          ),
        ),
        const SizedBox(height: Space.sm),
        Reveal(
          index: 1,
          child: Card(
            child: Padding(
              padding: const EdgeInsets.symmetric(horizontal: Space.md, vertical: Space.xs),
              child: Column(children: [
                for (final e in _subs.entries)
                  Row(children: [
                    Expanded(child: Text(e.value, style: t.bodyMedium)),
                    _stars(_sub[e.key] ?? 0, (v) => setState(() => _sub[e.key] = v), size: 22, label: e.value),
                  ]),
              ]),
            ),
          ),
        ),
        const SizedBox(height: Space.lg),
        TextField(controller: _title, maxLength: 120, decoration: const InputDecoration(labelText: 'Headline (optional)')),
        const SizedBox(height: Space.xs),
        TextField(controller: _body, maxLength: 2000, minLines: 3, maxLines: 8, decoration: const InputDecoration(labelText: 'Tell others about your experience', alignLabelWithHint: true)),
        const SizedBox(height: Space.sm),
        Text('Photos', style: t.titleSmall),
        const SizedBox(height: Space.xs),
        Wrap(spacing: Space.xs, runSpacing: Space.xs, children: [
          for (final p in _photos)
            Stack(clipBehavior: Clip.none, children: [
              FadeIn(child: SizedBox(width: 76, height: 76, child: NetImage(p.url, radius: Radii.control))),
              Positioned(
                right: -10,
                top: -10,
                child: IconButton(
                  tooltip: 'Remove photo',
                  style: IconButton.styleFrom(backgroundColor: Colors.black.withValues(alpha: .55), foregroundColor: Colors.white, minimumSize: const Size(28, 28), padding: EdgeInsets.zero),
                  icon: const Icon(Icons.close_rounded, size: 16),
                  onPressed: () => setState(() => _photos.remove(p)),
                ),
              ),
            ]),
          if (_photos.length < 5)
            PressScale(
              child: InkWell(
                borderRadius: Radii.rControl,
                onTap: _uploading ? null : _addPhoto,
                child: Container(
                  width: 76,
                  height: 76,
                  decoration: BoxDecoration(borderRadius: Radii.rControl, border: Border.all(color: tk.hairline, width: 1.4), color: tk.neutralSoft),
                  child: _uploading
                      ? const Shimmer(child: Bone(width: 76, height: 76, radius: Radii.control))
                      : Column(mainAxisAlignment: MainAxisAlignment.center, children: [
                          Icon(Icons.add_a_photo_outlined, color: context.colors.primary),
                          const SizedBox(height: 4),
                          Text('Add photo', style: t.labelSmall),
                        ]),
                ),
              ),
            ),
        ]),
        const SizedBox(height: Space.xl),
        PrimaryButton(onPressed: _rating == 0 || _busy || _uploading ? null : _submit, busy: _busy, label: _busy ? 'Submitting…' : 'Submit review'),
      ]),
    );
  }
}
