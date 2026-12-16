/// Build-time configuration. Phone: API_BASE comes from bk_events_vendor_app/.env (`flutter run --dart-define-from-file=../bk_events_vendor_app/.env`).
/// Default targets a backend on the host machine from the Android emulator (10.0.2.2).
class AppConfig {
  static const apiBase = String.fromEnvironment('API_BASE', defaultValue: 'http://192.168.1.40:3000/api/v1');
  static const app = 'CUSTOMER';
}
