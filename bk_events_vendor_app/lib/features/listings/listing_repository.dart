import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../core/api/api_client.dart';
import '../../core/format.dart';
import '../../core/providers.dart';

List<dynamic> _list(Object? r) => r is Map ? r['data'] as List : r as List;
String l10n(Object? v) => v is Map ? ((v['en'] ?? v['ml'] ?? (v.values.isEmpty ? '' : v.values.first)) as String? ?? '') : (v as String? ?? '');

class ServiceSummary {
  ServiceSummary.fromJson(Map<String, dynamic> j)
      : id = j['id'] as String,
        title = l10n(j['title']),
        status = j['status'] as String,
        category = j['category'] as String,
        bookingModel = j['booking_model'] as String,
        coverUrl = j['cover_url'] as String?,
        priceFrom = Money.fromJson(j['price_from']),
        packages = (j['packages'] as num? ?? 0).toInt(),
        bookings = (j['bookings'] as num? ?? 0).toInt(),
        rejectionReason = j['rejection_reason'] as String?;
  final String id, title, status, category, bookingModel;
  final String? coverUrl, rejectionReason;
  final Money? priceFrom;
  final int packages, bookings;
}

/// Category-specific field definition (docs/04 7.1 dynamic UI). Behaviour comes from data, never from the category name.
class AttrDef {
  AttrDef.fromJson(Map<String, dynamic> j)
      : key = j['key'] as String,
        label = j['label'] as String? ?? j['key'] as String,
        type = j['data_type'] as String,
        appliesTo = j['applies_to'] as String,
        unit = j['unit'] as String?,
        options = [for (final o in (j['options'] as List? ?? const [])) ((o as Map)['value'] as String, o['label'] as String? ?? o['value'] as String)],
        required = j['is_required'] as bool? ?? false,
        group = j['group'] as String?,
        validation = (j['validation'] as Map?)?.cast<String, dynamic>() ?? const {};
  final String key, label, type, appliesTo;
  final String? unit, group;
  final List<(String, String)> options;
  final bool required;
  final Map<String, dynamic> validation;
}

class CategorySchema {
  CategorySchema.fromJson(Map<String, dynamic> j)
      : id = j['id'] as String,
        name = j['name'] as String? ?? '',
        bookingModel = j['booking_model'] as String,
        priceModels = [for (final p in j['allowed_price_models'] as List) p as String],
        attributes = [for (final a in j['attributes'] as List) AttrDef.fromJson(a as Map<String, dynamic>)];
  final String id, name, bookingModel;
  final List<String> priceModels;
  final List<AttrDef> attributes;

  List<AttrDef> attrsFor(String target) => attributes.where((a) => a.appliesTo == target).toList();
}

class Resource {
  Resource.fromJson(Map<String, dynamic> j)
      : id = j['id'] as String,
        type = j['resource_type'] as String,
        name = j['name'] as String,
        capacityMode = j['capacity_mode'] as String,
        defaultQty = (j['default_qty'] as num? ?? 1).toInt(),
        seating = (j['seating_capacity'] as num?)?.toInt(),
        serviceIds = [for (final s in (j['service_ids'] as List? ?? const [])) s as String];
  final String id, type, name, capacityMode;
  final int defaultQty;
  final int? seating;
  final List<String> serviceIds;
}

class SlotRule {
  SlotRule({required this.weekday, required this.start, required this.end, this.name, this.priceMinor, this.crossesMidnight = false});
  SlotRule.fromJson(Map<String, dynamic> j)
      : weekday = (j['weekday'] as num).toInt(),
        start = j['start_time'] as String,
        end = j['end_time'] as String,
        name = l10n(j['slot_name']).isEmpty ? null : l10n(j['slot_name']),
        priceMinor = (j['price_minor'] as num?)?.toInt(),
        crossesMidnight = j['crosses_midnight'] as bool? ?? false;
  int weekday; // 0 = Sunday
  String start, end;
  String? name;
  int? priceMinor;
  bool crossesMidnight;

  Map<String, dynamic> toJson() => {
        'weekday': weekday,
        'start_time': start,
        'end_time': end,
        if (name != null && name!.isNotEmpty) 'slot_name': {'en': name},
        'price_minor': priceMinor,
        'crosses_midnight': crossesMidnight,
      };
}

class Policy {
  Policy(this.id, this.name, this.isTemplate);
  final String id, name;
  final bool isTemplate;
}

/// Resource types each booking model uses (mirrors availability/slots.ts MODEL_RESOURCES).
const modelResources = {
  'SLOT': ['HALL'],
  'CAPACITY': ['KITCHEN', 'EVENT_SLOT_UNIT'],
  'TEAM': ['TEAM'],
  'VEHICLE': ['VEHICLE', 'DRIVER'],
  'ROOM_INVENTORY': ['ROOM_TYPE'],
  'QUOTE_ONLY': ['HALL', 'KITCHEN', 'TEAM', 'VEHICLE', 'DRIVER', 'ROOM_TYPE', 'EVENT_SLOT_UNIT', 'OTHER'],
};

const readinessLabels = {
  'vendor': 'Your business must be verified first',
  'resources': 'Link at least one hall/team/vehicle (Availability)',
  'category_id': 'Category not yet approved for your business',
  'description': 'Add a description',
  'location': 'Pin the location',
  'cancellation_policy_id': 'Choose a cancellation policy',
  'media': 'Add at least 3 photos',
  'packages': 'Add at least one active package',
  'title': 'Add a title',
};

class ListingRepository {
  ListingRepository(this.api);
  final ApiClient api;

  Future<List<ServiceSummary>> list() async => [for (final s in _list(await api.get<dynamic>('/vendor/services'))) ServiceSummary.fromJson(s as Map<String, dynamic>)];
  Future<Map<String, dynamic>> get(String id) => api.get<Map<String, dynamic>>('/vendor/services/$id');
  Future<String> create(Map<String, dynamic> body) async => (await api.post<Map<String, dynamic>>('/vendor/services', body: body))['id'] as String;
  Future<void> update(String id, Map<String, dynamic> patch) => api.patch<dynamic>('/vendor/services/$id', body: patch);
  Future<void> remove(String id) => api.delete<dynamic>('/vendor/services/$id');
  Future<List<String>> readiness(String id) async {
    final r = await api.get<Map<String, dynamic>>('/vendor/services/$id/readiness');
    return [for (final m in r['missing'] as List) m is Map ? '${m['field']}:${m['issue']}' : '$m'];
  }

  Future<void> action(String id, String verb) => api.post<dynamic>('/vendor/services/$id/$verb', body: {});

  Future<void> addImage(String id, String mediaId) => api.post<dynamic>('/vendor/services/$id/media', body: {'kind': 'IMAGE', 'media_id': mediaId});
  Future<void> removeMedia(String id, String mediaId) => api.delete<dynamic>('/vendor/services/$id/media/$mediaId');

  Future<void> savePackage(String serviceId, String? pkgId, Map<String, dynamic> body) =>
      pkgId == null ? api.post<dynamic>('/vendor/services/$serviceId/packages', body: body) : api.patch<dynamic>('/vendor/services/$serviceId/packages/$pkgId', body: body);
  Future<void> deletePackage(String serviceId, String pkgId) => api.delete<dynamic>('/vendor/services/$serviceId/packages/$pkgId');

  Future<CategorySchema> schema(String categoryId) async => CategorySchema.fromJson(await api.get<Map<String, dynamic>>('/categories/$categoryId/schema'));
  Future<List<Policy>> policies() async => [
        for (final p in _list(await api.get<dynamic>('/vendor/cancellation-policies')))
          Policy((p as Map)['id'] as String, l10n(p['name']), p['is_template'] as bool? ?? false)
      ];

  Future<List<Resource>> resources() async => [for (final r in _list(await api.get<dynamic>('/vendor/resources'))) Resource.fromJson(r as Map<String, dynamic>)];
  Future<String> createResource(Map<String, dynamic> body) async => (await api.post<Map<String, dynamic>>('/vendor/resources', body: body))['id'] as String;
  Future<void> linkResources(String serviceId, List<String> ids) =>
      api.put('/vendor/services/$serviceId/resources', body: {'resources': [for (final id in ids) {'resource_id': id}]});
  Future<List<SlotRule>> rules(String resourceId) async => [for (final r in _list(await api.get<dynamic>('/vendor/resources/$resourceId/rules'))) SlotRule.fromJson(r as Map<String, dynamic>)];
  Future<void> saveRules(String resourceId, List<SlotRule> rules) => api.put('/vendor/resources/$resourceId/rules', body: {'rules': [for (final r in rules) r.toJson()]});
}

final listingRepositoryProvider = Provider((ref) => ListingRepository(ref.watch(apiProvider)));

String _vendor(Ref ref) => ref.watch(sessionProvider.select((s) => s.vendorId)) ?? '';

final listingsProvider = FutureProvider.autoDispose<List<ServiceSummary>>((ref) {
  _vendor(ref);
  return ref.watch(listingRepositoryProvider).list();
});

final listingProvider = FutureProvider.autoDispose.family<Map<String, dynamic>, String>((ref, id) {
  _vendor(ref);
  return ref.watch(listingRepositoryProvider).get(id);
});

final readinessProvider = FutureProvider.autoDispose.family<List<String>, String>((ref, id) {
  _vendor(ref);
  return ref.watch(listingRepositoryProvider).readiness(id);
});

final schemaProvider = FutureProvider.family<CategorySchema, String>((ref, categoryId) => ref.watch(listingRepositoryProvider).schema(categoryId));

final policiesProvider = FutureProvider.autoDispose<List<Policy>>((ref) {
  _vendor(ref);
  return ref.watch(listingRepositoryProvider).policies();
});

final resourcesProvider = FutureProvider.autoDispose<List<Resource>>((ref) {
  _vendor(ref);
  return ref.watch(listingRepositoryProvider).resources();
});
