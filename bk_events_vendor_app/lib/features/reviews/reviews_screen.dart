import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../core/api/api_client.dart';
import '../../core/format.dart';
import '../../core/providers.dart';
import '../../core/widgets/common.dart';
import '../profile/profile_repository.dart';

class VendorReview {
  VendorReview.fromJson(Map<String, dynamic> j)
      : id = j['id'] as String,
        rating = (j['rating'] as num).toInt(),
        subRatings = {for (final e in ((j['sub_ratings'] as Map?) ?? const {}).entries) e.key as String: (e.value as num).toInt()},
        title = j['title'] as String?,
        body = j['body'] as String?,
        status = j['status'] as String,
        service = j['service'] as String? ?? '',
        bookingCode = j['booking_code'] as String?,
        author = j['author'] as String? ?? 'Customer',
        reply = j['reply'] as String?,
        repliedAt = parseTime(j['replied_at']),
        at = parseTime(j['at'])!;
  final String id, status, service, author;
  final int rating;
  final Map<String, int> subRatings;
  final String? title, body, bookingCode, reply;
  final DateTime? repliedAt;
  final DateTime at;

  /// Replies stay editable for 7 days after the first reply (server rule).
  bool get canEditReply => repliedAt == null || DateTime.now().difference(repliedAt!).inDays < 7;
}

class ReviewPage {
  ReviewPage(this.items, this.next);
  final List<VendorReview> items;
  final String? next;
}

Future<ReviewPage> _fetch(ApiClient api, {required bool unreplied, String? cursor}) async {
  final r = await api.get<Map<String, dynamic>>('/vendor/reviews', query: {'unreplied': unreplied ? 'true' : null, 'cursor': cursor, 'limit': 20});
  return ReviewPage([for (final x in r['data'] as List) VendorReview.fromJson(x as Map<String, dynamic>)], (r['page'] as Map)['next_cursor'] as String?);
}

/// key: unreplied-only filter.
final reviewsProvider = FutureProvider.autoDispose.family<ReviewPage, bool>((ref, unreplied) {
  ref.watch(sessionProvider.select((s) => s.vendorId));
  return _fetch(ref.watch(apiProvider), unreplied: unreplied);
});

/// V16: rating summary, all / needs-reply tabs, reply (editable 7 days).
class ReviewsScreen extends ConsumerWidget {
  const ReviewsScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final profile = ref.watch(profileProvider).value;
    final rating = profile?.json['rating'] as Map?;
    return DefaultTabController(
      length: 2,
      child: Scaffold(
        appBar: AppBar(
          title: const Text('Reviews'),
          bottom: PreferredSize(
            preferredSize: Size.fromHeight(rating != null ? 112 : 56),
            child: Column(children: [
              if (rating != null)
                Padding(
                  padding: const EdgeInsets.fromLTRB(Space.gutter, 0, Space.gutter, Space.sm),
                  child: Row(children: [
                    Text((rating['avg'] as num).toStringAsFixed(1), style: context.text.headlineLarge?.copyWith(fontFeatures: tabular)),
                    const SizedBox(width: Space.sm),
                    Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                      Stars(rating: (rating['avg'] as num).round(), size: 20),
                      Text('${rating['count']} reviews', style: context.text.bodySmall),
                    ]),
                  ]),
                ),
              Padding(
                padding: const EdgeInsets.fromLTRB(Space.md, 0, Space.md, Space.xs),
                child: Container(
                  padding: const EdgeInsets.all(4),
                  decoration: BoxDecoration(color: context.colors.surfaceContainerHigh, borderRadius: BorderRadius.circular(Radii.pill)),
                  child: const TabBar(tabs: [Tab(height: 36, text: 'Needs reply'), Tab(height: 36, text: 'All')]),
                ),
              ),
            ]),
          ),
        ),
        body: const TabBarView(children: [_ReviewList(unreplied: true), _ReviewList(unreplied: false)]),
      ),
    );
  }
}

class Stars extends StatelessWidget {
  const Stars({super.key, required this.rating, this.size = 18});
  final int rating;
  final double size;
  @override
  Widget build(BuildContext context) => Semantics(
        container: true,
        label: '$rating out of 5 stars',
        child: ExcludeSemantics(
          child: Row(mainAxisSize: MainAxisSize.min, children: [
            for (var i = 1; i <= 5; i++) Icon(i <= rating ? Icons.star : Icons.star_border, size: size, color: context.tokens.waiting),
          ]),
        ),
      );
}

class _ReviewList extends ConsumerStatefulWidget {
  const _ReviewList({required this.unreplied});
  final bool unreplied;
  @override
  ConsumerState<_ReviewList> createState() => _ReviewListState();
}

class _ReviewListState extends ConsumerState<_ReviewList> with AutomaticKeepAliveClientMixin {
  final _more = <VendorReview>[];
  String? _cursor; // '' = no more
  bool _loading = false;

  @override
  bool get wantKeepAlive => true;

  Future<void> _refresh() async {
    setState(() {
      _more.clear();
      _cursor = null;
    });
    ref.invalidate(reviewsProvider(widget.unreplied));
    await ref.read(reviewsProvider(widget.unreplied).future);
  }

  @override
  Widget build(BuildContext context) {
    super.build(context);
    return AsyncView(
      value: ref.watch(reviewsProvider(widget.unreplied)),
      skeletonCount: 4,
      onRetry: _refresh,
      builder: (p) {
        final items = [...p.items, ..._more];
        final next = _cursor == null ? p.next : (_cursor!.isEmpty ? null : _cursor);
        return RefreshIndicator(
          onRefresh: _refresh,
          child: items.isEmpty
              ? ListView(children: [
                  const SizedBox(height: 80),
                  EmptyState(
                    icon: widget.unreplied ? Icons.mark_chat_read_outlined : Icons.rate_review_outlined,
                    title: widget.unreplied ? 'All caught up' : 'No reviews yet',
                    text: widget.unreplied ? 'Every review has a reply.' : 'Customers can review after a completed booking.',
                  ),
                ])
              : ListView.separated(
                  padding: const EdgeInsets.fromLTRB(Space.md, Space.sm, Space.md, Space.xl),
                  itemCount: items.length + (next != null ? 1 : 0),
                  separatorBuilder: (_, _) => const SizedBox(height: Space.sm),
                  itemBuilder: (_, i) {
                    if (i == items.length) {
                      return Center(
                        child: TextButton(
                          onPressed: _loading
                              ? null
                              : () async {
                                  setState(() => _loading = true);
                                  await runAction(context, () async {
                                    final page = await _fetch(ref.read(apiProvider), unreplied: widget.unreplied, cursor: next);
                                    setState(() {
                                      _more.addAll(page.items);
                                      _cursor = page.next ?? '';
                                    });
                                  });
                                  if (mounted) setState(() => _loading = false);
                                },
                          child: Text(_loading ? 'Loading…' : 'Load more'),
                        ),
                      );
                    }
                    return Reveal(index: i, child: ReviewCard(review: items[i], onReplied: _refresh));
                  },
                ),
        );
      },
    );
  }
}

class ReviewCard extends ConsumerWidget {
  const ReviewCard({super.key, required this.review, required this.onReplied});
  final VendorReview review;
  final Future<void> Function() onReplied;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final r = review;
    final t = context.text;
    final tk = context.tokens;
    return Card(
      child: Padding(
        padding: const EdgeInsets.fromLTRB(Space.md, Space.md, Space.md, Space.xs),
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Row(children: [
            InitialsAvatar(name: r.author, size: 40),
            const SizedBox(width: Space.sm),
            Expanded(
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Text(r.author, style: t.titleSmall),
                Text(fmtDate(r.at), style: t.bodySmall?.copyWith(fontFeatures: tabular)),
              ]),
            ),
            if (r.status != 'PUBLISHED') StatusChip(r.status),
          ]),
          const SizedBox(height: Space.sm),
          Row(children: [
            Stars(rating: r.rating),
            const SizedBox(width: Space.xs),
            Expanded(child: Text('${r.service}${r.bookingCode != null ? '  ${r.bookingCode}' : ''}', style: t.bodySmall, maxLines: 1, overflow: TextOverflow.ellipsis)),
          ]),
          if (r.title != null && r.title!.isNotEmpty) Padding(padding: const EdgeInsets.only(top: Space.xs), child: Text(r.title!, style: t.titleSmall)),
          if (r.body != null && r.body!.isNotEmpty) Padding(padding: const EdgeInsets.only(top: Space.xxs), child: Text(r.body!, style: t.bodyMedium)),
          if (r.subRatings.isNotEmpty)
            Padding(
              padding: const EdgeInsets.only(top: Space.sm),
              child: Wrap(spacing: Space.xs, runSpacing: Space.xs, children: [
                for (final e in r.subRatings.entries)
                  Container(
                    padding: const EdgeInsets.symmetric(horizontal: Space.xs, vertical: 3),
                    decoration: BoxDecoration(color: tk.neutralSoft, borderRadius: Radii.rSm),
                    child: Text('${humanize(e.key)} ${e.value}/5', style: t.labelMedium?.copyWith(fontFeatures: tabular)),
                  ),
              ]),
            ),
          const SizedBox(height: Space.sm),
          if (r.reply != null)
            Container(
              width: double.infinity,
              padding: const EdgeInsets.fromLTRB(Space.sm, Space.xs, Space.sm, Space.sm),
              decoration: BoxDecoration(
                color: context.colors.primaryContainer.withValues(alpha: .35),
                borderRadius: Radii.rControl,
                border: Border(left: BorderSide(color: context.colors.primary, width: 3)),
              ),
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Text('Your reply', style: t.labelSmall?.copyWith(color: context.colors.primary)),
                const SizedBox(height: 2),
                Text(r.reply!, style: t.bodyMedium),
              ]),
            ),
          if (r.canEditReply)
            Align(
              alignment: Alignment.centerRight,
              child: TextButton.icon(
                icon: Icon(r.reply == null ? Icons.reply : Icons.edit_outlined, size: 18),
                label: Text(r.reply == null ? 'Reply' : 'Edit reply'),
                onPressed: () => _reply(context, ref),
              ),
            )
          else
            const SizedBox(height: Space.xs),
        ]),
      ),
    );
  }

  Future<void> _reply(BuildContext context, WidgetRef ref) async {
    final ctl = TextEditingController(text: review.reply ?? '');
    final ok = await showModalBottomSheet<bool>(
      context: context,
      isScrollControlled: true,
      builder: (c) => StatefulBuilder(
        builder: (c, set) => Padding(
          padding: EdgeInsets.fromLTRB(Space.gutter, 0, Space.gutter, Space.lg + MediaQuery.of(c).viewInsets.bottom),
          child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.stretch, children: [
            Text('Public reply', style: c.text.titleLarge),
            const SizedBox(height: Space.xxs),
            Text('Everyone who views your listing sees this. Thank the customer and address any concern politely. You can edit it for 7 days.', style: c.text.bodySmall),
            const SizedBox(height: 12),
            TextField(controller: ctl, autofocus: true, maxLines: 5, maxLength: 1000, decoration: const InputDecoration(hintText: 'Thank you for choosing us…'), onChanged: (_) => set(() {})),
            PressScale(child: FilledButton(onPressed: ctl.text.trim().length < 2 ? null : () => Navigator.pop(c, true), child: const Text('Post reply'))),
          ]),
        ),
      ),
    );
    final text = ctl.text.trim();
    ctl.dispose();
    if (ok == true && context.mounted) {
      final done = await runAction(context, () => ref.read(apiProvider).post<dynamic>('/vendor/reviews/${review.id}/reply', body: {'reply': text}), success: 'Reply posted');
      if (done) await onReplied();
    }
  }
}
