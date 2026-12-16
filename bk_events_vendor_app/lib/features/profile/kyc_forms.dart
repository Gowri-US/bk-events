import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:geolocator/geolocator.dart';

import '../../core/api/api_exception.dart';
import '../../core/api/media_upload.dart';
import '../../core/format.dart';
import '../../core/providers.dart';
import '../../core/widgets/common.dart';
import '../business/business_repository.dart';
import 'profile_repository.dart';

final _pan = RegExp(r'^[A-Z]{5}[0-9]{4}[A-Z]$');
final _gstin = RegExp(r'^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$');
final _ifsc = RegExp(r'^[A-Z]{4}0[A-Z0-9]{6}$');

class _Upper extends TextInputFormatter {
  @override
  TextEditingValue formatEditUpdate(TextEditingValue o, TextEditingValue n) => n.copyWith(text: n.text.toUpperCase());
}

/// Step 1: business name, contact, address, city and location pin.
class BusinessDetailsForm extends ConsumerStatefulWidget {
  const BusinessDetailsForm({super.key, required this.profile});
  final VendorProfile profile;
  @override
  ConsumerState<BusinessDetailsForm> createState() => _BusinessDetailsFormState();
}

class _BusinessDetailsFormState extends ConsumerState<BusinessDetailsForm> {
  late final p = widget.profile;
  late final _name = TextEditingController(text: p.businessName);
  late final _desc = TextEditingController(text: p.descriptionEn);
  late final _phone = TextEditingController(text: (p.phone ?? '').replaceFirst('+91', ''));
  late final _email = TextEditingController(text: p.email ?? '');
  late final _line1 = TextEditingController(text: '${p.address['line1'] ?? ''}');
  late final _line2 = TextEditingController(text: '${p.address['line2'] ?? ''}');
  late final _locality = TextEditingController(text: '${p.address['locality'] ?? ''}');
  late final _pin = TextEditingController(text: '${p.address['postal_code'] ?? ''}');
  late final _lat = TextEditingController(text: p.lat?.toStringAsFixed(6) ?? '');
  late final _lng = TextEditingController(text: p.lng?.toStringAsFixed(6) ?? '');
  late String _legal = p.legalType;
  late String? _city = p.cityId;
  bool _busy = false, _locating = false;

  @override
  void dispose() {
    for (final c in [_name, _desc, _phone, _email, _line1, _line2, _locality, _pin, _lat, _lng]) {
      c.dispose();
    }
    super.dispose();
  }

  Future<void> _locate() async {
    setState(() => _locating = true);
    try {
      var perm = await Geolocator.checkPermission();
      if (perm == LocationPermission.denied) perm = await Geolocator.requestPermission();
      if (perm == LocationPermission.denied || perm == LocationPermission.deniedForever) {
        throw ApiException(null, 'PERMISSION', 'Location permission is off. Enter the coordinates manually or allow location in settings.');
      }
      final pos = await Geolocator.getCurrentPosition(locationSettings: const LocationSettings(accuracy: LocationAccuracy.high));
      setState(() {
        _lat.text = pos.latitude.toStringAsFixed(6);
        _lng.text = pos.longitude.toStringAsFixed(6);
      });
    } catch (e) {
      if (mounted) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(ApiException.from(e).message)));
    } finally {
      if (mounted) setState(() => _locating = false);
    }
  }

  bool get _valid {
    final lat = double.tryParse(_lat.text), lng = double.tryParse(_lng.text);
    final phone = _phone.text.trim();
    return _name.text.trim().length >= 2 &&
        _line1.text.trim().isNotEmpty &&
        RegExp(r'^\d{6}$').hasMatch(_pin.text.trim()) &&
        _city != null &&
        lat != null &&
        lat.abs() <= 90 &&
        lng != null &&
        lng.abs() <= 180 &&
        (phone.isEmpty || RegExp(r'^[6-9]\d{9}$').hasMatch(phone)) &&
        (_email.text.trim().isEmpty || _email.text.contains('@'));
  }

  Future<void> _save() async {
    setState(() => _busy = true);
    final nav = Navigator.of(context);
    final ok = await runAction(
      context,
      () => ProfileActions(ref).update({
        if (p.kycEditable) 'business_name': _name.text.trim(),
        if (p.kycEditable) 'legal_type': _legal,
        'description': _desc.text.trim().isEmpty ? null : {'en': _desc.text.trim()},
        'phone': _phone.text.trim().isEmpty ? null : '+91${_phone.text.trim()}',
        'email': _email.text.trim().isEmpty ? null : _email.text.trim(),
        'address': {
          'line1': _line1.text.trim(),
          if (_line2.text.trim().isNotEmpty) 'line2': _line2.text.trim(),
          if (_locality.text.trim().isNotEmpty) 'locality': _locality.text.trim(),
          'postal_code': _pin.text.trim(),
        },
        'city_id': _city,
        'lat': double.parse(_lat.text),
        'lng': double.parse(_lng.text),
      }),
      success: 'Saved',
    );
    if (mounted) setState(() => _busy = false);
    if (ok) nav.pop();
  }

  @override
  Widget build(BuildContext context) {
    final cities = ref.watch(citiesProvider);
    void changed(_) => setState(() {});
    return Scaffold(
      appBar: AppBar(title: const Text('Business details')),
      body: ListView(
        padding: const EdgeInsets.fromLTRB(Space.gutter, Space.xs, Space.gutter, Space.xxl),
        children: [
          TextField(
            controller: _name,
            enabled: p.kycEditable,
            maxLength: 150,
            decoration: const InputDecoration(labelText: 'Business name'),
            onChanged: changed,
          ),
          DropdownButtonFormField<String>(
            initialValue: _legal,
            decoration: const InputDecoration(labelText: 'Business type'),
            items: [for (final l in legalTypes) DropdownMenuItem(value: l, child: Text(humanize(l)))],
            onChanged: p.kycEditable ? (v) => setState(() => _legal = v ?? _legal) : null,
          ),
          const SizedBox(height: 12),
          TextField(
            controller: _desc,
            maxLines: 3,
            maxLength: 2000,
            decoration: const InputDecoration(labelText: 'About your business (shown to customers)'),
          ),
          TextField(
            controller: _phone,
            keyboardType: TextInputType.phone,
            inputFormatters: [FilteringTextInputFormatter.digitsOnly, LengthLimitingTextInputFormatter(10)],
            decoration: const InputDecoration(labelText: 'Business phone', prefixText: '+91 '),
            onChanged: changed,
          ),
          const SizedBox(height: 12),
          TextField(
            controller: _email,
            keyboardType: TextInputType.emailAddress,
            decoration: const InputDecoration(labelText: 'Business email'),
            onChanged: changed,
          ),
          const SizedBox(height: 20),
          const SectionHeader('Address'),
          const SizedBox(height: 8),
          TextField(
            controller: _line1,
            decoration: const InputDecoration(labelText: 'Building, street'),
            onChanged: changed,
          ),
          const SizedBox(height: 12),
          TextField(
            controller: _line2,
            decoration: const InputDecoration(labelText: 'Landmark (optional)'),
          ),
          const SizedBox(height: 12),
          TextField(
            controller: _locality,
            decoration: const InputDecoration(labelText: 'Locality'),
          ),
          const SizedBox(height: 12),
          TextField(
            controller: _pin,
            keyboardType: TextInputType.number,
            inputFormatters: [FilteringTextInputFormatter.digitsOnly, LengthLimitingTextInputFormatter(6)],
            decoration: const InputDecoration(labelText: 'PIN code'),
            onChanged: changed,
          ),
          const SizedBox(height: 12),
          AsyncView(
            value: cities,
            onRetry: () => ref.invalidate(citiesProvider),
            builder: (list) => DropdownButtonFormField<String>(
              initialValue: list.any((c) => c.id == _city) ? _city : null,
              decoration: const InputDecoration(labelText: 'City'),
              items: [for (final c in list) DropdownMenuItem(value: c.id, child: Text(c.name))],
              onChanged: (v) => setState(() => _city = v),
            ),
          ),
          const SizedBox(height: 20),
          const SectionHeader('Location pin'),
          Text('Used for "near me" search and travel distance. Stand at your venue or copy the coordinates from Google Maps.', style: context.text.bodySmall),
          const SizedBox(height: 8),
          Row(
            children: [
              Expanded(
                child: TextField(
                  controller: _lat,
                  keyboardType: const TextInputType.numberWithOptions(decimal: true, signed: true),
                  decoration: const InputDecoration(labelText: 'Latitude'),
                  onChanged: changed,
                ),
              ),
              const SizedBox(width: 8),
              Expanded(
                child: TextField(
                  controller: _lng,
                  keyboardType: const TextInputType.numberWithOptions(decimal: true, signed: true),
                  decoration: const InputDecoration(labelText: 'Longitude'),
                  onChanged: changed,
                ),
              ),
            ],
          ),
          const SizedBox(height: 8),
          PressScale(
            child: OutlinedButton.icon(
              onPressed: _locating ? null : _locate,
              icon: const Icon(Icons.my_location),
              label: Text(_locating ? 'Locating…' : 'Use my current location'),
            ),
          ),
          const SizedBox(height: 24),
          PrimaryButton(busy: _busy, onPressed: _valid && !_busy ? _save : null, label: _busy ? 'Saving…' : 'Save'),
        ],
      ),
    );
  }
}

/// Step 2: PAN (stored encrypted; only last 4 shown), GSTIN (checked against the PAN), FSSAI.
class TaxIdsForm extends ConsumerStatefulWidget {
  const TaxIdsForm({super.key, required this.profile});
  final VendorProfile profile;
  @override
  ConsumerState<TaxIdsForm> createState() => _TaxIdsFormState();
}

class _TaxIdsFormState extends ConsumerState<TaxIdsForm> {
  late final p = widget.profile;
  final _panCtl = TextEditingController();
  late final _gst = TextEditingController(text: p.gstin ?? '');
  late final _fssai = TextEditingController(text: p.fssai ?? '');
  late bool _hasGst = p.gstin != null;
  bool _busy = false;

  @override
  void dispose() {
    _panCtl.dispose();
    _gst.dispose();
    _fssai.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final panOk = _panCtl.text.isEmpty ? p.panLast4 != null : _pan.hasMatch(_panCtl.text);
    final gstOk = !_hasGst || _gst2Ok;
    final fssaiOk = _fssai.text.isEmpty || RegExp(r'^\d{14}$').hasMatch(_fssai.text);
    return Scaffold(
      appBar: AppBar(title: const Text('Tax registrations')),
      body: ListView(
        padding: const EdgeInsets.fromLTRB(Space.gutter, Space.xs, Space.gutter, Space.xxl),
        children: [
          if (!p.kycEditable)
            const Padding(
              padding: EdgeInsets.only(bottom: Space.md),
              child: InfoBanner(icon: Icons.lock_outline, tone: Tone.neutral, text: 'Locked during review.'),
            ),
          TextField(
            controller: _panCtl,
            enabled: p.kycEditable,
            inputFormatters: [_Upper(), LengthLimitingTextInputFormatter(10)],
            decoration: InputDecoration(
              labelText: p.panLast4 == null ? 'PAN' : 'PAN (saved: ••••••${p.panLast4}; enter to replace)',
              errorText: _panCtl.text.isNotEmpty && !_pan.hasMatch(_panCtl.text) ? 'Format: ABCDE1234F' : null,
            ),
            onChanged: (_) => setState(() {}),
          ),
          SwitchListTile(
            contentPadding: EdgeInsets.zero,
            title: const Text('GST registered'),
            subtitle: const Text('If registered, GST is charged on your bookings and invoices carry your GSTIN.'),
            value: _hasGst,
            onChanged: p.kycEditable ? (v) => setState(() => _hasGst = v) : null,
          ),
          Collapse(
            show: _hasGst,
            child: TextField(
              controller: _gst,
              enabled: p.kycEditable,
              inputFormatters: [_Upper(), LengthLimitingTextInputFormatter(15)],
              decoration: InputDecoration(labelText: 'GSTIN', errorText: _gst.text.isNotEmpty && !_gst2Ok ? '15 characters, e.g. 32ABCDE1234F1Z5' : null),
              onChanged: (_) => setState(() {}),
            ),
          ),
          const SizedBox(height: 12),
          TextField(
            controller: _fssai,
            enabled: p.kycEditable,
            keyboardType: TextInputType.number,
            inputFormatters: [FilteringTextInputFormatter.digitsOnly, LengthLimitingTextInputFormatter(14)],
            decoration: InputDecoration(labelText: 'FSSAI licence no. (food services)', errorText: fssaiOk ? null : '14 digits'),
            onChanged: (_) => setState(() {}),
          ),
          const SizedBox(height: 24),
          PressScale(
            child: FilledButton(
              onPressed: p.kycEditable && panOk && gstOk && fssaiOk && !_busy
                  ? () async {
                      setState(() => _busy = true);
                      final nav = Navigator.of(context);
                      final ok = await runAction(
                        context,
                        () => ProfileActions(
                          ref,
                        ).update({if (_panCtl.text.isNotEmpty) 'pan': _panCtl.text, 'gstin': _hasGst ? _gst.text : null, 'fssai_no': _fssai.text.isEmpty ? null : _fssai.text}),
                        success: 'Saved',
                      );
                      if (mounted) setState(() => _busy = false);
                      if (ok) nav.pop();
                    }
                  : null,
              child: Text(_busy ? 'Saving…' : 'Save'),
            ),
          ),
        ],
      ),
    );
  }

  bool get _gst2Ok => _gstin.hasMatch(_gst.text);
}

/// Step 3: upload required documents (camera/gallery/PDF), see review status, replace rejected ones.
class DocumentsScreen extends ConsumerStatefulWidget {
  const DocumentsScreen({super.key, required this.gstRegistered});
  final bool gstRegistered;
  @override
  ConsumerState<DocumentsScreen> createState() => _DocumentsScreenState();
}

class _DocumentsScreenState extends ConsumerState<DocumentsScreen> {
  String? _uploading;
  double _progress = 0;

  Future<void> _upload(String type) async {
    PickedFile? file;
    try {
      file = await pickFile();
    } catch (e) {
      if (mounted) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(ApiException.from(e).message)));
      return;
    }
    if (file == null || !mounted) return;
    if (file.bytes.length > 10 * 1024 * 1024) {
      ScaffoldMessenger.of(context).showSnackBar(const SnackBar(content: Text('Files must be under 10 MB')));
      return;
    }
    setState(() {
      _uploading = type;
      _progress = 0;
    });
    final api = ref.read(apiProvider);
    final picked = file;
    await runAction(context, () async {
      final id = await uploadMedia(api, MediaPurpose.kycDocument, picked, onProgress: (p) => mounted ? setState(() => _progress = p) : null);
      await ProfileActions(ref).addDocument(type, id);
    }, success: 'Uploaded');
    if (mounted) setState(() => _uploading = null);
  }

  @override
  Widget build(BuildContext context) {
    final docs = ref.watch(documentsProvider);
    final ver = ref.watch(verificationProvider).value;
    final extra = [
      for (final m in ver?.missing ?? const <String>[])
        if (m.startsWith('documents.')) m.split(':').first.substring(10),
    ];
    final types = {...baseRequiredDocs(gstRegistered: widget.gstRegistered), ...extra, 'TRADE_LICENSE', 'OTHER'}.toList();
    return Scaffold(
      appBar: AppBar(title: const Text('Documents')),
      body: AsyncView(
        value: docs,
        onRetry: () => ref.invalidate(documentsProvider),
        builder: (list) => ListView(
          padding: const EdgeInsets.fromLTRB(Space.gutter, Space.xs, Space.gutter, Space.xxl),
          children: [
            const InfoBanner(icon: Icons.shield_outlined, tone: Tone.brand, text: 'Clear photos or PDFs, under 10 MB. Only our verification team can see them.'),
            const SizedBox(height: 12),
            for (final (i, type) in types.indexed)
              Reveal(
                index: i,
                child: Padding(
                  padding: const EdgeInsets.only(bottom: Space.sm),
                  child: _docTile(type, list.where((d) => d.type == type).toList()),
                ),
              ),
          ],
        ),
      ),
    );
  }

  Widget _docTile(String type, List<VendorDocument> docs) {
    final latest = docs.isEmpty ? null : (docs..sort((a, b) => b.createdAt.compareTo(a.createdAt))).first;
    final optional = type == 'TRADE_LICENSE' || type == 'OTHER';
    final uploading = _uploading == type;
    return Card(
      child: Padding(
        padding: const EdgeInsets.all(Space.md),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Row(
              children: [
                Expanded(child: Text('${docTypeLabels[type] ?? humanize(type)}${optional ? ' (optional)' : ''}', style: context.text.titleSmall)),
                if (latest != null) StatusChip(latest.status),
              ],
            ),
            if (latest?.reviewNote != null)
              Padding(
                padding: const EdgeInsets.only(top: Space.xxs),
                child: Text(latest!.reviewNote!, style: context.text.bodyMedium?.copyWith(color: context.colors.error)),
              ),
            if (latest != null) Text('Uploaded ${fmtDate(latest.createdAt)}', style: context.text.bodySmall),
            const SizedBox(height: 8),
            if (uploading)
              Padding(
                padding: const EdgeInsets.symmetric(vertical: Space.sm),
                child: SmoothProgress(value: _progress == 0 ? null : _progress),
              )
            else
              Row(
                children: [
                  PressScale(
                    child: OutlinedButton.icon(
                      onPressed: _uploading != null ? null : () => _upload(type),
                      icon: const Icon(Icons.upload_file),
                      label: Text(latest == null ? 'Upload' : 'Replace'),
                    ),
                  ),
                  const Spacer(),
                  if (latest != null && latest.status != 'APPROVED')
                    IconButton(
                      tooltip: 'Delete',
                      icon: const Icon(Icons.delete_outline),
                      onPressed: () => runAction(context, () => ProfileActions(ref).deleteDocument(latest.id), success: 'Deleted'),
                    ),
                ],
              ),
          ],
        ),
      ),
    );
  }
}

/// Step 4: bank accounts. Adding one needs an OTP to the owner's phone and starts a 24 h payout cooling period.
class BankAccountsScreen extends ConsumerWidget {
  const BankAccountsScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final banks = ref.watch(bankAccountsProvider);
    return Scaffold(
      appBar: AppBar(title: const Text('Bank account')),
      floatingActionButton: PressScale(
        child: FloatingActionButton.extended(
          icon: const Icon(Icons.add),
          label: const Text('Add account'),
          onPressed: () => Navigator.of(context).push(MaterialPageRoute<void>(builder: (_) => const _AddBankForm())),
        ),
      ),
      body: AsyncView(
        value: banks,
        onRetry: () => ref.invalidate(bankAccountsProvider),
        builder: (list) => list.isEmpty
            ? const EmptyState(icon: Icons.account_balance_outlined, title: 'No bank account yet', text: 'Add the account where you want your payouts.')
            : ListView(
                padding: const EdgeInsets.fromLTRB(Space.gutter, Space.xs, Space.gutter, Space.xxl),
                children: [
                  for (final (i, b) in list.indexed)
                    Reveal(
                      index: i,
                      child: Padding(
                        padding: const EdgeInsets.only(bottom: Space.sm),
                        child: Card(
                          child: ListTile(
                            leading: const IconTile(Icons.account_balance),
                            title: Text('${b.holder}  ••••${b.last4}', style: context.text.titleSmall?.copyWith(fontFeatures: tabular)),
                            subtitle: Text(
                              [
                                b.ifsc,
                                if (b.bankName != null) b.bankName!,
                                if (b.primary) 'primary',
                                if (b.coolingUntil != null && b.coolingUntil!.isAfter(DateTime.now())) 'payouts from ${fmtDateTime(b.coolingUntil)}',
                              ].join(', '),
                            ),
                            trailing: StatusChip(b.status),
                          ),
                        ),
                      ),
                    ),
                ],
              ),
      ),
    );
  }
}

class _AddBankForm extends ConsumerStatefulWidget {
  const _AddBankForm();
  @override
  ConsumerState<_AddBankForm> createState() => _AddBankFormState();
}

class _AddBankFormState extends ConsumerState<_AddBankForm> {
  final _holder = TextEditingController();
  final _acc = TextEditingController();
  final _acc2 = TextEditingController();
  final _ifscCtl = TextEditingController();
  final _bank = TextEditingController();
  final _code = TextEditingController();
  bool _otpSent = false, _busy = false;

  @override
  void dispose() {
    for (final c in [_holder, _acc, _acc2, _ifscCtl, _bank, _code]) {
      c.dispose();
    }
    super.dispose();
  }

  bool get _detailsOk => _holder.text.trim().length >= 2 && RegExp(r'^\d{9,18}$').hasMatch(_acc.text) && _acc.text == _acc2.text && _ifsc.hasMatch(_ifscCtl.text);

  Future<void> _go() async {
    setState(() => _busy = true);
    final actions = ProfileActions(ref);
    final nav = Navigator.of(context);
    if (!_otpSent) {
      final ok = await runAction(context, actions.sendBankOtp, success: 'Code sent to your registered phone');
      if (mounted) {
        setState(() {
          _otpSent = ok;
          _busy = false;
        });
      }
      return;
    }
    final ok = await runAction(
      context,
      () => actions.addBank(holder: _holder.text, accountNo: _acc.text, ifsc: _ifscCtl.text, bankName: _bank.text, code: _code.text),
      success: 'Bank account added',
    );
    if (mounted) setState(() => _busy = false);
    if (ok) nav.pop();
  }

  @override
  Widget build(BuildContext context) {
    void changed(_) => setState(() {});
    final digits = [FilteringTextInputFormatter.digitsOnly, LengthLimitingTextInputFormatter(18)];
    return Scaffold(
      appBar: AppBar(title: const Text('Add bank account')),
      body: ListView(
        padding: const EdgeInsets.fromLTRB(Space.gutter, Space.xs, Space.gutter, Space.xxl),
        children: [
          TextField(
            controller: _holder,
            enabled: !_otpSent,
            decoration: const InputDecoration(labelText: 'Account holder name (as in bank)'),
            onChanged: changed,
          ),
          const SizedBox(height: 12),
          TextField(
            controller: _acc,
            enabled: !_otpSent,
            obscureText: true,
            keyboardType: TextInputType.number,
            inputFormatters: digits,
            decoration: const InputDecoration(labelText: 'Account number'),
            onChanged: changed,
          ),
          const SizedBox(height: 12),
          TextField(
            controller: _acc2,
            enabled: !_otpSent,
            keyboardType: TextInputType.number,
            inputFormatters: digits,
            decoration: InputDecoration(labelText: 'Re-enter account number', errorText: _acc2.text.isNotEmpty && _acc2.text != _acc.text ? "Numbers don't match" : null),
            onChanged: changed,
          ),
          const SizedBox(height: 12),
          TextField(
            controller: _ifscCtl,
            enabled: !_otpSent,
            inputFormatters: [_Upper(), LengthLimitingTextInputFormatter(11)],
            decoration: InputDecoration(labelText: 'IFSC', errorText: _ifscCtl.text.length == 11 && !_ifsc.hasMatch(_ifscCtl.text) ? 'Invalid IFSC' : null),
            onChanged: changed,
          ),
          const SizedBox(height: 12),
          TextField(
            controller: _bank,
            enabled: !_otpSent,
            decoration: const InputDecoration(labelText: 'Bank name (optional)'),
          ),
          if (_otpSent) ...[
            const SizedBox(height: 16),
            TextField(
              controller: _code,
              autofocus: true,
              keyboardType: TextInputType.number,
              inputFormatters: [FilteringTextInputFormatter.digitsOnly, LengthLimitingTextInputFormatter(6)],
              decoration: const InputDecoration(labelText: 'OTP sent to your phone'),
              onChanged: changed,
            ),
          ],
          const SizedBox(height: 8),
          const InfoBanner(icon: Icons.schedule, tone: Tone.neutral, text: 'For your security, payouts to a new account start 24 hours after it is added.'),
          const SizedBox(height: 16),
          PrimaryButton(
            busy: _busy,
            onPressed: _busy || !_detailsOk || (_otpSent && _code.text.length != 6) ? null : _go,
            label: _busy ? 'Please wait…' : (_otpSent ? 'Verify & add' : 'Send OTP'),
          ),
        ],
      ),
    );
  }
}
