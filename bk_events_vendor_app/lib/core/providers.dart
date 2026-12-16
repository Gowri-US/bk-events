import 'package:flutter/foundation.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import 'api/api_client.dart';
import 'auth/token_store.dart';
import 'config.dart';

/// Overridden in `main()` with the store loaded from secure storage.
final tokenStoreProvider = Provider<TokenStore>((ref) => throw UnimplementedError('override tokenStoreProvider'));

final apiProvider = Provider<ApiClient>((ref) {
  final tokens = ref.watch(tokenStoreProvider);
  return ApiClient(tokens, onSignedOut: () => ref.read(sessionProvider.notifier).signedOutRemotely());
});

class Session {
  const Session({required this.signedIn, this.vendorId, this.userName});
  final bool signedIn;
  final String? vendorId;
  final String? userName;

  Session copyWith({bool? signedIn, String? vendorId, bool clearVendor = false, String? userName}) =>
      Session(signedIn: signedIn ?? this.signedIn, vendorId: clearVendor ? null : (vendorId ?? this.vendorId), userName: userName ?? this.userName);
}

class SessionNotifier extends Notifier<Session> {
  /// Runs before sign-out while the session still works (PhonePush unregisters this phone).
  Future<void> Function()? beforeSignOut;

  /// GoRouter listens to this to re-run redirects.
  final changes = ValueNotifier<int>(0);

  @override
  Session build() {
    final t = ref.watch(tokenStoreProvider);
    return Session(signedIn: t.refresh != null, vendorId: t.vendorId);
  }

  void _emit(Session s) {
    state = s;
    changes.value++;
  }

  Future<void> sendOtp(String phone) => ref.read(apiProvider).post<dynamic>('/auth/otp/send', body: {'phone': phone, 'app': AppConfig.app}, auth: false);

  Future<void> verifyOtp(String phone, String code) async {
    final api = ref.read(apiProvider);
    final r = await api.post<Map<String, dynamic>>('/auth/otp/verify',
        body: {'phone': phone, 'code': code, 'app': AppConfig.app, 'device': {'platform': kIsWeb ? 'web' : defaultTargetPlatform == TargetPlatform.iOS ? 'ios' : 'android'}}, auth: false);
    await ref.read(tokenStoreProvider).saveTokens(r['access_token'] as String, r['refresh_token'] as String);
    final user = r['user'] as Map?;
    _emit(Session(signedIn: true, userName: user?['full_name'] as String?));
  }

  Map<String, String> get _device => {'platform': kIsWeb ? 'web' : defaultTargetPlatform == TargetPlatform.iOS ? 'ios' : 'android'};

  Future<void> _signedIn(Map<String, dynamic> r) async {
    await ref.read(tokenStoreProvider).saveTokens(r['access_token'] as String, r['refresh_token'] as String);
    final user = r['user'] as Map?;
    _emit(Session(signedIn: true, userName: user?['full_name'] as String?));
  }

  /// Sign-up step 1: server checks the phone/email are free and texts an OTP.
  Future<void> startSignup(Map<String, dynamic> form) => ref.read(apiProvider).post<dynamic>('/auth/vendor/signup/start', body: form, auth: false);

  /// Sign-up step 2: same form + OTP → account and session.
  Future<void> completeSignup(Map<String, dynamic> form, String code) async {
    final r = await ref.read(apiProvider).post<Map<String, dynamic>>('/auth/vendor/signup/verify', body: {...form, 'code': code, 'device': _device}, auth: false);
    await _signedIn(r);
  }

  Future<void> loginEmail(String email, String password) async {
    final r = await ref
        .read(apiProvider)
        .post<Map<String, dynamic>>('/auth/email/login', body: {'email': email.trim().toLowerCase(), 'password': password, 'app': AppConfig.app, 'device': _device}, auth: false);
    await _signedIn(r);
  }

  Future<void> selectVendor(String? id) async {
    await ref.read(tokenStoreProvider).saveVendor(id);
    _emit(state.copyWith(vendorId: id, clearVendor: id == null));
  }

  Future<void> signOut() async {
    await beforeSignOut?.call();
    try {
      await ref.read(apiProvider).post<dynamic>('/auth/logout', body: {});
    } catch (_) {
      // best effort; local sign-out always happens
    }
    await ref.read(tokenStoreProvider).clear();
    _emit(const Session(signedIn: false));
  }

  /// Refresh failed (session revoked/expired elsewhere).
  void signedOutRemotely() {
    ref.read(tokenStoreProvider).clear();
    if (state.signedIn) _emit(const Session(signedIn: false));
  }
}

final sessionProvider = NotifierProvider<SessionNotifier, Session>(SessionNotifier.new);
