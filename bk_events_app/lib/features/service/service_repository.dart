import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../core/format.dart';
import '../../core/providers.dart';

class Package {
  Package.fromJson(Map<String, dynamic> j)
      : id = j['id'] as String,
        name = j['name'] as String? ?? '',
        description = j['description'] as String?,
        priceModel = j['price_model'] as String,
        price = Money.fromJson(j['price'])!,
        minQty = (j['min_qty'] as num?)?.toInt(),
        maxQty = (j['max_qty'] as num?)?.toInt(),
        includedHours = (j['included_hours'] as num?)?.toDouble(),
        items = [for (final i in (j['items'] as List? ?? const [])) ((i as Map)['name'] as String?) ?? ''];
  final String id, name, priceModel;
  final String? description;
  final Money price;
  final int? minQty, maxQty;
  final double? includedHours;
  final List<String> items;

  String get unit => switch (priceModel) {
        'PER_PERSON' => 'per guest',
        'PER_HOUR' => 'per hour',
        'PER_DAY' => 'per day',
        'PER_NIGHT' => 'per night',
        'PER_KM' => 'per km',
        _ => '',
      };
}

class Addon {
  Addon.fromJson(Map<String, dynamic> j)
      : id = j['id'] as String,
        name = j['name'] as String? ?? '',
        priceModel = j['price_model'] as String,
        price = Money.fromJson(j['price'])!,
        maxQty = (j['max_qty'] as num?)?.toInt();
  final String id, name, priceModel;
  final Money price;
  final int? maxQty;
}

class AttrLabel {
  AttrLabel(this.key, this.label, this.type, this.unit, this.options);
  final String key, label, type;
  final String? unit;
  final Map<String, String> options;
}

/// GET /services/{id} (public; PUBLISHED listings of ACTIVE vendors only).
class ServiceDetail {
  ServiceDetail.fromJson(Map<String, dynamic> j)
      : id = j['id'] as String,
        title = j['title'] as String? ?? '',
        description = j['description'] as String?,
        categoryId = (j['category'] as Map)['id'] as String,
        categoryName = (j['category'] as Map)['name'] as String? ?? '',
        bookingModel = (j['category'] as Map)['booking_model'] as String,
        vendorId = (j['vendor'] as Map)['id'] as String,
        vendorName = (j['vendor'] as Map)['name'] as String? ?? '',
        vendorLogo = (j['vendor'] as Map)['logo_url'] as String?,
        vendorVerified = (j['vendor'] as Map)['verified'] == true,
        vendorRating = (((j['vendor'] as Map)['rating'] as Map?)?['avg'] as num? ?? 0).toDouble(),
        attributes = (j['attributes'] as Map?)?.cast<String, dynamic>() ?? const {},
        city = (j['location'] as Map?)?['city'] as String?,
        locality = (j['location'] as Map?)?['locality'] as String?,
        lat = ((j['location'] as Map?)?['lat'] as num?)?.toDouble(),
        lng = ((j['location'] as Map?)?['lng'] as num?)?.toDouble(),
        guestsMin = ((j['guests'] as Map?)?['min'] as num?)?.toInt(),
        guestsMax = ((j['guests'] as Map?)?['max'] as num?)?.toInt(),
        rating = (((j['rating'] as Map?)?['avg']) as num? ?? 0).toDouble(),
        ratingCount = (((j['rating'] as Map?)?['count']) as num? ?? 0).toInt(),
        priceFrom = Money.fromJson(j['price_from']),
        media = [for (final m in (j['media'] as List? ?? const [])) (kind: (m as Map)['kind'] as String, url: m['url'] as String, thumb: m['thumb_url'] as String?, caption: m['caption'] as String?)],
        packages = [for (final p in (j['packages'] as List? ?? const [])) Package.fromJson(p as Map<String, dynamic>)],
        addons = [for (final a in (j['addons'] as List? ?? const [])) Addon.fromJson(a as Map<String, dynamic>)],
        onlinePayment = (j['booking_terms'] as Map?)?['online_payment'] as bool? ?? true,
        instantBook = ((j['booking_terms'] as Map?)?['instant_book'] ?? j['instant_book']) == true,
        advancePct = (((j['booking_terms'] as Map?)?['advance_pct'] ?? j['advance_pct']) as num? ?? 0).toInt(),
        minLeadDays = (((j['booking_terms'] as Map?)?['min_lead_days'] ?? j['min_lead_days']) as num? ?? 0).toInt(),
        maxAdvanceDays = (((j['booking_terms'] as Map?)?['max_advance_days'] ?? j['max_advance_days']) as num? ?? 365).toInt(),
        policyName = (j['cancellation_policy'] as Map?)?['name'] as String?,
        policyTiers = [
          for (final t in ((j['cancellation_policy'] as Map?)?['tiers'] as List? ?? const []))
            (minDays: ((t as Map)['min_days'] as num).toInt(), refundPct: (t['refund_pct'] as num).toInt())
        ];
  final String id, title, categoryId, categoryName, bookingModel, vendorId, vendorName;
  final String? description, vendorLogo, city, locality, policyName;
  final bool vendorVerified, instantBook, onlinePayment;
  final double vendorRating, rating;
  final Map<String, dynamic> attributes;
  final double? lat, lng;
  final int? guestsMin, guestsMax;
  final int ratingCount, advancePct, minLeadDays, maxAdvanceDays;
  final Money? priceFrom;
  final List<({String kind, String url, String? thumb, String? caption})> media;
  final List<Package> packages;
  final List<Addon> addons;
  final List<({int minDays, int refundPct})> policyTiers;

  String get place => [locality, city].whereType<String>().where((s) => s.isNotEmpty).join(', ');
  bool get quoteOnly => bookingModel == 'QUOTE_ONLY';
}

class ReviewItem {
  ReviewItem.fromJson(Map<String, dynamic> j)
      : id = j['id'] as String,
        rating = (j['rating'] as num).toInt(),
        title = j['title'] as String?,
        body = j['body'] as String?,
        author = ((j['author'] as Map?)?['name'] as String?) ?? 'Customer',
        eventType = j['event_type'] as String?,
        media = [for (final m in (j['media'] as List? ?? const [])) '$m'],
        reply = (j['vendor_reply'] as Map?)?['body'] as String?,
        at = parseTime(j['at'])!;
  final String id, author;
  final int rating;
  final String? title, body, eventType, reply;
  final List<String> media;
  final DateTime at;
}

class ReviewsPage {
  ReviewsPage.fromJson(Map<String, dynamic> j)
      : avg = (((j['summary'] as Map?)?['avg']) as num? ?? 0).toDouble(),
        count = (((j['summary'] as Map?)?['count']) as num? ?? 0).toInt(),
        distribution = {for (final e in (((j['summary'] as Map?)?['distribution'] as Map?) ?? const {}).entries) int.parse('${e.key}'): (e.value as num).toInt()},
        items = [for (final r in j['data'] as List) ReviewItem.fromJson(r as Map<String, dynamic>)],
        next = (j['page'] as Map?)?['next_cursor'] as String?;
  final double avg;
  final int count;
  final Map<int, int> distribution;
  final List<ReviewItem> items;
  final String? next;
}

final serviceProvider = FutureProvider.autoDispose.family<ServiceDetail, String>((ref, id) async {
  final s = ServiceDetail.fromJson(await ref.watch(apiProvider).get<Map<String, dynamic>>('/services/$id'));
  await ref.read(tokenStoreProvider).addRecentlyViewed(s.id);
  return s;
});

/// Labels/units for a category's attributes (GET /categories/{id}/schema) — UI is data-driven, never hard-coded per category.
final attrLabelsProvider = FutureProvider.family<Map<String, AttrLabel>, String>((ref, categoryId) async {
  final r = await ref.watch(apiProvider).get<Map<String, dynamic>>('/categories/$categoryId/schema');
  return {
    for (final a in (r['attributes'] as List? ?? const []))
      if ((a as Map)['applies_to'] == 'SERVICE')
        a['key'] as String: AttrLabel(
          a['key'] as String,
          a['label'] as String? ?? a['key'] as String,
          a['data_type'] as String,
          a['unit'] as String?,
          {for (final o in (a['options'] as List? ?? const [])) (o as Map)['value'] as String: (o['label'] as String?) ?? o['value'] as String},
        ),
  };
});

final reviewsProvider = FutureProvider.autoDispose.family<ReviewsPage, (String, String)>((ref, args) async {
  final r = await ref.watch(apiProvider).get<Map<String, dynamic>>('/services/${args.$1}/reviews', query: {'sort': args.$2, 'limit': 20});
  return ReviewsPage.fromJson(r);
});

/// Human value for an attribute ("Yes", "AC, Parking", "100–300 seats").
String attrValue(AttrLabel? def, Object? v) {
  if (v == null) return '—';
  String opt(Object? x) => def?.options['$x'] ?? '$x';
  final unit = def?.unit == null ? '' : ' ${def!.unit}';
  return switch (v) {
    bool b => b ? 'Yes' : 'No',
    List l => l.map(opt).join(', '),
    Map m when m.containsKey('min') => '${m['min']}–${m['max']}$unit',
    num n => '${n % 1 == 0 ? n.toInt() : n}$unit',
    _ => '${opt(v)}${def?.type == 'TEXT' ? unit : ''}',
  };
}
