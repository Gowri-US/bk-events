import 'package:flutter_secure_storage/flutter_secure_storage.dart';

/// Session + small app flags in the platform keystore (Keychain / Android Keystore-backed prefs).
/// Tokens never go to plain SharedPreferences.
class TokenStore {
  TokenStore([FlutterSecureStorage? storage]) : _s = storage ?? const FlutterSecureStorage();
  final FlutterSecureStorage _s;

  static const _access = 'access_token';
  static const _refresh = 'refresh_token';
  static const _onboarded = 'onboarded';
  static const _city = 'city_id';
  static const _recent = 'recently_viewed';

  String? access;
  String? refresh;
  bool onboarded = false;
  String? cityId;
  List<String> recentlyViewed = [];

  Future<void> load() async {
    access = await _s.read(key: _access);
    refresh = await _s.read(key: _refresh);
    onboarded = await _s.read(key: _onboarded) == '1';
    cityId = await _s.read(key: _city);
    recentlyViewed = (await _s.read(key: _recent))?.split(',').where((e) => e.isNotEmpty).toList() ?? [];
  }

  Future<void> saveTokens(String accessToken, String refreshToken) async {
    access = accessToken;
    refresh = refreshToken;
    await _s.write(key: _access, value: accessToken);
    await _s.write(key: _refresh, value: refreshToken);
  }

  Future<void> setOnboarded() async {
    onboarded = true;
    await _s.write(key: _onboarded, value: '1');
  }

  Future<void> setCity(String? id) async {
    cityId = id;
    id == null ? await _s.delete(key: _city) : await _s.write(key: _city, value: id);
  }

  /// Most recent first, max 20 service ids (docs/03: recently viewed is client-side).
  Future<void> addRecentlyViewed(String serviceId) async {
    recentlyViewed = [serviceId, ...recentlyViewed.where((e) => e != serviceId)].take(20).toList();
    await _s.write(key: _recent, value: recentlyViewed.join(','));
  }

  /// Sign-out clears the session but keeps device preferences (onboarding seen, city).
  Future<void> clearSession() async {
    access = refresh = null;
    await _s.delete(key: _access);
    await _s.delete(key: _refresh);
  }
}
