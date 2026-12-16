import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../core/api/api_client.dart';
import '../../core/providers.dart';

class Address {
  Address.fromJson(Map<String, dynamic> j)
      : id = j['id'] as String,
        label = j['label'] as String?,
        line1 = j['line1'] as String,
        line2 = j['line2'] as String?,
        cityId = j['city_id'] as String,
        postalCode = j['postal_code'] as String?,
        isDefault = j['is_default'] as bool? ?? false;
  final String id, line1, cityId;
  final String? label, line2, postalCode;
  final bool isDefault;

  String get oneLine => [line1, if (line2?.isNotEmpty == true) line2!, if (postalCode?.isNotEmpty == true) postalCode!].join(', ');
}

class NotifPref {
  NotifPref.fromJson(Map<String, dynamic> j)
      : channel = j['channel'] as String,
        topic = j['topic'] as String,
        enabled = j['enabled'] as bool,
        locked = j['locked'] as bool? ?? false;
  NotifPref(this.channel, this.topic, this.enabled, this.locked);
  final String channel, topic;
  final bool enabled, locked;
  Map<String, dynamic> toJson() => {'channel': channel, 'topic': topic, 'enabled': enabled};
}

class ProfileRepository {
  ProfileRepository(this.api);
  final ApiClient api;

  Future<void> update({String? fullName, String? avatarUrl, String? cityId}) =>
      api.patch<dynamic>('/me', body: {'full_name': ?fullName?.trim(), 'avatar_url': ?avatarUrl, 'default_city_id': ?cityId});

  Future<List<Address>> addresses() async {
    final r = await api.get<Map<String, dynamic>>('/me/addresses');
    return [for (final a in r['data'] as List) Address.fromJson(a as Map<String, dynamic>)];
  }

  Future<void> saveAddress(String? id, Map<String, dynamic> body) =>
      id == null ? api.post<dynamic>('/me/addresses', body: body) : api.patch<dynamic>('/me/addresses/$id', body: body);
  Future<void> deleteAddress(String id) => api.delete<dynamic>('/me/addresses/$id');

  Future<List<NotifPref>> prefs() async {
    final r = await api.get<Map<String, dynamic>>('/me/notification-preferences');
    return [for (final p in r['data'] as List) NotifPref.fromJson(p as Map<String, dynamic>)];
  }

  Future<List<NotifPref>> setPrefs(List<NotifPref> items) async {
    final r = await api.put<Map<String, dynamic>>('/me/notification-preferences', body: {'items': [for (final p in items) if (!p.locked) p.toJson()]});
    return [for (final p in r!['data'] as List) NotifPref.fromJson(p as Map<String, dynamic>)];
  }

  /// Phone users confirm with an OTP; email-only users type DELETE.
  Future<void> requestDeleteOtp() => api.post<dynamic>('/me/otp', body: {'purpose': 'DELETE_ACCOUNT'});
  Future<void> deleteAccount({String? code, String? confirm, String? reason}) =>
      api.delete<dynamic>('/me', body: {'code': ?code, 'confirm': ?confirm, 'reason': ?reason});
}

final profileRepositoryProvider = Provider((ref) => ProfileRepository(ref.watch(apiProvider)));
final addressesProvider = FutureProvider.autoDispose((ref) => ref.watch(profileRepositoryProvider).addresses());
final notifPrefsProvider = FutureProvider.autoDispose((ref) => ref.watch(profileRepositoryProvider).prefs());
