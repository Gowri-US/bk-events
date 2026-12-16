import 'package:flutter_riverpod/flutter_riverpod.dart';

import 'providers.dart';

class City {
  City.fromJson(Map<String, dynamic> j)
      : id = j['id'] as String,
        slug = j['slug'] as String,
        name = (j['name'] ?? j['slug']) as String,
        state = j['state'] as String?;
  final String id, slug, name;
  final String? state;
}

class Category {
  Category.fromJson(Map<String, dynamic> j)
      : id = j['id'] as String,
        slug = j['slug'] as String,
        name = (j['name'] ?? j['slug']) as String,
        iconUrl = j['icon_url'] as String?,
        bookingModel = j['booking_model'] as String?,
        listingCount = (j['listing_count'] as num?)?.toInt(),
        children = [for (final c in (j['children'] as List? ?? const [])) Category.fromJson(c as Map<String, dynamic>)];
  final String id, slug, name;
  final String? iconUrl, bookingModel;
  /// Live listings in this main category (home tiles); null where the API doesn't send it.
  final int? listingCount;
  final List<Category> children;
}

class Me {
  Me.fromJson(Map<String, dynamic> j)
      : id = j['id'] as String,
        fullName = j['full_name'] as String?,
        phone = j['phone'] as String?,
        email = j['email'] as String?,
        avatarUrl = j['avatar_url'] as String?,
        defaultCityId = j['default_city_id'] as String?,
        phoneVerified = j['phone_verified'] as bool? ?? false;
  final String id;
  final String? fullName, phone, email, avatarUrl, defaultCityId;
  final bool phoneVerified;

  String get firstName => (fullName ?? '').trim().split(RegExp(r'\s+')).first;
}

final citiesProvider = FutureProvider<List<City>>((ref) async {
  final r = await ref.watch(apiProvider).get<Map<String, dynamic>>('/cities');
  return [for (final c in r['data'] as List) City.fromJson(c as Map<String, dynamic>)];
});

final categoriesProvider = FutureProvider<List<Category>>((ref) async {
  final r = await ref.watch(apiProvider).get<Map<String, dynamic>>('/categories');
  return [for (final c in r['data'] as List) Category.fromJson(c as Map<String, dynamic>)];
});

final meProvider = FutureProvider<Me>((ref) async {
  ref.watch(sessionProvider.select((s) => s.signedIn));
  return Me.fromJson(await ref.watch(apiProvider).get<Map<String, dynamic>>('/me'));
});

/// City used for discovery: explicit choice on this device, else the profile's default city.
class CityNotifier extends Notifier<String?> {
  @override
  String? build() => ref.watch(tokenStoreProvider).cityId;

  Future<void> select(String id) async {
    await ref.read(tokenStoreProvider).setCity(id);
    state = id;
  }
}

final selectedCityProvider = NotifierProvider<CityNotifier, String?>(CityNotifier.new);
