import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../core/api/api_client.dart';
import '../../core/catalog.dart';
import '../../core/format.dart';
import '../../core/providers.dart';

/// Search/home card (GET /search, /home sections).
class ServiceCard {
  ServiceCard.fromJson(Map<String, dynamic> j)
      : id = j['id'] as String,
        slug = j['slug'] as String? ?? '',
        title = j['title'] as String? ?? '',
        category = j['category'] as String? ?? '',
        vendorName = (j['vendor'] as Map?)?['name'] as String? ?? '',
        verified = (j['vendor'] as Map?)?['verified'] == true,
        coverUrl = j['cover_url'] as String?,
        locality = j['locality'] as String?,
        city = j['city'] as String?,
        distanceKm = (j['distance_km'] as num?)?.toDouble(),
        rating = ((j['rating'] as Map?)?['avg'] as num? ?? 0).toDouble(),
        ratingCount = ((j['rating'] as Map?)?['count'] as num? ?? 0).toInt(),
        priceFrom = Money.fromJson(j['price_from']),
        chips = [for (final c in (j['chips'] as List? ?? const [])) '$c'],
        featured = j['is_featured'] == true,
        availability = (j['availability'] as Map?)?['status'] as String?;
  final String id, slug, title, category, vendorName;
  final bool verified, featured;
  final String? coverUrl, locality, city, availability;
  final double? distanceKm;
  final double rating;
  final int ratingCount;
  final Money? priceFrom;
  final List<String> chips;

  String get place => [locality, city].whereType<String>().where((s) => s.isNotEmpty).join(', ');
}

class HomeFeed {
  HomeFeed.fromJson(Map<String, dynamic> j)
      : banners = [
          for (final b in (j['banners'] as List? ?? const []))
            (id: (b as Map)['id'] as String, imageUrl: b['image_url'] as String?, title: b['title'] as String?, deepLink: b['deep_link'] as String?)
        ],
        verifiedVendors = ((j['stats'] as Map?)?['verified_vendors'] as num?)?.toInt(),
        categories = [for (final c in (j['categories'] as List? ?? const [])) Category.fromJson(c as Map<String, dynamic>)],
        sections = [
          for (final s in (j['sections'] as List? ?? const []))
            (key: (s as Map)['key'] as String, title: s['title'] as String?, categoryId: s['category_id'] as String?, items: [for (final i in s['items'] as List) ServiceCard.fromJson(i as Map<String, dynamic>)])
        ];
  final List<({String id, String? imageUrl, String? title, String? deepLink})> banners;
  final int? verifiedVendors;
  final List<Category> categories;
  final List<({String key, String? title, String? categoryId, List<ServiceCard> items})> sections;
}

/// Filters for GET /search. Price in rupees on the UI, paise on the wire.
class SearchFilters {
  const SearchFilters({this.q, this.categoryId, this.categoryName, this.date, this.guests, this.priceMinRupees, this.priceMaxRupees, this.ratingMin, this.verified = false, this.availableOnly = false, this.sort = 'relevance'});
  final String? q, categoryId, categoryName, date;
  final int? guests, priceMinRupees, priceMaxRupees;
  final double? ratingMin;
  final bool verified, availableOnly;
  final String sort;

  int get activeCount => [date, guests, priceMinRupees, priceMaxRupees, ratingMin].where((v) => v != null).length + (verified ? 1 : 0) + (availableOnly ? 1 : 0);

  SearchFilters copyWith({
    String? q,
    String? categoryId,
    String? categoryName,
    String? date,
    int? guests,
    int? priceMinRupees,
    int? priceMaxRupees,
    double? ratingMin,
    bool? verified,
    bool? availableOnly,
    String? sort,
    bool clearDate = false,
    bool clearGuests = false,
    bool clearPrice = false,
    bool clearRating = false,
    bool clearCategory = false,
  }) =>
      SearchFilters(
        q: q ?? this.q,
        categoryId: clearCategory ? null : (categoryId ?? this.categoryId),
        categoryName: clearCategory ? null : (categoryName ?? this.categoryName),
        date: clearDate ? null : (date ?? this.date),
        guests: clearGuests ? null : (guests ?? this.guests),
        priceMinRupees: clearPrice ? null : (priceMinRupees ?? this.priceMinRupees),
        priceMaxRupees: clearPrice ? null : (priceMaxRupees ?? this.priceMaxRupees),
        ratingMin: clearRating ? null : (ratingMin ?? this.ratingMin),
        verified: verified ?? this.verified,
        availableOnly: availableOnly ?? this.availableOnly,
        sort: sort ?? this.sort,
      );

  Map<String, dynamic> toQuery(String? cityId, {String? cursor}) => {
        'q': q,
        'category_id': categoryId,
        'city_id': cityId,
        'date': date,
        'guests': guests,
        'price_min': priceMinRupees == null ? null : priceMinRupees! * 100,
        'price_max': priceMaxRupees == null ? null : priceMaxRupees! * 100,
        'rating_min': ratingMin,
        'verified': verified ? 'true' : null,
        'available_only': availableOnly && date != null ? 'true' : null,
        'sort': sort,
        'cursor': cursor,
        'limit': 20,
      };

  @override
  bool operator ==(Object other) => other is SearchFilters && other.toQuery(null).toString() == toQuery(null).toString() && other.categoryName == categoryName;
  @override
  int get hashCode => toQuery(null).toString().hashCode;
}

class SearchPage {
  SearchPage(this.items, this.nextCursor, this.total);
  final List<ServiceCard> items;
  final String? nextCursor;
  final int total;
}

class DiscoveryRepository {
  DiscoveryRepository(this.api);
  final ApiClient api;

  Future<HomeFeed> home(String? cityId) async => HomeFeed.fromJson(await api.get<Map<String, dynamic>>('/home', query: {'city_id': cityId}));

  Future<SearchPage> search(SearchFilters f, String? cityId, {String? cursor}) async {
    final r = await api.get<Map<String, dynamic>>('/search', query: f.toQuery(cityId, cursor: cursor));
    final page = r['page'] as Map;
    return SearchPage([for (final c in r['data'] as List) ServiceCard.fromJson(c as Map<String, dynamic>)], page['next_cursor'] as String?, (page['total'] as num? ?? 0).toInt());
  }

  Future<({List<({String id, String name})> categories, List<({String id, String title})> services})> suggest(String q, String? cityId) async {
    final r = await api.get<Map<String, dynamic>>('/search/suggest', query: {'q': q, 'city_id': cityId});
    return (
      categories: [for (final c in (r['categories'] as List? ?? const [])) (id: (c as Map)['id'] as String, name: c['name'] as String? ?? '')],
      services: [for (final s in (r['services'] as List? ?? const [])) (id: (s as Map)['id'] as String, title: s['title'] as String? ?? '')],
    );
  }

  Future<List<ServiceCard>> favourites() async {
    final r = await api.get<dynamic>('/me/favourites');
    final list = r is Map ? r['data'] as List : r as List;
    return [for (final c in list) ServiceCard.fromJson(c as Map<String, dynamic>)];
  }

  Future<void> setFavourite(String serviceId, bool on) => on ? api.put<dynamic>('/me/favourites/$serviceId', body: {}) : api.delete<dynamic>('/me/favourites/$serviceId');
}

final discoveryRepositoryProvider = Provider((ref) => DiscoveryRepository(ref.watch(apiProvider)));

final homeProvider = FutureProvider.autoDispose<HomeFeed>((ref) {
  final city = ref.watch(selectedCityProvider);
  return ref.watch(discoveryRepositoryProvider).home(city);
});

final favouritesProvider = FutureProvider.autoDispose<List<ServiceCard>>((ref) {
  ref.watch(sessionProvider.select((s) => s.signedIn));
  return ref.watch(discoveryRepositoryProvider).favourites();
});

/// Ids the user has saved — drives the heart icon everywhere.
final favouriteIdsProvider = Provider.autoDispose<Set<String>>((ref) => {...?ref.watch(favouritesProvider).value?.map((c) => c.id)});

String sectionTitle(String key, String? title) => switch (key) {
      'featured' => 'Featured',
      'top_rated' => 'Top rated',
      'nearby' => 'Near you',
      _ => title == null ? 'Popular' : 'Popular ${title.toLowerCase()}',
    };
