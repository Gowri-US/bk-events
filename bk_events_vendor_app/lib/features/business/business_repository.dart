import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../core/providers.dart';

class Business {
  Business.fromJson(Map<String, dynamic> j)
      : id = j['id'] as String,
        name = j['business_name'] as String,
        status = j['status'] as String,
        role = j['role'] as String?,
        logoUrl = j['logo_url'] as String?;
  final String id, name, status;
  final String? role, logoUrl;

  /// Vendors can take bookings only once verified.
  bool get isLive => status == 'APPROVED' || status == 'ACTIVE';
}

class CategoryOption {
  CategoryOption(this.id, this.name, this.children, [this.requiredDocTypes = const []]);
  final String id, name;
  final List<CategoryOption> children;

  /// KYC documents this category needs (e.g. FSSAI for catering), configured by admin.
  final List<String> requiredDocTypes;
  bool get needsFssai => requiredDocTypes.contains('FSSAI');

  static CategoryOption fromJson(Map<String, dynamic> j) => CategoryOption(
        j['id'] as String,
        (j['name'] ?? j['slug']) as String,
        [for (final c in (j['children'] as List? ?? const [])) CategoryOption.fromJson(c as Map<String, dynamic>)],
        [for (final d in (j['required_doc_types'] as List? ?? const [])) '$d'],
      );
}

/// Businesses this user works for (owner or staff).
final businessesProvider = FutureProvider.autoDispose<List<Business>>((ref) async {
  ref.watch(sessionProvider.select((s) => s.signedIn));
  final r = await ref.watch(apiProvider).get<Map<String, dynamic>>('/vendor/businesses');
  return [for (final b in r['data'] as List) Business.fromJson(b as Map<String, dynamic>)];
});

final currentBusinessProvider = FutureProvider.autoDispose<Business?>((ref) async {
  final id = ref.watch(sessionProvider.select((s) => s.vendorId));
  final all = await ref.watch(businessesProvider.future);
  return all.where((b) => b.id == id).firstOrNull;
});

final categoriesProvider = FutureProvider<List<CategoryOption>>((ref) async {
  final r = await ref.watch(apiProvider).get<Map<String, dynamic>>('/categories');
  return [for (final c in r['data'] as List) CategoryOption.fromJson(c as Map<String, dynamic>)];
});

String _issue(Object? m) => m is Map ? '${m['field']}: ${m['issue']}' : '$m';

class Verification {
  Verification.fromJson(Map<String, dynamic> j)
      : status = j['status'] as String,
        missing = [for (final m in (j['missing'] as List? ?? const [])) _issue(m)],
        lastNote = j['last_note'] as String?,
        fieldIssues = [for (final m in (j['field_issues'] as List? ?? const [])) _issue(m)];
  final String status;
  final List<String> missing, fieldIssues;
  final String? lastNote;
}

final verificationProvider = FutureProvider.autoDispose<Verification>((ref) async {
  ref.watch(sessionProvider.select((s) => s.vendorId));
  return Verification.fromJson(await ref.watch(apiProvider).get<Map<String, dynamic>>('/vendor/verification'));
});

const legalTypes = ['INDIVIDUAL', 'PROPRIETORSHIP', 'PARTNERSHIP', 'LLP', 'COMPANY', 'TRUST'];

Future<String> registerBusiness(WidgetRef ref, {required String name, required String legalType, required List<String> categoryIds}) async {
  final r = await ref.read(apiProvider).post<Map<String, dynamic>>('/vendor/register', body: {
    'business_name': name.trim(),
    'legal_type': legalType,
    'category_ids': categoryIds,
  });
  ref.invalidate(businessesProvider);
  return r['id'] as String;
}


/// Self sign-up: sends the whole details form; the business is created and submitted for verification.
Future<String> submitOnboarding(WidgetRef ref, Map<String, dynamic> body, String idempotencyKey) async {
  final r = await ref.read(apiProvider).post<Map<String, dynamic>>('/vendor/onboarding', body: body, idempotencyKey: idempotencyKey);
  ref.invalidate(businessesProvider);
  return r['vendor_id'] as String;
}
