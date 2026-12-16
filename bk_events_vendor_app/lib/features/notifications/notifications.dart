import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../core/format.dart';
import '../../core/providers.dart';
import '../../core/push.dart';
import '../../core/widgets/common.dart';
import '../chat/chat_repository.dart';

class InboxItem {
  InboxItem.fromJson(Map<String, dynamic> j)
      : id = j['id'] as String,
        event = j['event'] as String? ?? '',
        title = j['title'] as String? ?? '',
        body = j['body'] as String? ?? '',
        data = (j['data'] as Map?)?.cast<String, dynamic>() ?? const {},
        read = j['read'] as bool? ?? false,
        at = parseTime(j['at'])!;
  final String id, event, title, body;
  final Map<String, dynamic> data;
  final bool read;
  final DateTime at;

  /// Screen that opens on tap (booking, chat, RFQ, listing, review, plan, or the link BK Events added).
  String? get route => notificationRoute(data);

  /// Optional picture on notifications written by BK Events.
  String? get imageUrl => data['image_url'] is String ? data['image_url'] as String : null;
}

final unreadNotificationsProvider = FutureProvider.autoDispose<int>((ref) async {
  ref.watch(sessionProvider.select((s) => s.signedIn));
  final live = ref.watch(chatSocketProvider).inboxEvents.listen((_) => ref.invalidateSelf());
  ref.onDispose(live.cancel);
  final r = await ref.watch(apiProvider).get<Map<String, dynamic>>('/notifications/unread-count');
  return (r['unread'] as num? ?? 0).toInt();
});

/// Bell icon with unread badge.
class NotificationBell extends ConsumerWidget {
  const NotificationBell({super.key});
  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final n = ref.watch(unreadNotificationsProvider).value ?? 0;
    return IconButton.filledTonal(
      tooltip: n > 0 ? 'Notifications, $n unread' : 'Notifications',
      onPressed: () async {
        await context.push('/notifications');
        ref.invalidate(unreadNotificationsProvider);
      },
      style: IconButton.styleFrom(backgroundColor: context.colors.surfaceContainerHigh, minimumSize: const Size(48, 48)),
      icon: Badge(isLabelVisible: n > 0, label: Text(n > 99 ? '99+' : '$n'), child: Icon(n > 0 ? Icons.notifications_rounded : Icons.notifications_none_rounded)),
    );
  }
}

/// In-app inbox with cursor paging; tapping marks read and opens the linked screen.
class NotificationsScreen extends ConsumerStatefulWidget {
  const NotificationsScreen({super.key});
  @override
  ConsumerState<NotificationsScreen> createState() => _NotificationsScreenState();
}

class _NotificationsScreenState extends ConsumerState<NotificationsScreen> {
  final _items = <InboxItem>[];
  String? _next;
  bool _loading = true, _more = false;
  Object? _error;

  @override
  void initState() {
    super.initState();
    _load(reset: true);
  }

  Future<void> _load({bool reset = false}) async {
    setState(() => reset ? (_loading = true, _error = null) : _more = true);
    try {
      final r = await ref.read(apiProvider).get<Map<String, dynamic>>('/notifications', query: {'cursor': reset ? null : _next, 'limit': 20});
      if (!mounted) return;
      setState(() {
        if (reset) _items.clear();
        _items.addAll([for (final n in r['data'] as List) InboxItem.fromJson(n as Map<String, dynamic>)]);
        _next = (r['page'] as Map)['next_cursor'] as String?;
      });
    } catch (e) {
      if (mounted) setState(() => _error = e);
    } finally {
      if (mounted) setState(() => (_loading = false, _more = false));
    }
  }

  Future<void> _markRead([List<String>? ids]) async {
    try {
      await ref.read(apiProvider).post<dynamic>('/notifications/read', body: {'ids': ?ids});
      ref.invalidate(unreadNotificationsProvider);
    } catch (_) {/* not critical */}
  }

  @override
  Widget build(BuildContext context) {
    final anyUnread = _items.any((n) => !n.read);
    return Scaffold(
      appBar: AppBar(title: const Text('Notifications'), actions: [
        if (anyUnread)
          TextButton(
            onPressed: () async {
              await _markRead();
              _load(reset: true);
            },
            child: const Text('Mark all read'),
          ),
      ]),
      body: _loading
          ? const SkeletonView(kind: SkeletonKind.list, count: 7)
          : _error != null && _items.isEmpty
              ? ErrorPanel(error: _error!, onRetry: () => _load(reset: true))
              : RefreshIndicator(
                  onRefresh: () => _load(reset: true),
                  child: _items.isEmpty
                      ? ListView(children: const [SizedBox(height: 80), EmptyState(icon: Icons.notifications_off_outlined, title: 'All caught up', text: 'Booking, payout and message updates appear here.')])
                      : ListView.separated(
                          itemCount: _items.length + (_next != null ? 1 : 0),
                          padding: const EdgeInsets.symmetric(vertical: Space.xs),
                          separatorBuilder: (_, _) => const Divider(height: 1, indent: 72),
                          itemBuilder: (_, i) {
                            if (i == _items.length) return _more ? const SkeletonView(kind: SkeletonKind.list, count: 1) : Center(child: TextButton(onPressed: _load, child: const Text('Load more')));
                            final n = _items[i];
                            final cs = context.colors;
                            return Reveal(
                              index: i,
                              child: AnimatedContainer(
                              duration: Motion.of(context, Motion.medium),
                              color: n.read ? Colors.transparent : cs.primaryContainer.withValues(alpha: (Theme.of(context).brightness == Brightness.dark) ? .18 : .32),
                              child: ListTile(
                              contentPadding: const EdgeInsets.symmetric(horizontal: Space.gutter, vertical: 4),
                              leading: IconTile(_icon(n.event), tone: n.read ? Tone.neutral : _tone(n.event)),
                              title: Row(children: [
                                Expanded(child: Text(n.title, style: n.read ? context.text.bodyLarge : context.text.titleSmall)),
                                if (!n.read) Container(width: 8, height: 8, decoration: BoxDecoration(shape: BoxShape.circle, color: cs.primary)),
                              ]),
                              subtitle: n.imageUrl == null
                                  ? Text('${n.body}\n${fmtDateTime(n.at)}')
                                  : Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                                      Text(n.body),
                                      Padding(padding: const EdgeInsets.symmetric(vertical: Space.xs), child: ClipRRect(borderRadius: Radii.rControl, child: AspectRatio(aspectRatio: 2, child: Image.network(n.imageUrl!, fit: BoxFit.cover, errorBuilder: (_, _, _) => const SizedBox.shrink())))),
                                      Text(fmtDateTime(n.at)),
                                    ]),
                              isThreeLine: true,
                              onTap: () async {
                                if (!n.read) {
                                  _markRead([n.id]);
                                  setState(() => _items[i] = InboxItem.fromJson({'id': n.id, 'event': n.event, 'title': n.title, 'body': n.body, 'data': n.data, 'read': true, 'at': n.at.toIso8601String()}));
                                }
                                if (n.route != null) context.push(n.route!);
                              },
                            ),
                            ),
                            );
                          },
                        ),
                ),
    );
  }

  Tone _tone(String event) => event.startsWith('payment') || event.startsWith('refund')
      ? Tone.success
      : event.startsWith('ticket') || event.startsWith('dispute')
          ? Tone.waiting
          : Tone.brand;

  IconData _icon(String event) => event == 'campaign'
      ? Icons.campaign_outlined
      : event.startsWith('payment') || event.startsWith('refund')
      ? Icons.currency_rupee_rounded
      : event.startsWith('chat')
          ? Icons.forum_outlined
          : event.startsWith('rfq')
              ? Icons.request_quote_outlined
              : event.startsWith('ticket') || event.startsWith('dispute')
                  ? Icons.support_agent_rounded
                  : Icons.event_available_rounded;
}
