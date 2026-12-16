import 'dart:async';
import 'dart:math' as math;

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

/// V18: conversations with customers, newest first, unread counts.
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
          skeleton: SkeletonKind.list,
          skeletonCount: 6,
          onRetry: () => ref.invalidate(conversationsProvider),
          builder: (items) => items.isEmpty
              ? ListView(children: const [
                  SizedBox(height: 80),
                  EmptyState(icon: Icons.forum_outlined, title: 'No messages yet', text: 'Customers can message you from your listing.'),
                ])
              : ListView.separated(
                  padding: const EdgeInsets.symmetric(vertical: Space.xs),
                  itemCount: items.length,
                  separatorBuilder: (_, _) => const Divider(height: 1, indent: 76, endIndent: Space.md),
                  itemBuilder: (_, i) {
                    final c = items[i];
                    final unread = c.unread > 0;
                    final t = context.text;
                    return Reveal(
                      index: i,
                      child: InkWell(
                        onTap: () => context.push('/messages/${c.id}?name=${Uri.encodeComponent(c.name)}'),
                        child: Padding(
                          padding: const EdgeInsets.symmetric(horizontal: Space.md, vertical: Space.sm),
                          child: Row(children: [
                            InitialsAvatar(name: c.name.isEmpty ? '?' : c.name, size: 48),
                            const SizedBox(width: Space.sm),
                            Expanded(
                              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                                Row(children: [
                                  Expanded(child: Text(c.name, style: t.titleSmall?.copyWith(fontWeight: unread ? FontWeight.w700 : FontWeight.w600), maxLines: 1, overflow: TextOverflow.ellipsis)),
                                  Text(_when(c.lastAt),
                                      style: t.labelSmall?.copyWith(color: unread ? context.colors.primary : context.tokens.muted, fontFeatures: tabular)),
                                ]),
                                const SizedBox(height: 3),
                                Row(children: [
                                  if (c.lastFromMe) Padding(padding: const EdgeInsets.only(right: 4), child: Icon(Icons.reply, size: 14, color: context.tokens.muted)),
                                  Expanded(
                                    child: Text(
                                      '${c.lastFromMe ? 'You: ' : ''}${c.preview ?? ''}',
                                      maxLines: 1,
                                      overflow: TextOverflow.ellipsis,
                                      style: t.bodyMedium?.copyWith(color: unread ? context.colors.onSurface : context.tokens.muted, fontWeight: unread ? FontWeight.w600 : null),
                                    ),
                                  ),
                                  if (unread)
                                    Container(
                                      margin: const EdgeInsets.only(left: Space.xs),
                                      padding: const EdgeInsets.symmetric(horizontal: 7, vertical: 2),
                                      constraints: const BoxConstraints(minWidth: 22),
                                      decoration: BoxDecoration(color: context.colors.primary, borderRadius: BorderRadius.circular(Radii.pill)),
                                      child: Text('${c.unread}', textAlign: TextAlign.center, style: t.labelSmall?.copyWith(color: context.colors.onPrimary, fontFeatures: tabular)),
                                    ),
                                ]),
                              ]),
                            ),
                          ]),
                        ),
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
        if (e.data['by'] == 'customer') _refreshLatest(); // our own read receipts need no refresh
      case 'typing':
        if (e.data['from'] == 'customer') {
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
      final mediaId = await uploadMedia(api, MediaPurpose.chatImage, file);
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
    final cs = context.colors;
    final canSend = !_sending && _input.text.trim().isNotEmpty;
    return Scaffold(
      appBar: AppBar(
        titleSpacing: 0,
        title: Row(children: [
          InitialsAvatar(name: widget.name ?? 'Customer', size: 38),
          const SizedBox(width: Space.sm),
          Expanded(
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text(widget.name ?? 'Customer', style: context.text.titleMedium, maxLines: 1, overflow: TextOverflow.ellipsis),
              AnimatedSize(
                duration: Motion.of(context, Motion.short),
                child: _otherTyping
                    ? Text('typing…', style: context.text.labelSmall?.copyWith(color: cs.primary))
                    : const SizedBox(width: double.infinity),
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
                  ? const _BubbleSkeleton()
                  : NotificationListener<ScrollNotification>(
                      onNotification: (n) {
                        if (n.metrics.extentAfter < 200) _load();
                        return false;
                      },
                      child: ListView.builder(
                        reverse: true,
                        padding: const EdgeInsets.fromLTRB(Space.sm, Space.sm, Space.sm, Space.xs),
                        itemCount: _messages.length + (_hasMore ? 1 : 0) + 1,
                        itemBuilder: (_, raw) {
                          if (raw == 0) return _TypingRow(visible: _otherTyping);
                          final i = raw - 1;
                          if (i == _messages.length) return const _BubbleSkeleton(count: 2);
                          final m = _messages[i];
                          final older = i + 1 < _messages.length ? _messages[i + 1] : null;
                          final newDay = older == null || ymd(toIst(older.at)) != ymd(toIst(m.at));
                          final bubble = _Bubble(m: m, showRead: i == 0 && m.fromMe);
                          return Column(children: [
                            if (newDay)
                              Padding(
                                padding: const EdgeInsets.symmetric(vertical: Space.sm),
                                child: Container(
                                  padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 3),
                                  decoration: BoxDecoration(color: cs.surfaceContainerHigh, borderRadius: BorderRadius.circular(Radii.pill)),
                                  child: Text(fmtDay(m.at), style: context.text.labelSmall),
                                ),
                              ),
                            // Only the newest few animate in, so scrolling history stays calm.
                            i < 3 ? _BubbleIn(key: ValueKey(m.id), mine: m.fromMe, child: bubble) : bubble,
                          ]);
                        },
                      ),
                    ),
        ),
        DecoratedBox(
          decoration: BoxDecoration(
            color: Theme.of(context).brightness == Brightness.dark ? cs.surfaceContainer : Palette.white,
            border: Border(top: BorderSide(color: context.tokens.hairline)),
          ),
          child: SafeArea(
            top: false,
            child: Padding(
              padding: const EdgeInsets.fromLTRB(Space.xs, Space.xs, Space.sm, Space.xs),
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
                      filled: true,
                      fillColor: cs.surfaceContainerHigh,
                      contentPadding: const EdgeInsets.symmetric(horizontal: Space.md, vertical: 12),
                      border: OutlineInputBorder(borderRadius: BorderRadius.circular(24), borderSide: BorderSide.none),
                      enabledBorder: OutlineInputBorder(borderRadius: BorderRadius.circular(24), borderSide: BorderSide.none),
                      focusedBorder: OutlineInputBorder(borderRadius: BorderRadius.circular(24), borderSide: BorderSide(color: cs.primary, width: 1.4)),
                    ),
                    onChanged: _onTyping,
                  ),
                ),
                const SizedBox(width: Space.xs),
                AnimatedScale(
                  scale: canSend || _sending ? 1 : .86,
                  duration: Motion.of(context, Motion.short),
                  curve: Motion.spring,
                  child: PressScale(
                    scale: .9,
                    child: IconButton.filled(
                      tooltip: 'Send',
                      onPressed: canSend ? _sendText : null,
                      style: IconButton.styleFrom(minimumSize: const Size(48, 48), shape: const CircleBorder()),
                      icon: AnimatedSwitcher(
                        duration: Motion.of(context, Motion.short),
                        child: _sending
                            ? SizedBox(key: const ValueKey('busy'), width: 18, height: 18, child: CircularProgressIndicator(strokeWidth: 2, color: cs.onPrimary))
                            : const Icon(Icons.arrow_upward_rounded, key: ValueKey('send')),
                      ),
                    ),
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

/// New bubbles grow in from their own side.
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
          child: Transform.scale(scale: .92 + .08 * v, alignment: mine ? Alignment.bottomRight : Alignment.bottomLeft, child: c),
        ),
        child: child,
      );
}

/// Three dots that bounce while the customer is typing.
class _TypingRow extends StatefulWidget {
  const _TypingRow({required this.visible});
  final bool visible;

  @override
  State<_TypingRow> createState() => _TypingRowState();
}

class _TypingRowState extends State<_TypingRow> with SingleTickerProviderStateMixin {
  late final _c = AnimationController(vsync: this, duration: const Duration(milliseconds: 1100));

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    _sync();
  }

  @override
  void didUpdateWidget(_TypingRow old) {
    super.didUpdateWidget(old);
    _sync();
  }

  void _sync() {
    if (widget.visible && !Motion.reduced(context)) {
      if (!_c.isAnimating) _c.repeat();
    } else {
      _c.stop();
    }
  }

  @override
  void dispose() {
    _c.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final cs = context.colors;
    return AnimatedSize(
      duration: Motion.of(context, Motion.short),
      alignment: Alignment.bottomLeft,
      child: !widget.visible
          ? const SizedBox(width: double.infinity)
          : Align(
              alignment: Alignment.centerLeft,
              child: Container(
                margin: const EdgeInsets.symmetric(vertical: 3),
                padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 12),
                decoration: BoxDecoration(color: cs.surfaceContainerHigh, borderRadius: BorderRadius.circular(18)),
                child: Semantics(
                  label: 'Customer is typing',
                  child: AnimatedBuilder(
                    animation: _c,
                    builder: (_, _) => Row(mainAxisSize: MainAxisSize.min, children: [
                      for (var i = 0; i < 3; i++)
                        Transform.translate(
                          offset: Offset(0, -4 * math.max(0, math.sin(((_c.value - i * .15) % 1) * 2 * math.pi))),
                          child: Container(
                            width: 7,
                            height: 7,
                            margin: const EdgeInsets.symmetric(horizontal: 2),
                            decoration: BoxDecoration(shape: BoxShape.circle, color: cs.onSurfaceVariant.withValues(alpha: .6)),
                          ),
                        ),
                    ]),
                  ),
                ),
              ),
            ),
    );
  }
}

class _BubbleSkeleton extends StatelessWidget {
  const _BubbleSkeleton({this.count = 5});
  final int count;

  @override
  Widget build(BuildContext context) => Shimmer(
        child: Padding(
          padding: const EdgeInsets.all(Space.sm),
          child: Column(mainAxisAlignment: MainAxisAlignment.end, children: [
            for (var i = 0; i < count; i++)
              Align(
                alignment: i.isEven ? Alignment.centerLeft : Alignment.centerRight,
                child: Padding(padding: const EdgeInsets.symmetric(vertical: 4), child: Bone(width: 120.0 + (i * 37) % 90, height: 38, radius: 16)),
              ),
          ]),
        ),
      );
}

class _Bubble extends StatelessWidget {
  const _Bubble({required this.m, required this.showRead});
  final ChatMessage m;
  final bool showRead;

  @override
  Widget build(BuildContext context) {
    final cs = context.colors;
    final mine = m.fromMe;
    final fg = mine ? cs.onPrimary : cs.onSurface;
    Widget content;
    switch (m.kind) {
      case 'IMAGE':
        content = m.imageUrl == null
            ? Text('Photo', style: TextStyle(color: fg))
            : ClipRRect(
                borderRadius: BorderRadius.circular(12),
                child: Image.network(
                  m.imageUrl!,
                  width: 220,
                  fit: BoxFit.cover,
                  frameBuilder: (_, child, frame, sync) => sync
                      ? child
                      : AnimatedOpacity(opacity: frame == null ? 0 : 1, duration: Motion.of(context, Motion.medium), child: child),
                  errorBuilder: (_, _, _) => Text('Photo unavailable', style: TextStyle(color: fg)),
                ),
              );
      case 'BOOKING_CARD':
        final p = m.payload ?? const {};
        content = InkWell(
          onTap: p['booking_id'] == null ? null : () => context.push('/bookings/${p['booking_id']}'),
          child: Row(mainAxisSize: MainAxisSize.min, children: [
            Icon(Icons.event_note, color: fg),
            const SizedBox(width: 6),
            Flexible(child: Text('Booking ${p['code'] ?? ''}: ${humanize(p['status'] as String?).toLowerCase()}', style: TextStyle(color: fg, fontWeight: FontWeight.w600))),
          ]),
        );
      default:
        content = Text(m.body ?? '', style: context.text.bodyMedium?.copyWith(color: fg));
    }
    return Align(
      alignment: mine ? Alignment.centerRight : Alignment.centerLeft,
      child: Container(
        constraints: BoxConstraints(maxWidth: MediaQuery.of(context).size.width * .78),
        margin: const EdgeInsets.symmetric(vertical: 2),
        padding: const EdgeInsets.fromLTRB(12, 8, 10, 6),
        decoration: BoxDecoration(
          color: mine ? cs.primary : cs.surfaceContainerHigh,
          borderRadius: BorderRadius.only(
            topLeft: const Radius.circular(18),
            topRight: const Radius.circular(18),
            bottomLeft: Radius.circular(mine ? 18 : 6),
            bottomRight: Radius.circular(mine ? 6 : 18),
          ),
        ),
        child: Column(crossAxisAlignment: CrossAxisAlignment.end, children: [
          content,
          const SizedBox(height: 2),
          Row(mainAxisSize: MainAxisSize.min, children: [
            if (m.masked) Padding(padding: const EdgeInsets.only(right: 4), child: Icon(Icons.visibility_off, size: 12, color: fg.withValues(alpha: .7))),
            Text(fmtTime(m.at), style: TextStyle(fontSize: 11, color: fg.withValues(alpha: .7), fontFeatures: tabular)),
            if (showRead) ...[
              const SizedBox(width: 4),
              AnimatedSwitcher(
                duration: Motion.of(context, Motion.medium),
                transitionBuilder: (c, a) => ScaleTransition(scale: a, child: c),
                child: Icon(m.readAt != null ? Icons.done_all : Icons.done,
                    key: ValueKey(m.readAt != null), size: 14, color: fg.withValues(alpha: .8), semanticLabel: m.readAt != null ? 'Read' : 'Sent'),
              ),
            ],
          ]),
        ]),
      ),
    );
  }
}
