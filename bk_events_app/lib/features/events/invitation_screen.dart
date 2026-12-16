import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:url_launcher/url_launcher.dart';

import '../../core/format.dart';
import '../../core/providers.dart';
import '../../core/widgets/common.dart';
import 'events_screens.dart' show eventDetailProvider;

/// Same looks as the server's invitation page (`invitation-script.ts`), for the preview here.
class InvitationTheme {
  const InvitationTheme(this.key, this.name, this.top, this.bottom, this.ink, this.gold);
  final String key, name;
  final Color top, bottom, ink, gold;

  static const all = [
    InvitationTheme('marigold', 'Marigold', Color(0xFF7A1F2B), Color(0xFFB5402F), Color(0xFFFFF4DF), Color(0xFFF4B942)),
    InvitationTheme('peacock', 'Peacock', Color(0xFF07504C), Color(0xFF0E7F78), Color(0xFFF2FBF9), Color(0xFFF0B85F)),
    InvitationTheme('rose', 'Rose', Color(0xFFF8E3E1), Color(0xFFF3C9C9), Color(0xFF5C2333), Color(0xFFB7657B)),
    InvitationTheme('midnight', 'Midnight', Color(0xFF0C1230), Color(0xFF27306B), Color(0xFFF4F2FF), Color(0xFFE8C877)),
  ];
  static InvitationTheme of(String? key) => all.firstWhere((t) => t.key == key, orElse: () => all.first);
}

final invitationProvider = FutureProvider.autoDispose.family<Map<String, dynamic>?, String>((ref, id) async {
  final r = await ref.watch(apiProvider).get<Map<String, dynamic>>('/events/$id/invitation');
  return r['invitation'] as Map<String, dynamic>?;
});

/// Digital invitation for an event. The server gives it a link; that page animates the card and saves it as a
/// picture or a video on the phone, free of charge.
class InvitationScreen extends ConsumerStatefulWidget {
  const InvitationScreen({super.key, required this.eventId});
  final String eventId;
  @override
  ConsumerState<InvitationScreen> createState() => _InvitationScreenState();
}

class _InvitationScreenState extends ConsumerState<InvitationScreen> {
  final _title = TextEditingController(), _intro = TextEditingController(), _hosts = TextEditingController(), _message = TextEditingController(), _venue = TextEditingController();
  InvitationTheme _theme = InvitationTheme.all.first;
  String? _url;
  bool _loaded = false, _busy = false, _changed = false;

  List<TextEditingController> get _all => [_title, _intro, _hosts, _message, _venue];

  @override
  void dispose() {
    for (final c in _all) {
      c.dispose();
    }
    super.dispose();
  }

  void _fill(Map<String, dynamic>? inv, Map<String, dynamic> event) {
    _loaded = true;
    _theme = InvitationTheme.of(inv?['template'] as String?);
    _url = inv?['url'] as String?;
    _title.text = inv?['title'] as String? ?? event['name'] as String? ?? '';
    _intro.text = inv?['intro'] as String? ?? 'You are invited to';
    _hosts.text = inv?['hosts'] as String? ?? '';
    _message.text = inv?['message'] as String? ?? 'Please join us and make the day special.';
    _venue.text = inv?['venue'] as String? ?? '';
  }

  /// Saves and returns the link guests open.
  Future<String?> _save() async {
    if (!_changed && _url != null) return _url;
    setState(() => _busy = true);
    Map<String, dynamic>? r;
    final ok = await runAction(context, () async {
      r = await ref.read(apiProvider).put<Map<String, dynamic>>('/events/${widget.eventId}/invitation', body: {
        'template': _theme.key,
        'title': _title.text.trim(),
        'intro': _intro.text.trim(),
        'hosts': _hosts.text.trim(),
        'message': _message.text.trim(),
        'venue': _venue.text.trim(),
      });
    });
    if (!mounted) return null;
    setState(() {
      _busy = false;
      if (ok) {
        _url = (r!['invitation'] as Map)['url'] as String;
        _changed = false;
      }
    });
    if (ok) ref.invalidate(invitationProvider(widget.eventId));
    return ok ? _url : null;
  }

  Future<void> _open(Uri Function(String url) target) async {
    final url = await _save();
    if (url == null || !mounted) return;
    await runAction(context, () async {
      if (!await launchUrl(target(url), mode: LaunchMode.externalApplication)) throw Exception('Could not open the link');
    });
  }

  Future<void> _copy() async {
    final url = await _save();
    if (url == null || !mounted) return;
    await Clipboard.setData(ClipboardData(text: url));
    if (mounted) ScaffoldMessenger.of(context).showSnackBar(const SnackBar(content: Text('Link copied')));
  }

  Widget _field(TextEditingController c, String label, int max, {int lines = 1, String? hint}) => Padding(
        padding: const EdgeInsets.only(bottom: Space.sm),
        child: TextField(
          controller: c,
          minLines: 1,
          maxLines: lines,
          maxLength: max,
          textCapitalization: TextCapitalization.sentences,
          decoration: InputDecoration(labelText: label, hintText: hint, counterText: ''),
          onChanged: (_) => setState(() => _changed = true),
        ),
      );

  @override
  Widget build(BuildContext context) {
    final inv = ref.watch(invitationProvider(widget.eventId));
    final ev = ref.watch(eventDetailProvider(widget.eventId));
    if (!_loaded && inv.hasValue && ev.value != null) _fill(inv.value, ev.value!);
    final startsAt = parseTime(ev.value?['starts_at']);
    final ready = _title.text.trim().isNotEmpty && !_busy;
    final error = inv.error ?? ev.error;
    return Scaffold(
      appBar: AppBar(title: const Text('Invitation')),
      body: !_loaded
          ? (error != null
              ? ErrorPanel(error: error, onRetry: () {
                    ref.invalidate(invitationProvider(widget.eventId));
                    ref.invalidate(eventDetailProvider(widget.eventId));
                  })
              : const SkeletonView(kind: SkeletonKind.detail))
          : ListView(padding: const EdgeInsets.fromLTRB(Space.gutter, Space.xs, Space.gutter, Space.xxl), children: [
              Center(
                child: SizedBox(
                  width: 230,
                  child: InvitationPreview(theme: _theme, title: _title.text, intro: _intro.text, hosts: _hosts.text, message: _message.text, venue: _venue.text, startsAt: startsAt),
                ),
              ),
              const SizedBox(height: Space.md),
              Wrap(alignment: WrapAlignment.center, spacing: Space.xs, runSpacing: Space.xs, children: [
                for (final t in InvitationTheme.all)
                  ChoiceChip(
                    avatar: CircleAvatar(backgroundColor: t.bottom),
                    label: Text(t.name),
                    selected: t == _theme,
                    onSelected: (_) => setState(() => (_theme = t, _changed = true)),
                  ),
              ]),
              const SizedBox(height: Space.lg),
              _field(_title, 'Names or title', 80, hint: 'Priya & Arjun'),
              _field(_intro, 'First line', 80),
              _field(_hosts, 'Hosts or parents (optional)', 160, lines: 2),
              _field(_message, 'Message (optional)', 400, lines: 4),
              _field(_venue, 'Venue (optional)', 200, lines: 2),
              Text('The date and time come from your event.', style: context.text.bodySmall),
              const SizedBox(height: Space.lg),
              PrimaryButton(icon: Icons.movie_creation_outlined, busy: _busy, onPressed: ready ? () => _open(Uri.parse) : null, label: 'Open card and video'),
              const SizedBox(height: Space.xs),
              Text('Opens in your browser, where you can save the card or the video.', textAlign: TextAlign.center, style: context.text.bodySmall),
              const SizedBox(height: Space.md),
              Row(children: [
                Expanded(
                  child: OutlinedButton.icon(
                    icon: const Icon(Icons.send_rounded, size: 18),
                    label: const Text('WhatsApp', maxLines: 1, overflow: TextOverflow.ellipsis),
                    onPressed: ready ? () => _open((url) => Uri.https('wa.me', '/', {'text': '${_title.text.trim()}\n$url'})) : null,
                  ),
                ),
                const SizedBox(width: Space.sm),
                Expanded(
                  child: OutlinedButton.icon(icon: const Icon(Icons.link_rounded, size: 18), label: const Text('Copy link', maxLines: 1, overflow: TextOverflow.ellipsis), onPressed: ready ? _copy : null),
                ),
              ]),
            ]),
    );
  }
}

/// Still preview of the card; the page guests open adds the animation.
class InvitationPreview extends StatelessWidget {
  const InvitationPreview({super.key, required this.theme, required this.title, required this.intro, required this.hosts, required this.message, required this.venue, required this.startsAt});
  final InvitationTheme theme;
  final String title, intro, hosts, message, venue;
  final DateTime? startsAt;

  @override
  Widget build(BuildContext context) {
    Widget line(String v, double size, {bool gold = false, bool bold = false}) => v.trim().isEmpty
        ? const SizedBox.shrink()
        : Padding(
            padding: const EdgeInsets.only(bottom: 10),
            child: Text(v.trim(), textAlign: TextAlign.center, style: TextStyle(fontFamily: 'serif', fontSize: size, height: 1.25, color: gold ? theme.gold : theme.ink, fontWeight: bold ? FontWeight.w700 : FontWeight.w400)),
          );
    return AspectRatio(
      aspectRatio: 9 / 16,
      child: AnimatedContainer(
        duration: Motion.of(context, Motion.medium),
        padding: const EdgeInsets.all(12),
        decoration: BoxDecoration(
          borderRadius: BorderRadius.circular(20),
          gradient: LinearGradient(begin: Alignment.topCenter, end: Alignment.bottomCenter, colors: [theme.top, theme.bottom]),
        ),
        child: Container(
          alignment: Alignment.center,
          padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 22),
          decoration: BoxDecoration(
            border: Border.all(color: theme.gold, width: 1.5),
            borderRadius: theme.key == 'marigold' || theme.key == 'peacock' ? const BorderRadius.vertical(top: Radius.circular(96), bottom: Radius.circular(8)) : BorderRadius.circular(6),
          ),
          // Long text shrinks to fit, as on the real card.
          child: FittedBox(
            fit: BoxFit.scaleDown,
            child: SizedBox(
              width: 172,
              child: Column(mainAxisSize: MainAxisSize.min, children: [
                line(intro, 10.5),
                line(title, 25, gold: true, bold: true),
                line(hosts, 11.5),
                line(message, 10.5),
                Container(width: 60, height: 1, margin: const EdgeInsets.symmetric(vertical: 8), color: theme.gold),
                line(startsAt == null ? '' : fmtDate(startsAt), 14, bold: true),
                line(startsAt == null ? '' : fmtTime(startsAt), 11),
                line(venue, 11.5),
              ]),
            ),
          ),
        ),
      ),
    );
  }
}
