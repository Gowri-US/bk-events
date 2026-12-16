/// Everything the partner fills on the "Complete your business details" screen.
/// Mirrors POST /vendor/onboarding; `problems()` drives the Submit button.
class OnboardingForm {
  static const days = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];
  static const dayNames = {'mon': 'Monday', 'tue': 'Tuesday', 'wed': 'Wednesday', 'thu': 'Thursday', 'fri': 'Friday', 'sat': 'Saturday', 'sun': 'Sunday'};

  String businessName = '';
  String legalType = 'PROPRIETORSHIP';
  final Set<String> categoryIds = {};
  String? cityId;
  String line1 = '';
  String line2 = '';
  String postalCode = '';

  /// null = closed that day. Default: Monday–Saturday 9 AM–6 PM.
  final Map<String, ({String open, String close})?> hours = {
    for (final d in days) d: d == 'sun' ? null : (open: '09:00', close: '18:00'),
  };

  String holderName = '';
  String accountNo = '';
  String accountConfirm = '';
  String ifsc = '';
  String pan = '';
  String gstin = '';
  String fssaiNo = '';
  String aadhaarLast4 = '';

  /// doc type (ID_PROOF, PAN, BANK_PROOF, GST_CERT, FSSAI) → uploaded media id.
  final Map<String, String> documents = {};

  /// Doc types the partner picked a file for; the files are uploaded only when they tap Submit.
  final Set<String> attached = {};

  bool _has(String docType) => documents.containsKey(docType) || attached.contains(docType);

  bool get hasGstin => gstin.trim().isNotEmpty;

  /// User-facing messages for whatever still blocks submission; empty = ready.
  List<String> problems({required bool needsFssai}) => [
        if (businessName.trim().length < 2) 'Enter the business name',
        if (categoryIds.isEmpty) 'Choose at least one category',
        if (cityId == null) 'Choose your city',
        if (line1.trim().length < 5) 'Enter the business address',
        if (!RegExp(r'^\d{6}$').hasMatch(postalCode.trim())) 'Enter a 6-digit PIN code',
        if (hours.values.every((h) => h == null)) 'Open at least one day a week',
        for (final d in days)
          if (hours[d] != null && hours[d]!.close.compareTo(hours[d]!.open) <= 0) '${dayNames[d]}: closing time must be after opening time',
        if (holderName.trim().length < 2) 'Enter the account holder name',
        if (!RegExp(r'^\d{9,18}$').hasMatch(accountNo)) 'Enter a 9–18 digit account number',
        if (accountConfirm != accountNo) 'Account numbers do not match',
        if (!RegExp(r'^[A-Z]{4}0[A-Z0-9]{6}$').hasMatch(ifsc.trim().toUpperCase())) 'Enter a valid IFSC code',
        if (!RegExp(r'^[A-Z]{5}\d{4}[A-Z]$').hasMatch(pan.trim().toUpperCase())) 'Enter a valid PAN',
        if (hasGstin && !RegExp(r'^\d{2}[A-Z]{5}\d{4}[A-Z][A-Z\d]Z[A-Z\d]$').hasMatch(gstin.trim().toUpperCase())) 'Enter a valid GSTIN',
        if (!RegExp(r'^\d{4}$').hasMatch(aadhaarLast4)) 'Enter only the last 4 digits of Aadhaar',
        if (!_has('ID_PROOF')) 'Add a photo of the Aadhaar card',
        if (!_has('PAN')) 'Add a photo of the PAN card',
        if (!_has('BANK_PROOF')) 'Add a cancelled cheque or passbook photo',
        if (hasGstin && !_has('GST_CERT')) 'Add the GST certificate',
        if (needsFssai && !RegExp(r'^\d{14}$').hasMatch(fssaiNo.trim())) 'Enter the 14-digit FSSAI licence number',
        if (needsFssai && !_has('FSSAI')) 'Add the FSSAI licence',
      ];

  Map<String, dynamic> toJson() => {
        'business_name': businessName.trim(),
        'legal_type': legalType,
        'category_ids': categoryIds.toList(),
        'city_id': cityId,
        'address': {'line1': line1.trim(), if (line2.trim().isNotEmpty) 'line2': line2.trim(), 'postal_code': postalCode.trim()},
        'working_hours': {for (final d in days) d: hours[d] == null ? null : {'open': hours[d]!.open, 'close': hours[d]!.close}},
        'bank': {'holder_name': holderName.trim(), 'account_no': accountNo, 'account_no_confirm': accountConfirm, 'ifsc': ifsc.trim().toUpperCase()},
        'pan': pan.trim().toUpperCase(),
        if (hasGstin) 'gstin': gstin.trim().toUpperCase(),
        if (fssaiNo.trim().isNotEmpty) 'fssai_no': fssaiNo.trim(),
        'aadhaar_last4': aadhaarLast4,
        'documents': [for (final e in documents.entries) {'doc_type': e.key, 'media_id': e.value}],
      };
}

/// Uploads each picked file whose doc type has no media id yet, in order, filling [uploaded].
/// Already-uploaded ones are skipped, so retrying a failed Submit never sends a file twice.
Future<void> uploadPicked<T>(Map<String, T> picked, Map<String, String> uploaded, Future<String> Function(String docType, T file) upload,
    {void Function(int index, int total, String docType)? onStep}) async {
  final todo = picked.keys.where((k) => !uploaded.containsKey(k)).toList();
  for (var i = 0; i < todo.length; i++) {
    onStep?.call(i + 1, todo.length, todo[i]);
    uploaded[todo[i]] = await upload(todo[i], picked[todo[i]] as T);
  }
}
