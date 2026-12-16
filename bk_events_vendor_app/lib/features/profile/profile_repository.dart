import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../core/format.dart';
import '../../core/providers.dart';
import '../business/business_repository.dart';

class VendorProfile {
  VendorProfile(this.json);
  final Map<String, dynamic> json;

  String get status => json['status'] as String;
  String get role => json['role'] as String? ?? '';
  String get businessName => json['business_name'] as String? ?? '';
  String? get logoUrl => json['logo_url'] as String?;
  String get legalType => json['legal_type'] as String? ?? 'PROPRIETORSHIP';
  String? get phone => json['phone'] as String?;
  String? get email => json['email'] as String?;
  String? get website => json['website'] as String?;
  String? get gstin => json['gstin'] as String?;
  String? get panLast4 => json['pan_last4'] as String?;
  String? get fssai => json['fssai_no'] as String?;
  String? get cityId => json['city_id'] as String?;
  double? get lat => (json['lat'] as num?)?.toDouble();
  double? get lng => (json['lng'] as num?)?.toDouble();
  Map<String, dynamic> get address => (json['address'] as Map?)?.cast<String, dynamic>() ?? const {};
  String get descriptionEn => ((json['description'] as Map?)?['en'] as String?) ?? '';
  bool get kycEditable => json['kyc_editable'] as bool? ?? false;
  List<String> get categoryIds => [for (final c in json['categories'] as List? ?? const []) (c as Map)['id'] as String];
  List<({String name, String status})> get categories => [
        for (final c in json['categories'] as List? ?? const [])
          (name: (((c as Map)['name'] as Map?)?['en'] as String?) ?? c['slug'] as String, status: c['status'] as String)
      ];
  bool get isOwner => role == 'OWNER';
}

class VendorDocument {
  VendorDocument.fromJson(Map<String, dynamic> j)
      : id = j['id'] as String,
        type = j['doc_type'] as String,
        status = j['status'] as String,
        reviewNote = j['review_note'] as String?,
        expiresOn = parseTime(j['expires_on']),
        createdAt = parseTime(j['created_at'])!;
  final String id, type, status;
  final String? reviewNote;
  final DateTime? expiresOn;
  final DateTime createdAt;
}

class BankAccount {
  BankAccount.fromJson(Map<String, dynamic> j)
      : id = j['id'] as String,
        holder = j['holder_name'] as String,
        last4 = j['account_last4'] as String,
        ifsc = j['ifsc'] as String,
        bankName = j['bank_name'] as String?,
        status = j['status'] as String,
        primary = j['is_primary'] as bool? ?? false,
        coolingUntil = parseTime(j['cooling_until']);
  final String id, holder, last4, ifsc, status;
  final String? bankName;
  final bool primary;
  final DateTime? coolingUntil;
}

class City {
  City(this.id, this.name);
  final String id, name;
}

String _v(Ref ref) => ref.watch(sessionProvider.select((s) => s.vendorId)) ?? '';

final profileProvider = FutureProvider.autoDispose<VendorProfile>((ref) async {
  _v(ref);
  return VendorProfile(await ref.watch(apiProvider).get<Map<String, dynamic>>('/vendor/profile'));
});

final documentsProvider = FutureProvider.autoDispose<List<VendorDocument>>((ref) async {
  _v(ref);
  final r = await ref.watch(apiProvider).get<dynamic>('/vendor/documents');
  final list = r is Map ? r['data'] as List : r as List;
  return [for (final d in list) VendorDocument.fromJson(d as Map<String, dynamic>)];
});

final bankAccountsProvider = FutureProvider.autoDispose<List<BankAccount>>((ref) async {
  _v(ref);
  final r = await ref.watch(apiProvider).get<dynamic>('/vendor/bank-accounts');
  final list = r is Map ? r['data'] as List : r as List;
  return [for (final b in list) BankAccount.fromJson(b as Map<String, dynamic>)];
});

final citiesProvider = FutureProvider<List<City>>((ref) async {
  final r = await ref.watch(apiProvider).get<Map<String, dynamic>>('/cities');
  return [for (final c in r['data'] as List) City((c as Map)['id'] as String, (c['name'] ?? c['slug']) as String)];
});

/// Documents every vendor needs (mirrors kyc.ts requiredDocTypes; categories may add more, reported in `missing`).
List<String> baseRequiredDocs({required bool gstRegistered}) => ['ID_PROOF', 'PAN', 'BANK_PROOF', if (gstRegistered) 'GST_CERT'];

const docTypeLabels = {
  'ID_PROOF': 'Owner ID proof (Aadhaar / passport / voter ID)',
  'PAN': 'PAN card',
  'GST_CERT': 'GST registration certificate',
  'FSSAI': 'FSSAI licence',
  'TRADE_LICENSE': 'Trade licence',
  'BANK_PROOF': 'Cancelled cheque or bank statement',
  'OTHER': 'Other document',
};

class ProfileActions {
  ProfileActions(this.ref);
  final WidgetRef ref;

  void _refresh() {
    ref.invalidate(profileProvider);
    ref.invalidate(verificationProvider);
    ref.invalidate(businessesProvider);
  }

  Future<void> update(Map<String, dynamic> patch) async {
    await ref.read(apiProvider).patch<dynamic>('/vendor/profile', body: patch);
    _refresh();
  }

  /// Profile image: AVATAR upload, then the server stores its public URL as the business logo.
  Future<void> setLogo(String mediaId) => update({'logo_media_id': mediaId});

  Future<void> addDocument(String type, String mediaId, {DateTime? expiresOn}) async {
    await ref.read(apiProvider).post<dynamic>('/vendor/documents', body: {'doc_type': type, 'media_id': mediaId, if (expiresOn != null) 'expires_on': ymd(expiresOn)});
    ref.invalidate(documentsProvider);
    _refresh();
  }

  Future<void> deleteDocument(String id) async {
    await ref.read(apiProvider).delete<dynamic>('/vendor/documents/$id');
    ref.invalidate(documentsProvider);
    _refresh();
  }

  Future<void> sendBankOtp() => ref.read(apiProvider).post<dynamic>('/vendor/bank-accounts/otp', body: {});

  Future<void> addBank({required String holder, required String accountNo, required String ifsc, String? bankName, required String code}) async {
    await ref.read(apiProvider).post<dynamic>('/vendor/bank-accounts', body: {
      'holder_name': holder.trim(),
      'account_no': accountNo,
      'account_no_confirm': accountNo,
      'ifsc': ifsc.trim().toUpperCase(),
      if (bankName != null && bankName.trim().isNotEmpty) 'bank_name': bankName.trim(),
      'code': code,
    });
    ref.invalidate(bankAccountsProvider);
    _refresh();
  }

  Future<void> submit() async {
    await ref.read(apiProvider).post<dynamic>('/vendor/submit-verification', body: {});
    _refresh();
  }
}
