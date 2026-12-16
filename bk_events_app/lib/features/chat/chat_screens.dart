import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:intl/intl.dart';

import '../../core/api/api_exception.dart';
import '../../core/api/media_upload.dart';
import '../../core/format.dart';
import '../../core/providers.dart';
import '../../core/widgets/common.dart';
import 'chat_repository.dart';

/// C22: conversations with vendors, newest first, unread counts.
class ConversationsScreen extends ConsumerWidget {
  const ConversationsScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final list = ref.watch(conversationsProvider);
    return Scaffold(
      appBar: AppBar(title: const Text('Messages')),
      body: RefreshIndicator(
        onRefresh: () async {
          ref.invalidate(conversationsProvider);
          await ref.read(conversationsProvider.future);
        },
        child: AsyncView(
          value: list,
          onRetry: () => ref.invalidate(conversationsProvider),
          skeleton: SkeletonKind.list,
          skeletonCount: 7,
          builder: (items) => items.isEmpty
              ? ListView(children: const [SizedBox(height: 80), EmptyState(icon: Icons.forum_outlined, title: 'No messages yet', message: 'Message a vendor from any service page.')])
              : ListView.separated(
                  padding: const EdgeInsets.symmetric(vertical: Space.xs),
                  itemCount: items.length,
                  separatorBuilder: (_, _) => const Divider(height: 1, indent: 76),
                  itemBuilder: (_, i) {
                    final c = items[i];
                    final t = context.text;
                    final unread = c.unread > 0;
                    return Reveal(
                      index: i,
                      child: ListTile(
                        contentPadding: const EdgeInsets.symmetric(horizontal: Space.gutter, vertical: 2),
                        leading: InitialsAvatar(name: c.name, size: 46),
                        title: Text(c.name, maxLines: 1, overflow: TextOverflow.ellipsis, style: unread ? t.titleSmall?.copyWith(fontWeight: FontWeight.w800) : t.titleSmall),
                        subtitle: Text('${c.lastFromMe ? 'You: ' : ''}${c.preview ?? ''}',
                            maxLines: 1, overflow: TextOverflow.ellipsis, style: unread ? t.bodyMedium?.copyWith(color: context.colors.onSurface, fontWeight: FontWeight.w600) : t.bodySmall),
                        trailing: Column(mainAxisAlignment: MainAxisAlignment.center, crossAxisAlignment: CrossAxisAlignment.end, children: [
                          Text(_when(c.lastAt), style: t.bodySmall?.copyWith(color: unread ? context.colors.primary : null, fontFeatures: tabular)),
                          const SizedBox(height: 4),
                          if (unread)
                            Container(
                              constraints: const BoxConstraints(minWidth: 20),
                              padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 2),
                              decoration: BoxDecoration(color: context.colors.primary, borderRadius: BorderRadius.circular(Radii.pill)),
                              child: Text('${c.unread}', textAlign: TextAlign.center, style: t.labelSmall?.copyWith(color: context.colors.onPrimary, fontFeatures: tabular)),
                            ),
                        ]),
                        onTap: () => context.push('/chats/${c.id}?name=${Uri.encodeComponent(c.name)}'),
                      ),
                    );
                  },
                ),
        ),
      ),
    );
  }
}

String _when(DateTime? t) {
  if (t == null) return '';
  final ist = toIst(t), now = toIst(DateTime.now());
  if (ist.year == now.year && ist.month == now.month && ist.day == now.day) return DateFormat('h:mm a').format(ist);
  return DateFormat('d MMM').format(ist);
}

/// One conversation: paged history (newest at the bottom), live updates, text + photo, read receipts.
class ChatThreadScreen extends ConsumerStatefulWidget {
  const ChatThreadScreen({super.key, required this.id, this.name});
  final String id;
  final String? name;
  @override
  ConsumerState<ChatThreadScreen> createState() => _ChatThreadScreenState();
}

class _ChatThreadScreenState extends ConsumerState<ChatThreadScreen> {
  final _messages = <ChatMessage>[]; // newest first (ListView is reversed)
  final _input = TextEditingController();
  String? _before;
  bool _hasMore = true, _loading = false, _sending = false, _otherTyping = false;
  Object? _error;
  StreamSubscription<ChatEvent>? _sub;
  Timer? _typingOff;
  DateTime _lastTypingSent = DateTime(2000);

  @override
  void initState() {
    super.initState();
    _load();
    _sub = ref.read(chatSocketProvider).events.where((e) => e.conversationId == widget.id).listen(_onEvent);
  }

  @override
  void dispose() {
    _sub?.cancel();
    _typingOff?.cancel();
    _input.dispose();
    super.dispose();
  }

  void _onEvent(ChatEvent e) {
    if (!mounted) return;
    switch (e.type) {
      case 'message:new':
        final m = ChatMessage.fromJson(e.data);
        if (_messages.any((x) => x.id == m.id)) return;
        setState(() {
          _messages.insert(0, m);
          _otherTyping = false;
        });
        if (!m.fromMe) _markRead();
      case 'message:read':
        if (e.data['by'] == 'vendor') _refreshLatest(); // our own read receipts need no refresh
      case 'typing':
        if (e.data['from'] == 'vendor') {
          setState(() => _otherTyping = true);
          _typingOff?.cancel();
          _typingOff = Timer(const Duration(seconds: 4), () => mounted ? setState(() => _otherTyping = false) : null);
        }
    }
  }

  Future<void> _load() async {
    if (_loading || !_hasMore) return;
    setState(() => _loading = true);
    try {
      final page = await ref.read(chatRepositoryProvider).messages(widget.id, before: _before);
      setState(() {
        _messages.addAll(page.items.where((m) => !_messages.any((x) => x.id == m.id)));
        _before = page.before;
        _hasMore = page.before != null;
        _error = null;
      });
      if (page.items.any((m) => !m.fromMe && m.readAt == null)) _markRead();
    } catch (e) {
      setState(() => _error = e);
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  /// Re-fetch the newest page (e.g. to pick up read receipts).
  Future<void> _refreshLatest() async {
    try {
      final page = await ref.read(chatRepositoryProvider).messages(widget.id);
      if (!mounted) return;
      final byId = {for (final m in page.items) m.id: m};
      setState(() {
        for (var i = 0; i < _messages.length; i++) {
          final fresh = byId[_messages[i].id];
          if (fresh != null) _messages[i] = fresh;
        }
      });
    } catch (_) {/* best effort */}
  }

  Future<void> _markRead() async {
    try {
      await ref.read(chatRepositoryProvider).markRead(widget.id);
      ref.invalidate(conversationsProvider);
    } catch (_) {/* not critical */}
  }

  Future<void> _sendText() async {
    final text = _input.text.trim();
    if (text.isEmpty || _sending) return;
    setState(() => _sending = true);
    try {
      final m = await ref.read(chatRepositoryProvider).sendText(widget.id, text);
      _input.clear();
      setState(() {
        if (!_messages.any((x) => x.id == m.id)) _messages.insert(0, m);
      });
      if (m.masked && mounted) {
        ScaffoldMessenger.of(context).showSnackBar(const SnackBar(content: Text('Phone numbers and links are hidden until the booking is confirmed.')));
      }
    } catch (e) {
      if (mounted) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(ApiException.from(e).toString())));
    } finally {
      if (mounted) setState(() => _sending = false);
    }
  }

  Future<void> _sendPhoto() async {
    PickedFile? f;
    try {
      f = await pickFile(imagesOnly: true);
    } catch (e) {
      if (mounted) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(ApiException.from(e).message)));
      return;
    }
    if (f == null || !mounted) return;
    setState(() => _sending = true);
    final api = ref.read(apiProvider);
    final repo = ref.read(chatRepositoryProvider);
    final file = f;
    await runAction(context, () async {
      final mediaId = (await uploadMedia(api, MediaPurpose.chatImage, file)).id;
      final m = await repo.sendImage(widget.id, mediaId);
      setState(() {
        if (!_messages.any((x) => x.id == m.id)) _messages.insert(0, m);
      });
    });
    if (mounted) setState(() => _sending = false);
  }

  void _onTyping(String _) {
    setState(() {});
    if (DateTime.now().difference(_lastTypingSent) > const Duration(seconds: 3)) {
      _lastTypingSent = DateTime.now();
      ref.read(chatSocketProvider).typing(widget.id);
    }
  }

  @override
  Widget build(BuildContext context) {
    final cs = Theme.of(context).colorScheme;
    final tk = context.tokens;
    return Scaffold(
      appBar: AppBar(
        titleSpacing: 0,
        title: Row(children: [
          InitialsAvatar(name: widget.name ?? 'Vendor', size: 36),
          const SizedBox(width: Space.sm),
          Expanded(
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, mainAxisSize: MainAxisSize.min, children: [
              Text(widget.name ?? 'Vendor', maxLines: 1, overflow: TextOverflow.ellipsis),
              Collapse(
                show: _otherTyping,
                child: Row(children: [
                  Text('typing', style: Theme.of(context).textTheme.bodySmall?.copyWith(color: cs.primary)),
                  const SizedBox(width: 4),
                  _TypingDots(color: cs.primary),
                ]),
              ),
            ]),
          ),
        ]),
      ),
      body: Column(children: [
        Expanded(
          child: _error != null && _messages.isEmpty
              ? ErrorPanel(error: _error!, onRetry: _load)
              : _messages.isEmpty && _loading
              ? const SkeletonView(kind: SkeletonKind.list, count: 5)
              : NotificationListener<ScrollNotification>(
                  onNotification: (n) {
                    if (n.metrics.extentAfter < 200) _load();
                    return false;
                  },
                  child: ListView.builder(
                    reverse: true,
                    padding: const EdgeInsets.fromLTRB(Space.sm, Space.sm, Space.sm, Space.xs),
                    itemCount: _messages.length + (_hasMore ? 1 : 0),
                    itemBuilder: (_, i) {
                      if (i == _messages.length) return const Padding(padding: EdgeInsets.all(Space.md), child: Center(child: SizedBox(width: 28, height: 28, child: PulseDot(color: Palette.peacockLight, size: 10))));
                      final m = _messages[i];
                      final older = i + 1 < _messages.length ? _messages[i + 1] : null;
                      final newDay = older == null || ymd(toIst(older.at)) != ymd(toIst(m.at));
                      return Column(children: [
                        if (newDay)
                          Padding(
                            padding: const EdgeInsets.symmetric(vertical: Space.sm),
                            child: Container(
                              padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 3),
                              decoration: BoxDecoration(color: tk.neutralSoft, borderRadius: BorderRadius.circular(Radii.pill)),
                              child: Text(fmtDay(m.at), style: Theme.of(context).textTheme.labelSmall),
                            ),
                          ),
                        _BubbleIn(key: ValueKey(m.id), mine: m.fromMe, child: _Bubble(m: m, showRead: i == 0 && m.fromMe)),
                      ]);
                    },
                  ),
                ),
        ),
        DecoratedBox(
          decoration: BoxDecoration(color: tk.card, border: Border(top: BorderSide(color: tk.hairline))),
          child: SafeArea(
          top: false,
          child: Padding(
            padding: const EdgeInsets.fromLTRB(Space.xxs, Space.xs, Space.xs, Space.xs),
            child: Row(crossAxisAlignment: CrossAxisAlignment.end, children: [
              IconButton(tooltip: 'Send photo', onPressed: _sending ? null : _sendPhoto, icon: const Icon(Icons.add_photo_alternate_outlined)),
              Expanded(
                child: TextField(
                  controller: _input,
                  minLines: 1,
                  maxLines: 5,
                  maxLength: 2000,
                  textCapitalization: TextCapitalization.sentences,
                  decoration: InputDecoration(
                    hintText: 'Message',
                    counterText: '',
                    isDense: true,
                    contentPadding: const EdgeInsets.symmetric(horizontal: Space.md, vertical: 12),
                    fillColor: tk.neutralSoft,
                    border: OutlineInputBorder(borderRadius: BorderRadius.circular(22), borderSide: BorderSide.none),
                    enabledBorder: OutlineInputBorder(borderRadius: BorderRadius.circular(22), borderSide: BorderSide.none),
                    focusedBorder: OutlineInputBorder(borderRadius: BorderRadius.circular(22), borderSide: BorderSide(color: cs.primary, width: 1.4)),
                  ),
                  onChanged: _onTyping,
                ),
              ),
              const SizedBox(width: Space.xxs),
              AnimatedScale(
                scale: _input.text.trim().isEmpty && !_sending ? .86 : 1,
                duration: Motion.of(context, Motion.short),
                curve: Motion.spring,
                child: IconButton.filled(
                  tooltip: 'Send',
                  style: IconButton.styleFrom(shape: const CircleBorder(), minimumSize: const Size(46, 46)),
                  onPressed: _sending || _input.text.trim().isEmpty ? null : _sendText,
                  icon: _sending ? SizedBox(width: 18, height: 18, child: CircularProgressIndicator(strokeWidth: 2, color: cs.onPrimary)) : const Icon(Icons.send_rounded),
                ),
              ),
            ]),
          ),
        ),
        ),
      ]),
    );
  }
}

class _Bubble extends StatelessWidget {
  const _Bubble({required this.m, required this.showRead});
  final ChatMessage m;
  final bool showRead;

  @override
  Widget build(BuildContext context) {
    final cs = Theme.of(context).colorScheme;
    final tk = context.tokens;
    final mine = m.fromMe;
    final fg = mine ? cs.onPrimary : cs.onSurface;
    Widget content;
    switch (m.kind) {
      case 'IMAGE':
        content = m.imageUrl == null
            ? Text('Photo', style: TextStyle(color: fg))
            : ClipRRect(
                borderRadius: BorderRadius.circular(Radii.control),
                child: Image.network(m.imageUrl!, width: 220, fit: BoxFit.cover, errorBuilder: (_, _, _) => Text('Photo unavailable', style: TextStyle(color: fg))),
              );
      case 'BOOKING_CARD':
        final p = m.payload ?? const {};
        content = InkWell(
          onTap: p['booking_id'] == null ? null : () => context.push('/booking/${p['booking_id']}'),
          child: Row(mainAxisSize: MainAxisSize.min, children: [
            Icon(Icons.event_note_rounded, color: fg),
            const SizedBox(width: 6),
            Flexible(child: Text('Booking ${p['code'] ?? ''} · ${humanize(p['status'] as String?)}', style: TextStyle(color: fg, fontWeight: FontWeight.w600))),
          ]),
        );
      default:
        content = Text(m.body ?? '', style: TextStyle(color: fg));
    }
    return Align(
      alignment: mine ? Alignment.centerRight : Alignment.centerLeft,
      child: Container(
        constraints: BoxConstraints(maxWidth: MediaQuery.of(context).size.width * .78),
        margin: const EdgeInsets.symmetric(vertical: 3),
        padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 9),
        decoration: BoxDecoration(
          color: mine ? cs.primary : tk.card,
          border: mine ? null : Border.all(color: tk.hairline),
          borderRadius: BorderRadius.only(
            topLeft: const Radius.circular(Radii.card),
            topRight: const Radius.circular(Radii.card),
            bottomLeft: Radius.circular(mine ? Radii.card : 5),
            bottomRight: Radius.circular(mine ? 5 : Radii.card),
          ),
        ),
        child: Column(crossAxisAlignment: CrossAxisAlignment.end, children: [
          content,
          const SizedBox(height: 2),
          Row(mainAxisSize: MainAxisSize.min, children: [
            if (m.masked) Padding(padding: const EdgeInsets.only(right: 4), child: Icon(Icons.visibility_off, size: 12, color: fg.withValues(alpha: .7))),
            Text(fmtTime(m.at), style: TextStyle(fontSize: 11, color: fg.withValues(alpha: .7))),
            if (showRead) ...[
              const SizedBox(width: 4),
              Icon(m.readAt != null ? Icons.done_all_rounded : Icons.done_rounded, size: 14, color: fg.withValues(alpha: .7), semanticLabel: m.readAt != null ? 'Read' : 'Sent'),
            ],
          ]),
        ]),
      ),
    );
  }
}

/// Resolves `/chat/start?vendor_id=&service_id=&name=` into a conversation, then opens the thread.
class ChatStartScreen extends ConsumerStatefulWidget {
  const ChatStartScreen({super.key, required this.vendorId, this.serviceId, this.name});
  final String vendorId;
  final String? serviceId, name;
  @override
  ConsumerState<ChatStartScreen> createState() => _ChatStartScreenState();
}

class _ChatStartScreenState extends ConsumerState<ChatStartScreen> {
  Object? _error;

  @override
  void initState() {
    super.initState();
    _start();
  }

  Future<void> _start() async {
    setState(() => _error = null);
    try {
      final id = await ref.read(chatRepositoryProvider).start(widget.vendorId, serviceId: widget.serviceId);
      if (mounted) context.pushReplacement('/chats/$id?name=${Uri.encodeComponent(widget.name ?? 'Vendor')}');
    } catch (e) {
      if (mounted) setState(() => _error = e);
    }
  }

  @override
  Widget build(BuildContext context) => Scaffold(
        appBar: AppBar(title: Text(widget.name ?? 'Message vendor')),
        body: _error == null
            ? Center(
                child: Column(mainAxisSize: MainAxisSize.min, children: [
                  PulseDot(color: context.colors.primary, size: 14),
                  const SizedBox(height: Space.sm),
                  Text('Opening chat…', style: context.text.bodyMedium?.copyWith(color: context.tokens.muted)),
                ]),
              )
            : ErrorPanel(error: _error!, onRetry: _start),
      );
}

/// Bubbles slide in from their own side and fade in as they are first built.
class _BubbleIn extends StatelessWidget {
  const _BubbleIn({super.key, required this.mine, required this.child});
  final bool mine;
  final Widget child;

  @override
  Widget build(BuildContext context) => TweenAnimationBuilder<double>(
        tween: Tween(begin: 0, end: 1),
        duration: Motion.of(context, Motion.medium),
        curve: Motion.emphasized,
        builder: (_, v, c) => Opacity(
          opacity: v,
          child: Transform.translate(offset: Offset((1 - v) * (mine ? 16 : -16), (1 - v) * 8), child: c),
        ),
        child: child,
      );
}

/// Three dots that bob in turn while the vendor is typing. Still with reduced motion.
class _TypingDots extends StatefulWidget {
  const _TypingDots({required this.color});
  final Color color;
  @override
  State<_TypingDots> createState() => _TypingDotsState();
}

class _TypingDotsState extends State<_TypingDots> with SingleTickerProviderStateMixin {
  late final _c = AnimationController(vsync: this, duration: const Duration(milliseconds: 1000));

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    if (Motion.reduced(context)) {
      _c.stop();
    } else if (!_c.isAnimating) {
      _c.repeat();
    }
  }

  @override
  void dispose() {
    _c.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => AnimatedBuilder(
        animation: _c,
        builder: (_, _) => Row(mainAxisSize: MainAxisSize.min, children: [
          for (var i = 0; i < 3; i++)
            Builder(builder: (_) {
              final p = ((_c.value - i * .18) % 1.0);
              final lift = p < .4 ? (p < .2 ? p / .2 : (.4 - p) / .2) : 0.0;
              return Container(
                width: 4,
                height: 4,
                margin: const EdgeInsets.symmetric(horizontal: 1.5),
                transform: Matrix4.translationValues(0, -3 * lift, 0),
                decoration: BoxDecoration(shape: BoxShape.circle, color: widget.color.withValues(alpha: .5 + .5 * lift)),
              );
            }),
        ]),
      );
}
