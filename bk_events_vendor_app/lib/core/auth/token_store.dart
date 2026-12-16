import 'package:flutter_secure_storage/flutter_secure_storage.dart';

/// Persists the session in the platform keystore (Keychain / Android Keystore-backed prefs).
class TokenStore {
  TokenStore([FlutterSecureStorage? storage]) : _s = storage ?? const FlutterSecureStorage();
  final FlutterSecureStorage _s;

  static const _access = 'access_token';
  static const _refresh = 'refresh_token';
  static const _vendor = 'vendor_id';

  String? access;
  String? refresh;
  String? vendorId;

  Future<void> load() async {
    access = await _s.read(key: _access);
    refresh = await _s.read(key: _refresh);
    vendorId = await _s.read(key: _vendor);
  }

  Future<void> saveTokens(String accessToken, String refreshToken) async {
    access = accessToken;
    refresh = refreshToken;
    await _s.write(key: _access, value: accessToken);
    await _s.write(key: _refresh, value: refreshToken);
  }

  Future<void> saveVendor(String? id) async {
    vendorId = id;
    if (id == null) {
      await _s.delete(key: _vendor);
    } else {
      await _s.write(key: _vendor, value: id);
    }
  }

  Future<void> clear() async {
    access = refresh = vendorId = null;
    await _s.deleteAll();
  }
}
