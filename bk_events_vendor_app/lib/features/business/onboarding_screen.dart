import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../core/api/api_exception.dart';
import '../../core/api/media_upload.dart';
import '../../core/format.dart';
import '../../core/ids.dart';
import '../../core/providers.dart';
import '../../core/widgets/common.dart';
import '../auth/signup_screen.dart';
import '../profile/profile_repository.dart' show City, citiesProvider;
import 'business_repository.dart';
import 'onboarding_form.dart';

/// "Complete your business details": one form after sign-up. Submitting creates the business and sends it
/// for verification (admin sees it with Accept / Reject). Shown inside the business picker when the user has none.
class BusinessDetailsForm extends ConsumerStatefulWidget {
  const BusinessDetailsForm({super.key});
  @override
  ConsumerState<BusinessDetailsForm> createState() => _BusinessDetailsFormState();
}

class _BusinessDetailsFormState extends ConsumerState<BusinessDetailsForm> {
  final f = OnboardingForm();
  final _key = newIdempotencyKey(); // one key per form: a double tap can't create two businesses
  /// Files picked per doc type. Nothing is sent until Submit; `f.documents` then holds the uploaded media ids.
  final Map<String, PickedFile> _picked = {};
  String? _step, _error;
  double _progress = 0;
  bool _busy = false, _triedSubmit = false;

  /// Display-only upload position: which doc is going up and "i of n".
  String? _uploading;
  int _upIndex = 0, _upTotal = 0;

  @override
  void initState() {
    super.initState();
    f.line1 = ref.read(signupAddressProvider) ?? '';
  }

  bool _needsFssai(List<CategoryOption> cats) => cats.where((c) => f.categoryIds.contains(c.id)).any((c) => c.needsFssai);

  /// Upload button → "Camera / Gallery / PDF file" sheet. The file is only kept here; it is uploaded on Submit.
  Future<void> _attach(String docType, String label) async {
    final source = await showModalBottomSheet<String>(
      context: context,
      showDragHandle: true,
      builder: (ctx) => SafeArea(
        child: Padding(
          padding: const EdgeInsets.fromLTRB(Space.gutter, 0, Space.gutter, Space.lg),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Text(label, style: ctx.text.titleLarge),
              const SizedBox(height: Space.xxs),
              Text('Make sure all four corners and the text are clearly visible.', style: ctx.text.bodySmall),
              const SizedBox(height: Space.lg),
              Row(
                children: [
                  for (final (i, s) in const [
                    ('camera', Icons.photo_camera_outlined, 'Camera'),
                    ('gallery', Icons.photo_library_outlined, 'Gallery'),
                    ('pdf', Icons.picture_as_pdf_outlined, 'PDF file'),
                  ].indexed) ...[
                    if (i > 0) const SizedBox(width: Space.sm),
                    Expanded(
                      child: Reveal(
                        index: i,
                        child: _SourceTile(icon: s.$2, label: s.$3, onTap: () => Navigator.pop(ctx, s.$1)),
                      ),
                    ),
                  ],
                ],
              ),
            ],
          ),
        ),
      ),
    );
    if (source == null) return;
    try {
      final file = source == 'pdf' ? await pickFile() : await pickImage(camera: source == 'camera');
      if (file == null || !mounted) return;
      setState(() {
        _picked[docType] = file;
        f.attached.add(docType);
        f.documents.remove(docType); // a new file replaces any earlier upload
        _error = null;
      });
    } catch (e) {
      if (mounted) setState(() => _error = ApiException.from(e).message);
    }
  }

  Future<void> _submit(bool needsFssai) async {
    setState(() => _triedSubmit = true);
    if (f.problems(needsFssai: needsFssai).isNotEmpty) return;
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      final api = ref.read(apiProvider);
      await uploadPicked<PickedFile>(
        _picked,
        f.documents,
        (_, file) => uploadMedia(
          api,
          MediaPurpose.kycDocument,
          file,
          onProgress: (p) {
            if (mounted) setState(() => _progress = p);
          },
        ),
        onStep: (i, n, t) => setState(() {
          _step = 'Uploading ${_picked[t]!.name} ($i of $n)';
          _progress = 0;
          _uploading = t;
          _upIndex = i;
          _upTotal = n;
        }),
      );
      setState(() {
        _step = 'Submitting…';
        _uploading = null;
      });
      final id = await submitOnboarding(ref, f.toJson(), _key);
      await ref.read(sessionProvider.notifier).selectVendor(id); // router → Home ("Under verification")
    } catch (e) {
      if (mounted) setState(() => _error = ApiException.from(e).message);
    } finally {
      if (mounted) {
        setState(() {
          _busy = false;
          _step = null;
          _uploading = null;
        });
      }
    }
  }

  Future<void> _pickTime(String day, bool open) async {
    final cur = f.hours[day]!;
    final parts = (open ? cur.open : cur.close).split(':');
    final picked = await showTimePicker(
      context: context,
      initialTime: TimeOfDay(hour: int.parse(parts[0]), minute: int.parse(parts[1])),
    );
    if (picked == null) return;
    final v = '${picked.hour.toString().padLeft(2, '0')}:${picked.minute.toString().padLeft(2, '0')}';
    setState(() => f.hours[day] = open ? (open: v, close: cur.close) : (open: cur.open, close: v));
  }

  Widget _section(int index, String title, String hint, bool done, List<Widget> children) => Reveal(
    index: index,
    child: Padding(
      padding: const EdgeInsets.only(bottom: Space.md),
      child: Card(
        child: Padding(
          padding: const EdgeInsets.fromLTRB(Space.md, Space.md, Space.md, Space.xs),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Row(
                children: [
                  _SectionMark(number: index, done: done),
                  const SizedBox(width: Space.sm),
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(title, style: context.text.titleMedium),
                        Text(hint, style: context.text.bodySmall),
                      ],
                    ),
                  ),
                ],
              ),
              const SizedBox(height: Space.md),
              ...children,
            ],
          ),
        ),
      ),
    ),
  );

  Widget _text(
    String label,
    String value,
    ValueChanged<String> onChanged, {
    TextInputType? type,
    List<TextInputFormatter>? formatters,
    String? helper,
    TextCapitalization caps = TextCapitalization.none,
    bool obscure = false,
  }) => Padding(
    padding: const EdgeInsets.only(bottom: Space.sm),
    child: TextFormField(
      initialValue: value,
      keyboardType: type,
      inputFormatters: formatters,
      textCapitalization: caps,
      obscureText: obscure,
      style: type == TextInputType.number ? const TextStyle(fontFeatures: tabular) : null,
      decoration: InputDecoration(labelText: label, helperText: helper, helperMaxLines: 2),
      onChanged: (v) => setState(() => onChanged(v)),
    ),
  );

  Widget _doc(String docType, String label) {
    final file = _picked[docType];
    final uploaded = f.documents.containsKey(docType);
    final uploadingNow = _uploading == docType;
    return Padding(
      padding: const EdgeInsets.only(bottom: Space.sm),
      child: _DocTile(
        label: label,
        file: file,
        uploaded: uploaded,
        progress: uploadingNow ? _progress : null,
        missing: _triedSubmit && file == null && !uploaded,
        onTap: _busy ? null : () => _attach(docType, label),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final cats = ref.watch(categoriesProvider).value ?? const <CategoryOption>[];
    final cities = ref.watch(citiesProvider).value ?? const <City>[];
    final needsFssai = _needsFssai(cats);
    final problems = f.problems(needsFssai: needsFssai);
    final digits = [FilteringTextInputFormatter.digitsOnly];
    bool clear(List<String> keys) => !problems.any((p) => keys.any(p.contains));

    final sections = <bool>[
      clear(['business name', 'category']),
      clear(['city', 'business address', 'PIN']),
      clear(['day a week', 'closing time']),
      clear(['holder', 'account number', 'Account numbers', 'IFSC', 'cheque']),
      clear(['Aadhaar', 'PAN']),
      clear(['GST']),
      if (needsFssai) clear(['FSSAI']),
    ];
    final doneCount = sections.where((d) => d).length;
    final overall = _upTotal == 0 ? null : ((_upIndex - 1) + _progress) / _upTotal;

    return ListView(
      padding: const EdgeInsets.fromLTRB(Space.md, Space.xs, Space.md, Space.xl),
      children: [
        Reveal(
          child: Padding(
            padding: const EdgeInsets.fromLTRB(Space.xxs, Space.xs, Space.xxs, Space.lg),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text('Complete your business details', style: context.text.headlineSmall),
                const SizedBox(height: Space.xxs),
                Text('We verify these before customers can book you. It takes about 5 minutes.', style: context.text.bodyMedium?.copyWith(color: context.tokens.muted)),
                const SizedBox(height: Space.md),
                Row(
                  children: [
                    Expanded(child: SmoothProgress(value: doneCount / sections.length)),
                    const SizedBox(width: Space.sm),
                    Text('$doneCount of ${sections.length} done', style: context.text.labelMedium?.copyWith(fontFeatures: tabular)),
                  ],
                ),
              ],
            ),
          ),
        ),
        _section(1, 'Business', 'What you are called and what you offer', sections[0], [
          _text('Business name', f.businessName, (v) => f.businessName = v, caps: TextCapitalization.words),
          DropdownButtonFormField<String>(
            initialValue: f.legalType,
            decoration: const InputDecoration(labelText: 'Business type'),
            borderRadius: Radii.rControl,
            items: [for (final l in legalTypes) DropdownMenuItem(value: l, child: Text(humanize(l)))],
            onChanged: (v) => setState(() => f.legalType = v ?? f.legalType),
          ),
          const SizedBox(height: Space.md),
          Text('Categories', style: context.text.labelMedium?.copyWith(color: context.tokens.muted)),
          const SizedBox(height: Space.xs),
          Wrap(
            spacing: Space.xs,
            runSpacing: Space.xs,
            children: [
              for (final c in cats)
                FilterChip(
                  label: Text(c.name),
                  selected: f.categoryIds.contains(c.id),
                  onSelected: (on) => setState(() => on ? f.categoryIds.add(c.id) : f.categoryIds.remove(c.id)),
                ),
            ],
          ),
          const SizedBox(height: Space.sm),
        ]),
        _section(2, 'Location', 'Where customers find you', sections[1], [
          DropdownButtonFormField<String>(
            initialValue: f.cityId,
            decoration: const InputDecoration(labelText: 'City', prefixIcon: Icon(Icons.location_city_outlined)),
            borderRadius: Radii.rControl,
            items: [for (final c in cities) DropdownMenuItem(value: c.id, child: Text(c.name))],
            onChanged: (v) => setState(() => f.cityId = v),
          ),
          const SizedBox(height: Space.sm),
          _text('Address (building, street)', f.line1, (v) => f.line1 = v, type: TextInputType.streetAddress),
          _text('Area / landmark (optional)', f.line2, (v) => f.line2 = v),
          _text('PIN code', f.postalCode, (v) => f.postalCode = v, type: TextInputType.number, formatters: [...digits, LengthLimitingTextInputFormatter(6)]),
        ]),
        _section(3, 'Working time', 'Customers can request bookings in these hours', sections[2], [
          for (final d in OnboardingForm.days)
            _DayRow(
              name: OnboardingForm.dayNames[d]!,
              hours: f.hours[d],
              onToggle: (on) => setState(() => f.hours[d] = on ? (open: '09:00', close: '18:00') : null),
              onOpen: () => _pickTime(d, true),
              onClose: () => _pickTime(d, false),
            ),
          const SizedBox(height: Space.xs),
        ]),
        _section(4, 'Bank account (for payouts)', 'Your earnings are paid here', sections[3], [
          _text('Account holder name', f.holderName, (v) => f.holderName = v, caps: TextCapitalization.words),
          _text('Account number', f.accountNo, (v) => f.accountNo = v, type: TextInputType.number, formatters: [...digits, LengthLimitingTextInputFormatter(18)]),
          _text('Confirm account number', f.accountConfirm, (v) => f.accountConfirm = v, type: TextInputType.number, formatters: [...digits, LengthLimitingTextInputFormatter(18)]),
          _text('IFSC code', f.ifsc, (v) => f.ifsc = v, caps: TextCapitalization.characters, formatters: [LengthLimitingTextInputFormatter(11)]),
          _doc('BANK_PROOF', 'Cancelled cheque or passbook'),
        ]),
        _section(5, 'Identity', 'Kept private; used only to verify you', sections[4], [
          _text(
            'Aadhaar — last 4 digits only',
            f.aadhaarLast4,
            (v) => f.aadhaarLast4 = v,
            type: TextInputType.number,
            formatters: [...digits, LengthLimitingTextInputFormatter(4)],
            helper: 'For your privacy we never store the full Aadhaar number',
          ),
          _doc('ID_PROOF', 'Aadhaar card photo'),
          _text('PAN', f.pan, (v) => f.pan = v, caps: TextCapitalization.characters, formatters: [LengthLimitingTextInputFormatter(10)]),
          _doc('PAN', 'PAN card photo'),
        ]),
        _section(6, 'GST (optional)', 'Only if you are GST registered', sections[5], [
          _text(
            'GSTIN',
            f.gstin,
            (v) => f.gstin = v,
            caps: TextCapitalization.characters,
            formatters: [LengthLimitingTextInputFormatter(15)],
            helper: 'Leave empty if you are not GST registered',
          ),
          Collapse(show: f.hasGstin, child: _doc('GST_CERT', 'GST registration certificate')),
        ]),
        if (needsFssai)
          _section(7, 'Food licence (FSSAI)', 'Needed because you offer food services', sections[6], [
            _text('FSSAI licence number', f.fssaiNo, (v) => f.fssaiNo = v, type: TextInputType.number, formatters: [...digits, LengthLimitingTextInputFormatter(14)]),
            _doc('FSSAI', 'FSSAI licence'),
          ]),
        Collapse(
          show: _triedSubmit && problems.isNotEmpty,
          child: Padding(
            padding: const EdgeInsets.only(bottom: Space.md),
            child: Material(
              color: context.tokens.dangerSoft,
              borderRadius: Radii.rCard,
              child: Padding(
                padding: const EdgeInsets.all(Space.md),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Row(
                      children: [
                        Icon(Icons.checklist_rtl, color: context.tokens.danger, size: 20),
                        const SizedBox(width: Space.xs),
                        Text('Please complete:', style: context.text.titleSmall?.copyWith(color: context.tokens.onDangerSoft)),
                      ],
                    ),
                    const SizedBox(height: Space.xs),
                    for (final p in problems)
                      Padding(
                        padding: const EdgeInsets.only(top: 3),
                        child: Text('• $p', style: context.text.bodyMedium?.copyWith(color: context.tokens.onDangerSoft)),
                      ),
                  ],
                ),
              ),
            ),
          ),
        ),
        Collapse(
          show: _error != null,
          child: Padding(
            padding: const EdgeInsets.only(bottom: Space.md),
            child: InfoBanner(icon: Icons.error_outline, tone: Tone.danger, text: _error ?? ''),
          ),
        ),
        Collapse(
          show: _busy && _step != null,
          child: Padding(
            padding: const EdgeInsets.only(bottom: Space.md),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Text(
                  _step ?? '',
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: context.text.labelMedium?.copyWith(fontFeatures: tabular),
                ),
                const SizedBox(height: Space.xs),
                SmoothProgress(value: (_step ?? '').startsWith('Uploading') ? overall : null),
              ],
            ),
          ),
        ),
        PrimaryButton(
          label: _busy ? 'Please wait…' : 'Submit for verification',
          icon: Icons.verified_user_outlined,
          busy: _busy,
          onPressed: _busy ? null : () => _submit(needsFssai),
        ),
        const SizedBox(height: Space.xs),
        Text('Files upload when you submit.', textAlign: TextAlign.center, style: context.text.bodySmall),
      ],
    );
  }
}

/// Numbered circle that turns into a check once the section has nothing left to fix.
class _SectionMark extends StatelessWidget {
  const _SectionMark({required this.number, required this.done});
  final int number;
  final bool done;

  @override
  Widget build(BuildContext context) {
    final cs = context.colors;
    final tk = context.tokens;
    return AnimatedContainer(
      duration: Motion.of(context, Motion.medium),
      curve: Motion.standard,
      width: 32,
      height: 32,
      alignment: Alignment.center,
      decoration: BoxDecoration(shape: BoxShape.circle, color: done ? tk.success : cs.surfaceContainerHigh),
      child: AnimatedSwitcher(
        duration: Motion.of(context, Motion.medium),
        transitionBuilder: (c, a) => ScaleTransition(
          scale: CurvedAnimation(parent: a, curve: Motion.spring),
          child: c,
        ),
        child: done
            ? const Icon(Icons.check, key: ValueKey('done'), size: 18, color: Colors.white)
            : Text(
                '$number',
                key: const ValueKey('n'),
                style: context.text.labelLarge?.copyWith(color: tk.muted),
              ),
      ),
    );
  }
}

class _DayRow extends StatelessWidget {
  const _DayRow({required this.name, required this.hours, required this.onToggle, required this.onOpen, required this.onClose});
  final String name;
  final ({String open, String close})? hours;
  final ValueChanged<bool> onToggle;
  final VoidCallback onOpen, onClose;

  @override
  Widget build(BuildContext context) {
    final h = hours;
    Widget time(String v, VoidCallback onTap) => Material(
      color: context.colors.surfaceContainerHigh,
      borderRadius: Radii.rSm,
      child: InkWell(
        borderRadius: Radii.rSm,
        onTap: onTap,
        child: Padding(
          padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 6),
          child: Text(v, style: context.text.labelLarge?.copyWith(fontFeatures: tabular)),
        ),
      ),
    );
    return SizedBox(
      height: 48,
      child: Row(
        children: [
          SizedBox(
            width: 56,
            child: Text(
              name.substring(0, 3),
              semanticsLabel: name,
              style: context.text.bodyMedium?.copyWith(fontWeight: h != null ? FontWeight.w600 : FontWeight.w400),
            ),
          ),
          Transform.scale(
            scale: .85,
            child: Switch(value: h != null, onChanged: onToggle),
          ),
          const SizedBox(width: Space.xs),
          Expanded(
            child: FadeSwitch(
              alignment: Alignment.centerLeft,
              axisOffset: 0,
              child: h != null
                  ? FittedBox(
                      key: const ValueKey('open'),
                      fit: BoxFit.scaleDown,
                      alignment: Alignment.centerLeft,
                      child: Row(
                        mainAxisSize: MainAxisSize.min,
                        children: [
                          time(h.open, onOpen),
                          Padding(
                            padding: const EdgeInsets.symmetric(horizontal: 6),
                            child: Text('–', style: context.text.bodyMedium),
                          ),
                          time(h.close, onClose),
                        ],
                      ),
                    )
                  : Text(
                      'Closed',
                      key: const ValueKey('closed'),
                      style: context.text.bodyMedium?.copyWith(color: context.tokens.muted),
                    ),
            ),
          ),
        ],
      ),
    );
  }
}

/// A document slot: empty → tap to add; picked → thumbnail + name; uploading → inline progress; uploaded → tick.
class _DocTile extends StatelessWidget {
  const _DocTile({required this.label, required this.file, required this.uploaded, required this.progress, required this.missing, required this.onTap});
  final String label;
  final PickedFile? file;
  final bool uploaded, missing;
  final double? progress;
  final VoidCallback? onTap;

  @override
  Widget build(BuildContext context) {
    final cs = context.colors;
    final tk = context.tokens;
    final f = file;
    final isImage = f != null && f.mime.startsWith('image/');
    final border = missing ? tk.danger : (f != null ? tk.success.withValues(alpha: .5) : tk.hairline);
    Widget thumb;
    if (isImage) {
      thumb = ClipRRect(
        borderRadius: Radii.rSm,
        child: Image.memory(f.bytes, width: 48, height: 48, fit: BoxFit.cover, cacheWidth: 144),
      );
    } else if (f != null) {
      thumb = const IconTile(Icons.picture_as_pdf_outlined, tone: Tone.danger, size: 48);
    } else {
      thumb = const IconTile(Icons.upload_file_outlined, size: 48);
    }
    return AnimatedContainer(
      duration: Motion.of(context, Motion.medium),
      decoration: BoxDecoration(
        color: f != null ? tk.successSoft.withValues(alpha: .35) : cs.surfaceContainerLow,
        borderRadius: Radii.rControl,
        border: Border.all(color: border, width: missing ? 1.4 : 1),
      ),
      child: Material(
        type: MaterialType.transparency,
        child: InkWell(
          borderRadius: Radii.rControl,
          onTap: onTap,
          child: Padding(
            padding: const EdgeInsets.all(Space.sm),
            child: Column(
              children: [
                Row(
                  children: [
                    AnimatedSwitcher(
                      duration: Motion.of(context, Motion.medium),
                      transitionBuilder: (c, a) => ScaleTransition(
                        scale: CurvedAnimation(parent: a, curve: Motion.spring),
                        child: FadeTransition(opacity: a, child: c),
                      ),
                      child: KeyedSubtree(key: ValueKey(f?.name ?? ''), child: thumb),
                    ),
                    const SizedBox(width: Space.sm),
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(label, style: context.text.titleSmall),
                          const SizedBox(height: 2),
                          Text(f?.name ?? 'Camera, gallery or PDF, up to 10 MB', maxLines: 1, overflow: TextOverflow.ellipsis, style: context.text.bodySmall),
                        ],
                      ),
                    ),
                    const SizedBox(width: Space.xs),
                    if (uploaded)
                      Icon(Icons.cloud_done_outlined, color: tk.success, semanticLabel: 'Uploaded')
                    else
                      TextButton(onPressed: onTap, child: Text(f != null ? 'Change' : 'Upload')),
                  ],
                ),
                Collapse(
                  show: progress != null,
                  child: Padding(
                    padding: const EdgeInsets.only(top: Space.sm),
                    child: SmoothProgress(value: progress == 0 ? null : progress, minHeight: 4),
                  ),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}

class _SourceTile extends StatelessWidget {
  const _SourceTile({required this.icon, required this.label, required this.onTap});
  final IconData icon;
  final String label;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) => PressScale(
    child: Material(
      color: context.colors.surfaceContainerHigh,
      borderRadius: Radii.rCard,
      child: InkWell(
        borderRadius: Radii.rCard,
        onTap: onTap,
        child: Padding(
          padding: const EdgeInsets.symmetric(vertical: Space.lg),
          child: Column(
            children: [
              IconTile(icon, size: 44),
              const SizedBox(height: Space.xs),
              Text(label, style: context.text.labelLarge),
            ],
          ),
        ),
      ),
    ),
  );
}
