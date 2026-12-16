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
  const Session({required this.signedIn, required this.onboarded, this.needsProfile = false});
  final bool signedIn;
  final bool onboarded;

  /// New accounts finish a short profile (name, city) before the app (docs/14 C5).
  final bool needsProfile;

  Session copyWith({bool? signedIn, bool? onboarded, bool? needsProfile}) =>
      Session(signedIn: signedIn ?? this.signedIn, onboarded: onboarded ?? this.onboarded, needsProfile: needsProfile ?? this.needsProfile);
}

class SessionNotifier extends Notifier<Session> {
  /// Runs before sign-out while the session still works (PhonePush unregisters this phone).
  Future<void> Function()? beforeSignOut;

  /// GoRouter listens to this to re-run redirects.
  final changes = ValueNotifier<int>(0);

  @override
  Session build() {
    final t = ref.watch(tokenStoreProvider);
    return Session(signedIn: t.refresh != null, onboarded: t.onboarded);
  }

  void _emit(Session s) {
    state = s;
    changes.value++;
  }

  ApiClient get _api => ref.read(apiProvider);
  TokenStore get _tokens => ref.read(tokenStoreProvider);
  Map<String, String> get _device => {'platform': kIsWeb ? 'web' : defaultTargetPlatform == TargetPlatform.iOS ? 'ios' : 'android'};

  Future<void> finishOnboarding() async {
    await _tokens.setOnboarded();
    _emit(state.copyWith(onboarded: true));
  }

  Future<void> sendOtp(String phone) => _api.post<dynamic>('/auth/otp/send', body: {'phone': phone, 'app': AppConfig.app}, auth: false);

  Future<void> verifyOtp(String phone, String code) =>
      _signedIn(_api.post<Map<String, dynamic>>('/auth/otp/verify', body: {'phone': phone, 'code': code, 'app': AppConfig.app, 'device': _device}, auth: false));

  Future<void> loginEmail(String email, String password) =>
      _signedIn(_api.post<Map<String, dynamic>>('/auth/email/login', body: {'email': email.trim(), 'password': password, 'app': AppConfig.app, 'device': _device}, auth: false));

  Future<void> registerEmail(String name, String email, String password) => _signedIn(_api.post<Map<String, dynamic>>('/auth/email/register',
      body: {'full_name': name.trim(), 'email': email.trim(), 'password': password, 'app': AppConfig.app, 'device': _device}, auth: false));

  Future<void> _signedIn(Future<Map<String, dynamic>> call) async {
    final r = await call;
    await _tokens.saveTokens(r['access_token'] as String, r['refresh_token'] as String);
    final user = r['user'] as Map?;
    final needsProfile = r['is_new_user'] == true || (user?['full_name'] as String?)?.trim().isEmpty != false;
    _emit(Session(signedIn: true, onboarded: true, needsProfile: needsProfile));
  }

  void profileCompleted() => _emit(state.copyWith(needsProfile: false));

  Future<void> signOut() async {
    await beforeSignOut?.call();
    try {
      await _api.post<dynamic>('/auth/logout', body: {});
    } catch (_) {
      // best effort; local sign-out always happens
    }
    await _tokens.clearSession();
    _emit(Session(signedIn: false, onboarded: _tokens.onboarded));
  }

  /// Refresh failed (session revoked/expired elsewhere).
  void signedOutRemotely() {
    _tokens.clearSession();
    if (state.signedIn) _emit(Session(signedIn: false, onboarded: _tokens.onboarded));
  }
}

final sessionProvider = NotifierProvider<SessionNotifier, Session>(SessionNotifier.new);
