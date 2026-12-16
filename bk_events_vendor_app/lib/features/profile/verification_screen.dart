import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../core/format.dart';
import '../../core/widgets/common.dart';
import '../business/business_repository.dart';
import 'kyc_forms.dart';
import 'profile_repository.dart';

/// V2/V3: onboarding checklist + verification status. Each step opens its own form; progress is saved per step.
class VerificationScreen extends ConsumerWidget {
  const VerificationScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final ver = ref.watch(verificationProvider);
    final profile = ref.watch(profileProvider);
    return Scaffold(
      appBar: AppBar(title: const Text('Verification')),
      body: RefreshIndicator(
        onRefresh: () async {
          ref.invalidate(profileProvider);
          ref.invalidate(documentsProvider);
          ref.invalidate(bankAccountsProvider);
          ref.invalidate(verificationProvider);
          await ref.read(verificationProvider.future);
        },
        child: AsyncView(
          value: ver,
          onRetry: () => ref.invalidate(verificationProvider),
          skeleton: SkeletonKind.list,
          builder: (v) => AsyncView(
            value: profile,
            onRetry: () => ref.invalidate(profileProvider),
            builder: (p) => _Body(v: v, p: p),
          ),
        ),
      ),
    );
  }
}

class _Body extends ConsumerWidget {
  const _Body({required this.v, required this.p});
  final Verification v;
  final VendorProfile p;

  bool _missing(String prefix) => v.missing.any((m) => m.startsWith(prefix));
  bool _issue(String prefix) => v.fieldIssues.any((m) => m.startsWith(prefix));

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final editable = p.kycEditable;
    final steps = <({String title, String subtitle, bool done, bool flagged, Widget Function() screen})>[
      (
        title: 'Business details & location',
        subtitle: 'Name, contact, address and map pin',
        done: !_missing('business_name') && !_missing('address') && !_missing('location'),
        flagged: _issue('business_name') || _issue('address') || _issue('location'),
        screen: () => BusinessDetailsForm(profile: p),
      ),
      (
        title: 'Tax registrations',
        subtitle: 'PAN, and GSTIN / FSSAI if you have them',
        done: !_missing('pan') && !_missing('fssai_no'),
        flagged: _issue('pan') || _issue('gstin') || _issue('fssai'),
        screen: () => TaxIdsForm(profile: p),
      ),
      (
        title: 'Documents',
        subtitle: 'ID, PAN card, bank proof and category licences',
        done: !_missing('documents.'),
        flagged: _issue('documents'),
        screen: () => DocumentsScreen(gstRegistered: p.gstin != null),
      ),
      (
        title: 'Bank account',
        subtitle: 'Where your payouts go',
        done: !_missing('bank_account'),
        flagged: _issue('bank'),
        screen: () => const BankAccountsScreen(),
      ),
    ];
    final ready = v.missing.isEmpty;
    final t = context.text;
    final doneCount = steps.where((s) => s.done && !s.flagged).length;

    return ListView(padding: const EdgeInsets.fromLTRB(Space.md, Space.xs, Space.md, Space.xxl), children: [
      Reveal(child: _StatusCard(v: v)),
      const SizedBox(height: Space.lg),
      if (!editable)
        Reveal(
          index: 1,
          child: const Padding(
            padding: EdgeInsets.only(bottom: Space.md),
            child: InfoBanner(icon: Icons.lock_outline, tone: Tone.neutral, text: 'Your details are locked while we review them. Contact support if something needs to change.'),
          ),
        ),
      Reveal(
        index: 1,
        child: Padding(
          padding: const EdgeInsets.fromLTRB(Space.xxs, 0, Space.xxs, Space.sm),
          child: Row(children: [
            Text('Steps', style: t.titleMedium),
            const Spacer(),
            Text('$doneCount of ${steps.length} complete', style: t.labelMedium?.copyWith(color: context.tokens.muted, fontFeatures: tabular)),
          ]),
        ),
      ),
      Reveal(
        index: 2,
        child: Card(
          child: Column(children: [
            for (final (i, s) in steps.indexed)
              _StepRow(
                number: i + 1,
                title: s.title,
                subtitle: s.flagged ? 'Needs changes' : s.subtitle,
                done: s.done,
                flagged: s.flagged,
                first: i == 0,
                last: i == steps.length - 1,
                onTap: () => Navigator.of(context).push(MaterialPageRoute<void>(builder: (_) => s.screen())),
              ),
          ]),
        ),
      ),
      if (v.missing.isNotEmpty && editable)
        Reveal(
          index: 3,
          child: Padding(
            padding: const EdgeInsets.only(top: Space.md),
            child: Container(
              padding: const EdgeInsets.all(Space.md),
              decoration: BoxDecoration(color: context.tokens.waitingSoft, borderRadius: Radii.rCard),
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Text('Still needed', style: t.titleSmall?.copyWith(color: context.tokens.onWaitingSoft)),
                const SizedBox(height: Space.xxs),
                for (final m in v.missing) Text('• ${_friendly(m)}', style: t.bodyMedium?.copyWith(color: context.tokens.onWaitingSoft)),
              ]),
            ),
          ),
        ),
      const SizedBox(height: Space.lg),
      if (editable && (v.status == 'DRAFT' || v.status == 'REJECTED'))
        PrimaryButton(
          icon: Icons.send_outlined,
          onPressed: !ready || !p.isOwner ? null : () => _submit(context, ref),
          label: v.status == 'REJECTED' ? 'Resubmit for verification' : 'Submit for verification',
        ),
      if (editable && !p.isOwner) Padding(padding: const EdgeInsets.only(top: Space.xs), child: Text('Only the business owner can submit.', textAlign: TextAlign.center, style: t.bodySmall)),
    ]);
  }

  Future<void> _submit(BuildContext context, WidgetRef ref) async {
    final ok = await showDialog<bool>(
      context: context,
      builder: (c) => AlertDialog(
        title: const Text('Submit for verification?'),
        content: const Text('Business identity details lock while we review (usually within 2 working days). You can keep preparing listings.'),
        actions: [TextButton(onPressed: () => Navigator.pop(c, false), child: const Text('Not yet')), FilledButton(onPressed: () => Navigator.pop(c, true), child: const Text('Submit'))],
      ),
    );
    if (ok == true && context.mounted) await runAction(context, () => ProfileActions(ref).submit(), success: 'Submitted for verification');
  }
}

String _friendly(String m) {
  final field = m.split(':').first.trim();
  if (field.startsWith('documents.')) return docTypeLabels[field.substring(10)] ?? humanize(field.substring(10));
  return switch (field) {
    'business_name' => 'Business name',
    'address' => 'Business address and city',
    'location' => 'Pin your location on the map',
    'pan' => 'PAN',
    'category_ids' => 'At least one category',
    'fssai_no' => 'FSSAI licence number (needed for food services)',
    'bank_account' => 'Bank account',
    _ => humanize(field),
  };
}

class _StatusCard extends StatelessWidget {
  const _StatusCard({required this.v});
  final Verification v;

  @override
  Widget build(BuildContext context) {
    final (icon, title, body) = switch (v.status) {
      'DRAFT' => (Icons.edit_note, 'Complete your profile', 'Finish the steps below and submit. Customers can book you once you are verified.'),
      'PENDING' || 'RESUBMITTED' => (Icons.schedule, 'Submitted', 'We will start reviewing soon, usually within 2 working days.'),
      'UNDER_REVIEW' => (Icons.manage_search, 'Under review', 'Our team is checking your details.'),
      'REJECTED' => (Icons.report_outlined, 'Changes needed', 'Fix the items marked below and resubmit.'),
      'APPROVED' => (Icons.verified, 'Verified', 'Publish a listing with a linked hall/team/vehicle to go live.'),
      'ACTIVE' => (Icons.verified, 'Verified and live', 'Customers can find and book you.'),
      _ => (Icons.info_outline, humanize(v.status), ''),
    };
    final tone = StatusChip.toneOf(v.status);
    final (bg, fg) = (tone == Tone.neutral ? Tone.brand : tone).colors(context);
    return Container(
      padding: const EdgeInsets.all(Space.lg),
      decoration: BoxDecoration(color: bg, borderRadius: Radii.rHero),
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Row(children: [
          if (tone == Tone.waiting) PulseDot(color: tone.accent(context)) else Icon(icon, color: fg, size: 28),
          const Spacer(),
          StatusChip(v.status),
        ]),
        const SizedBox(height: Space.sm),
        Text(title, style: context.text.headlineSmall?.copyWith(color: fg)),
        if (body.isNotEmpty) Padding(padding: const EdgeInsets.only(top: Space.xxs), child: Text(body, style: context.text.bodyMedium?.copyWith(color: fg))),
        if (v.lastNote != null && v.status == 'REJECTED')
          Padding(
            padding: const EdgeInsets.only(top: Space.sm),
            child: Container(
              width: double.infinity,
              padding: const EdgeInsets.all(Space.sm),
              decoration: BoxDecoration(color: context.colors.surface.withValues(alpha: .6), borderRadius: Radii.rControl),
              child: Text('Reviewer note: ${v.lastNote}', style: context.text.bodyMedium),
            ),
          ),
        for (final f in v.fieldIssues) Padding(padding: const EdgeInsets.only(top: 4), child: Text('• $f', style: context.text.bodyMedium?.copyWith(color: context.colors.error))),
      ]),
    );
  }
}

/// One row of the vertical stepper: marker (number / check / flag) joined to its neighbours by a line.
class _StepRow extends StatelessWidget {
  const _StepRow({
    required this.number,
    required this.title,
    required this.subtitle,
    required this.done,
    required this.flagged,
    required this.first,
    required this.last,
    required this.onTap,
  });
  final int number;
  final String title, subtitle;
  final bool done, flagged, first, last;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final tk = context.tokens;
    final cs = context.colors;
    final (bg, fg) = flagged ? (tk.danger, Colors.white) : (done ? (tk.success, Colors.white) : (cs.surfaceContainerHigh, tk.muted));
    return InkWell(
      onTap: onTap,
      child: IntrinsicHeight(
        child: Row(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          const SizedBox(width: Space.md),
          SizedBox(
            width: 32,
            child: Column(children: [
              Expanded(child: Container(width: 2, color: first ? Colors.transparent : tk.hairline)),
              Container(
                width: 32,
                height: 32,
                alignment: Alignment.center,
                decoration: BoxDecoration(shape: BoxShape.circle, color: bg),
                child: flagged
                    ? Icon(Icons.priority_high, size: 18, color: fg)
                    : (done ? Icon(Icons.check, size: 18, color: fg) : Text('$number', style: context.text.labelLarge?.copyWith(color: fg))),
              ),
              Expanded(child: Container(width: 2, color: last ? Colors.transparent : tk.hairline)),
            ]),
          ),
          const SizedBox(width: Space.sm),
          Expanded(
            child: Padding(
              padding: const EdgeInsets.symmetric(vertical: Space.md),
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, mainAxisAlignment: MainAxisAlignment.center, children: [
                Text(title, style: context.text.titleSmall),
                const SizedBox(height: 2),
                Text(subtitle, style: context.text.bodySmall?.copyWith(color: flagged ? tk.danger : null)),
              ]),
            ),
          ),
          Icon(Icons.chevron_right, color: tk.muted),
          const SizedBox(width: Space.sm),
        ]),
      ),
    );
  }
}
