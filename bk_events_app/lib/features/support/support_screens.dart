import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:url_launcher/url_launcher.dart';

import '../../core/api/media_upload.dart';
import '../../core/format.dart';
import '../../core/ids.dart';
import '../../core/providers.dart';
import '../../core/widgets/common.dart';
import '../bookings/bookings_repository.dart';

class TicketSummary {
  TicketSummary.fromJson(Map<String, dynamic> j)
      : id = j['id'] as String,
        code = j['code'] as String,
        subject = j['subject'] as String,
        category = j['category'] as String,
        status = j['status'] as String,
        updatedAt = parseTime(j['updated_at']);
  final String id, code, subject, category, status;
  final DateTime? updatedAt;
}

class TicketDetail {
  TicketDetail.fromJson(Map<String, dynamic> j)
      : id = j['id'] as String,
        code = j['code'] as String,
        subject = j['subject'] as String,
        status = j['status'] as String,
        bookingId = j['booking_id'] as String?,
        dispute = (j['dispute'] as Map?)?.cast<String, dynamic>(),
        messages = [
          for (final m in j['messages'] as List)
            (
              from: (m as Map)['from'] as String,
              body: m['body'] as String? ?? '',
              at: parseTime(m['at'])!,
              files: [for (final a in (m['attachments'] as List? ?? const [])) if (a is Map && a['url'] is String) a['url'] as String],
            )
        ];
  final String id, code, subject, status;
  final String? bookingId;
  final Map<String, dynamic>? dispute;
  final List<({String from, String body, DateTime at, List<String> files})> messages;
  bool get closed => status == 'CLOSED';
}

final ticketsProvider = FutureProvider.autoDispose<List<TicketSummary>>((ref) async {
  final r = await ref.watch(apiProvider).get<Map<String, dynamic>>('/support/tickets', query: {'limit': 50});
  return [for (final t in r['data'] as List) TicketSummary.fromJson(t as Map<String, dynamic>)];
});
final ticketProvider = FutureProvider.autoDispose.family<TicketDetail, String>(
    (ref, id) async => TicketDetail.fromJson(await ref.watch(apiProvider).get<Map<String, dynamic>>('/support/tickets/$id')));

const ticketCategories = {'BOOKING': 'Booking', 'PAYMENT': 'Payment', 'REFUND': 'Refund', 'ACCOUNT': 'Account', 'TECHNICAL': 'App problem', 'OTHER': 'Something else'};
const disputeReasons = {'NO_SHOW': 'Vendor did not show up', 'QUALITY': 'Poor quality', 'OVERCHARGE': 'Charged extra', 'DAMAGE': 'Damage', 'NOT_AS_DESCRIBED': 'Not as described', 'OTHER': 'Other'};

/// C24: my support tickets.
class SupportScreen extends ConsumerWidget {
  const SupportScreen({super.key});
  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final v = ref.watch(ticketsProvider);
    return Scaffold(
      appBar: AppBar(title: const Text('Help & support')),
      floatingActionButton: PressScale(
        child: FloatingActionButton.extended(
        onPressed: () async {
          await context.push('/support/new');
          ref.invalidate(ticketsProvider);
        },
        icon: const Icon(Icons.add_comment_outlined),
        label: const Text('New request'),
      ),
      ),
      body: RefreshIndicator(
        onRefresh: () => ref.refresh(ticketsProvider.future),
        child: AsyncView(
          value: v,
          onRetry: () => ref.invalidate(ticketsProvider),
          skeleton: SkeletonKind.list,
          builder: (list) => list.isEmpty
              ? ListView(children: const [SizedBox(height: 80), EmptyState(icon: Icons.support_agent_rounded, tone: Tone.info, title: 'No support requests', message: 'Questions about a booking, payment or refund? We reply within one working day.')])
              : ListView.separated(
                  padding: const EdgeInsets.fromLTRB(Space.gutter, Space.sm, Space.gutter, 96),
                  itemCount: list.length,
                  separatorBuilder: (_, _) => const SizedBox(height: Space.xs),
                  itemBuilder: (_, i) {
                    final t = list[i];
                    return Reveal(
                      index: i,
                      child: TapCard(
                        padding: const EdgeInsets.all(Space.sm),
                        onTap: () => context.push('/support/${t.id}'),
                        child: Row(children: [
                          IconTile(Icons.support_agent_rounded, tone: StatusChip.toneOf(t.status) == Tone.success ? Tone.success : Tone.info),
                          const SizedBox(width: Space.sm),
                          Expanded(
                            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                              Text(t.subject, maxLines: 1, overflow: TextOverflow.ellipsis, style: context.text.titleSmall),
                              Text('${t.code} · ${ticketCategories[t.category] ?? humanize(t.category)} · ${fmtDate(t.updatedAt)}', maxLines: 2, overflow: TextOverflow.ellipsis, style: context.text.bodySmall),
                            ]),
                          ),
                          const SizedBox(width: Space.xs),
                          Flexible(child: StatusChip(t.status)),
                        ]),
                      ),
                    );
                  },
                ),
        ),
      ),
    );
  }
}

/// Shared attachment picker (support attachments are private; only ids are sent).
class _Attachments extends ConsumerStatefulWidget {
  const _Attachments({super.key, required this.ids});
  final List<String> ids;
  @override
  ConsumerState<_Attachments> createState() => _AttachmentsState();
}

class _AttachmentsState extends ConsumerState<_Attachments> {
  final _names = <String>[];
  bool _busy = false;
  @override
  Widget build(BuildContext context) => Wrap(spacing: Space.xs, runSpacing: 4, crossAxisAlignment: WrapCrossAlignment.center, children: [
        for (var i = 0; i < _names.length; i++)
          InputChip(
            avatar: const Icon(Icons.insert_drive_file_outlined, size: 16),
            label: Text(_names[i], overflow: TextOverflow.ellipsis),
            onDeleted: () => setState(() {
              _names.removeAt(i);
              widget.ids.removeAt(i);
            }),
          ),
        if (_names.length < 5)
          TextButton.icon(
            onPressed: _busy
                ? null
                : () async {
                    PickedFile? f;
                    if (!await runAction(context, () async => f = await pickFile()) || f == null || !context.mounted) return;
                    setState(() => _busy = true);
                    await runAction(context, () async {
                      final m = await uploadMedia(ref.read(apiProvider), MediaPurpose.supportAttachment, f!);
                      setState(() {
                        widget.ids.add(m.id);
                        _names.add(f!.name);
                      });
                    });
                    if (mounted) setState(() => _busy = false);
                  },
            icon: _busy ? SizedBox(width: 18, height: 18, child: PulseDot(color: context.colors.primary, size: 7)) : const Icon(Icons.attach_file_rounded),
            label: const Text('Attach photo or PDF'),
          ),
      ]);
}

class NewTicketScreen extends ConsumerStatefulWidget {
  const NewTicketScreen({super.key, this.bookingId, this.bookingCode});
  final String? bookingId, bookingCode;
  @override
  ConsumerState<NewTicketScreen> createState() => _NewTicketScreenState();
}

class _NewTicketScreenState extends ConsumerState<NewTicketScreen> {
  final _form = GlobalKey<FormState>();
  late String _category = widget.bookingId != null ? 'BOOKING' : 'OTHER';
  late final _subject = TextEditingController(text: widget.bookingCode != null ? 'Help with booking ${widget.bookingCode}' : '');
  final _desc = TextEditingController();
  final _files = <String>[];
  bool _busy = false;

  @override
  void dispose() {
    _subject.dispose();
    _desc.dispose();
    super.dispose();
  }

  Future<void> _submit() async {
    if (!_form.currentState!.validate()) return;
    setState(() => _busy = true);
    Map<String, dynamic>? r;
    final ok = await runAction(context, () async {
      r = await ref.read(apiProvider).post<Map<String, dynamic>>('/support/tickets', body: {
        'category': _category,
        'subject': _subject.text.trim(),
        'description': _desc.text.trim(),
        'booking_id': ?widget.bookingId,
        if (_files.isNotEmpty) 'attachment_ids': _files,
      });
    }, success: 'Request sent. We will reply soon.');
    if (!mounted) return;
    setState(() => _busy = false);
    if (ok) context.pushReplacement('/support/${r!['id']}');
  }

  @override
  Widget build(BuildContext context) => Scaffold(
        appBar: AppBar(title: const Text('Contact support')),
        body: Form(
          key: _form,
          child: ListView(padding: const EdgeInsets.all(Space.gutter), children: [
            if (widget.bookingCode != null) Padding(padding: const EdgeInsets.only(bottom: Space.sm), child: Chip(avatar: const Icon(Icons.receipt_long_outlined, size: 18), label: Text('Booking ${widget.bookingCode}'))),
            DropdownButtonFormField<String>(
              initialValue: _category,
              decoration: const InputDecoration(labelText: 'Topic', prefixIcon: Icon(Icons.label_outline_rounded)),
              items: [for (final e in ticketCategories.entries) DropdownMenuItem(value: e.key, child: Text(e.value))],
              onChanged: (v) => setState(() => _category = v!),
            ),
            const SizedBox(height: 12),
            TextFormField(controller: _subject, maxLength: 160, decoration: const InputDecoration(labelText: 'Subject'), validator: (v) => (v ?? '').trim().length < 3 ? 'Add a short subject' : null),
            TextFormField(
              controller: _desc,
              maxLength: 4000,
              minLines: 4,
              maxLines: 10,
              decoration: const InputDecoration(labelText: 'Describe the problem', alignLabelWithHint: true),
              validator: (v) => (v ?? '').trim().length < 5 ? 'Please add a few details' : null,
            ),
            _Attachments(ids: _files),
            const SizedBox(height: Space.lg),
            PrimaryButton(onPressed: _busy ? null : _submit, busy: _busy, label: _busy ? 'Sending…' : 'Send'),
          ]),
        ),
      );
}

class TicketScreen extends ConsumerStatefulWidget {
  const TicketScreen({super.key, required this.id});
  final String id;
  @override
  ConsumerState<TicketScreen> createState() => _TicketScreenState();
}

class _TicketScreenState extends ConsumerState<TicketScreen> {
  final _reply = TextEditingController();
  final _files = <String>[];
  bool _busy = false;

  @override
  void dispose() {
    _reply.dispose();
    super.dispose();
  }

  Future<void> _send() async {
    if (_reply.text.trim().isEmpty) return;
    setState(() => _busy = true);
    final ok = await runAction(context, () => ref.read(apiProvider).post<dynamic>('/support/tickets/${widget.id}/messages', body: {
          'body': _reply.text.trim(),
          if (_files.isNotEmpty) 'attachment_ids': List.of(_files),
        }));
    if (!mounted) return;
    setState(() => _busy = false);
    if (ok) {
      _reply.clear();
      _files.clear();
      ref.invalidate(ticketProvider(widget.id));
    }
  }

  @override
  Widget build(BuildContext context) {
    final v = ref.watch(ticketProvider(widget.id));
    return Scaffold(
      appBar: AppBar(title: Text(v.value?.code ?? 'Support')),
      body: AsyncView(
        value: v,
        onRetry: () => ref.invalidate(ticketProvider(widget.id)),
        skeleton: SkeletonKind.detail,
        builder: (t) => Column(children: [
          Expanded(
            child: RefreshIndicator(
              onRefresh: () => ref.refresh(ticketProvider(widget.id).future),
              child: ListView(padding: const EdgeInsets.all(Space.gutter), children: [
                Text(t.subject, style: Theme.of(context).textTheme.titleLarge),
                const SizedBox(height: Space.xxs),
                Row(children: [
                  Flexible(child: StatusChip(t.status)),
                  const SizedBox(width: Space.xs),
                  if (t.bookingId != null) TextButton.icon(icon: const Icon(Icons.receipt_long_outlined, size: 18), onPressed: () => context.push('/booking/${t.bookingId}'), label: const Text('View booking')),
                ]),
                if (t.dispute != null)
                  Card(
                    color: context.tokens.waitingSoft,
                    shape: RoundedRectangleBorder(borderRadius: Radii.rCard),
                    child: ListTile(
                      leading: Icon(Icons.gavel_rounded, color: context.tokens.waiting),
                      title: Text('Dispute: ${disputeReasons[t.dispute!['reason']] ?? humanize(t.dispute!['reason'] as String?)}'),
                      subtitle: Text([
                        StatusChip.friendly(t.dispute!['status'] as String?),
                        if (t.dispute!['resolution'] != null) humanize(t.dispute!['resolution'] as String?),
                        if (t.dispute!['refund_minor'] != null) 'Refund ${rupees((t.dispute!['refund_minor'] as num).toInt())}',
                      ].join(' · ')),
                    ),
                  ),
                const SizedBox(height: Space.sm),
                for (final (i, m) in t.messages.indexed)
                  Reveal(
                    index: i,
                    child: Align(
                    alignment: m.from == 'you' ? Alignment.centerRight : Alignment.centerLeft,
                    child: Container(
                      constraints: BoxConstraints(maxWidth: MediaQuery.sizeOf(context).width * .8),
                      margin: const EdgeInsets.symmetric(vertical: 4),
                      padding: const EdgeInsets.all(Space.sm),
                      decoration: BoxDecoration(
                        color: m.from == 'you' ? context.colors.primaryContainer.withValues(alpha: context.isDark ? .4 : .6) : context.tokens.card,
                        border: m.from == 'you' ? null : Border.all(color: context.tokens.hairline),
                        borderRadius: BorderRadius.circular(Radii.card),
                      ),
                      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                        Text(m.from == 'you' ? 'You' : m.from == 'support' ? 'BK Events support' : humanize(m.from), style: context.text.labelMedium?.copyWith(color: m.from == 'support' ? context.colors.primary : null)),
                        const SizedBox(height: 4),
                        Text(m.body),
                        for (var i = 0; i < m.files.length; i++)
                          TextButton.icon(
                            onPressed: () => launchUrl(Uri.parse(m.files[i]), mode: LaunchMode.externalApplication),
                            icon: const Icon(Icons.attachment_rounded, size: 16),
                            label: Text('Attachment ${i + 1}'),
                          ),
                        Text(fmtDateTime(m.at), style: TextStyle(fontSize: 11, color: context.tokens.muted)),
                      ]),
                    ),
                  ),
                  ),
              ]),
            ),
          ),
          if (!t.closed)
            DecoratedBox(
              decoration: BoxDecoration(color: context.tokens.card, border: Border(top: BorderSide(color: context.tokens.hairline))),
              child: SafeArea(
              top: false,
              child: Padding(
                padding: const EdgeInsets.fromLTRB(Space.sm, Space.xxs, Space.sm, Space.xs),
                child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.start, children: [
                  _Attachments(key: ValueKey(t.messages.length), ids: _files),
                  Row(children: [
                    Expanded(child: TextField(controller: _reply, minLines: 1, maxLines: 4, maxLength: 4000, decoration: const InputDecoration(hintText: 'Write a reply', counterText: '', isDense: true))),
                    const SizedBox(width: Space.xs),
                    IconButton.filled(tooltip: 'Send', style: IconButton.styleFrom(shape: const CircleBorder(), minimumSize: const Size(46, 46)), onPressed: _busy ? null : _send, icon: const Icon(Icons.send_rounded)),
                  ]),
                ]),
              ),
            ),
            )
          else
            const Padding(padding: EdgeInsets.all(Space.md), child: InfoBanner(icon: Icons.lock_outline_rounded, tone: Tone.neutral, text: 'This request is closed. Open a new one if you still need help.')),
        ]),
      ),
    );
  }
}

/// Report a problem with a booking (in progress or within 48 h of completion). Opens a linked support ticket.
class DisputeScreen extends ConsumerStatefulWidget {
  const DisputeScreen({super.key, required this.bookingId, this.code});
  final String bookingId;
  final String? code;
  @override
  ConsumerState<DisputeScreen> createState() => _DisputeScreenState();
}

class _DisputeScreenState extends ConsumerState<DisputeScreen> {
  String? _reason;
  final _desc = TextEditingController();
  final _files = <String>[];
  final _key = newIdempotencyKey();
  bool _busy = false;

  @override
  void dispose() {
    _desc.dispose();
    super.dispose();
  }

  Future<void> _submit() async {
    if (_reason == null || _desc.text.trim().length < 10) {
      ScaffoldMessenger.of(context).showSnackBar(const SnackBar(content: Text('Choose a reason and describe what happened (at least 10 characters).')));
      return;
    }
    setState(() => _busy = true);
    Map<String, dynamic>? r;
    final ok = await runAction(context, () async {
      r = await ref.read(apiProvider).post<Map<String, dynamic>>('/bookings/${widget.bookingId}/dispute',
          body: {'reason_code': _reason, 'description': _desc.text.trim(), if (_files.isNotEmpty) 'attachment_ids': _files}, idempotencyKey: _key);
    }, success: 'Reported. Our team will review it.');
    if (!mounted) return;
    setState(() => _busy = false);
    if (ok) {
      ref.invalidate(bookingDetailProvider(widget.bookingId));
      context.pushReplacement('/support/${r!['ticket_id']}');
    }
  }

  @override
  Widget build(BuildContext context) => Scaffold(
        appBar: AppBar(title: Text(widget.code == null ? 'Report a problem' : 'Report a problem · ${widget.code}')),
        body: ListView(padding: const EdgeInsets.all(Space.gutter), children: [
          const InfoBanner(icon: Icons.shield_outlined, tone: Tone.info, text: 'Tell us what went wrong. Any payout to the vendor is paused while we review.'),
          const SizedBox(height: Space.md),
          RadioGroup<String>(
            groupValue: _reason,
            onChanged: (v) => setState(() => _reason = v),
            child: Card(child: Column(children: [for (final e in disputeReasons.entries) RadioListTile<String>(value: e.key, title: Text(e.value))])),
          ),
          const SizedBox(height: Space.md),
          TextField(controller: _desc, maxLength: 4000, minLines: 4, maxLines: 10, decoration: const InputDecoration(labelText: 'What happened?', alignLabelWithHint: true)),
          _Attachments(ids: _files),
          const SizedBox(height: Space.lg),
          PrimaryButton(onPressed: _busy ? null : _submit, busy: _busy, label: _busy ? 'Sending…' : 'Submit report'),
        ]),
      );
}
