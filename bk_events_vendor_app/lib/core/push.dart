import 'dart:async';

import 'package:firebase_core/firebase_core.dart';
import 'package:firebase_messaging/firebase_messaging.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import 'providers.dart';
import 'router.dart';

/// Screen that opens for a notification, from the inbox or from the phone's notification tray.
/// Automatic ones carry `type` + `id`; ones written by BK Events carry `link` (an app path).
String? notificationRoute(Map<String, dynamic> data) {
  final link = data['link'];
  if (link is String && link.startsWith('/')) return link;
  final id = data['id'];
  if (id is! String) return null;
  return switch (data['type']) {
    'booking' => '/bookings/$id',
    'conversation' => '/messages/$id',
    'rfq' => '/rfqs/$id',
    'service' => '/listings/$id',
    'review' => '/reviews',
    'subscription' => '/subscription',
    'vendor' => '/verification',
    _ => null,
  };
}

/// Phone notifications through Firebase (docs/22-push-setup.md). The Firebase project is given at build time
/// with --dart-define; without it this does nothing and people still see everything in the in-app inbox.
class PhonePush {
  PhonePush(this._ref);
  final Ref _ref;
  final _subs = <StreamSubscription<Object?>>[];
  String? _token;

  static const _options = FirebaseOptions(
    apiKey: String.fromEnvironment('FIREBASE_API_KEY'),
    appId: String.fromEnvironment('FIREBASE_APP_ID_VENDOR'),
    messagingSenderId: String.fromEnvironment('FIREBASE_SENDER_ID'),
    projectId: String.fromEnvironment('FIREBASE_PROJECT_ID'),
  );

  static bool get configured =>
      !kIsWeb &&
      (defaultTargetPlatform == TargetPlatform.android || defaultTargetPlatform == TargetPlatform.iOS) &&
      _options.apiKey.isNotEmpty &&
      _options.appId.isNotEmpty &&
      _options.projectId.isNotEmpty;

  /// After sign-in: ask for permission, then tell the server which phone to notify.
  Future<void> connect() async {
    if (!configured) return;
    try {
      if (Firebase.apps.isEmpty) await Firebase.initializeApp(options: _options);
      final fcm = FirebaseMessaging.instance;
      if (_subs.isEmpty) {
        _subs
          ..add(FirebaseMessaging.onMessageOpenedApp.listen(_open))
          // ignore: deprecated_member_use -- the API sends to FCM tokens; the newer installation IDs need a server change
          ..add(fcm.onTokenRefresh.listen((t) => unawaited(_register(t))));
        final opened = await fcm.getInitialMessage();
        if (opened != null) _open(opened);
      }
      final permission = await fcm.requestPermission();
      if (permission.authorizationStatus == AuthorizationStatus.denied) return;
      // ignore: deprecated_member_use -- same reason
      final token = await fcm.getToken();
      if (token != null) await _register(token);
    } catch (e) {
      debugPrint('Phone push unavailable: $e'); // the in-app inbox still works
    }
  }

  Future<void> _register(String token) async {
    if (!_ref.read(sessionProvider).signedIn) return;
    try {
      await _ref.read(apiProvider).post<dynamic>('/me/devices', body: {'fcm_token': token, 'platform': defaultTargetPlatform == TargetPlatform.iOS ? 'ios' : 'android'});
      _token = token;
    } catch (_) {/* tried again at the next start */}
  }

  /// Before sign-out, while the session still works: this phone stops getting the account's notifications.
  Future<void> disconnect() async {
    final token = _token;
    if (token == null) return;
    _token = null;
    try {
      await _ref.read(apiProvider).delete<dynamic>('/me/devices', body: {'fcm_token': token});
    } catch (_) {/* best effort */}
  }

  void _open(RemoteMessage m) {
    final route = notificationRoute(m.data);
    if (route != null) _ref.read(routerProvider).push(route);
  }

  void dispose() {
    for (final s in _subs) {
      s.cancel();
    }
  }
}

final phonePushProvider = Provider<PhonePush>((ref) {
  final push = PhonePush(ref);
  ref.read(sessionProvider.notifier).beforeSignOut = push.disconnect;
  ref.listen(sessionProvider.select((s) => s.signedIn), (_, signedIn) {
    if (signedIn) unawaited(push.connect());
  }, fireImmediately: true);
  ref.onDispose(push.dispose);
  return push;
});
