# 22. Push notifications: set up phones

Without this, notifications still reach the bell inside both apps. With it, they also appear on the phone when the app is closed.

## One time, in Firebase (free)
1. Open https://console.firebase.google.com, create a project.
2. Add two Android apps:
   - customer app: `com.bkevents.bk_events_app`
   - vendor app: `com.bkevents.bk_events_vendor_app`
3. Project settings, General: note the Project ID and each app's App ID. Download `google-services.json` once and read `current_key` (API key) in it. The file itself is not needed in the code.
4. Project settings, Cloud Messaging: note the Sender ID.
5. Project settings, Service accounts: Generate new private key. This JSON file is secret: never share it or put it in an app.

## Server: `bk_events_backend/api/.env`
```
PUSH_PROVIDER=fcm
FCM_SERVICE_ACCOUNT=<the service account JSON on one line, or base64 of it>
```
Restart the API.

## Apps: `bk_events_vendor_app/.env` (both apps are run with this file)
```
FIREBASE_API_KEY=...
FIREBASE_PROJECT_ID=...
FIREBASE_SENDER_ID=...
FIREBASE_APP_ID_CUSTOMER=...
FIREBASE_APP_ID_VENDOR=...
```
Stop the app and run it again (hot reload is not enough), sign in, allow notifications. Admin, Push notifications, Settings then shows how many phones are connected.

## Good to know
- Pictures show on phones only from an `https://` address, so not from a laptop on Wi-Fi. They always show in the app's bell.
- iPhone also needs an APNs key uploaded in Firebase and the Push Notifications capability in Xcode.
- Customers who switch off "Promotions" push keep the inbox entry but their phone stays quiet.
- Code: `lib/core/push.dart` (apps), `notifications/campaigns.service.ts` and `settings/push-settings.ts` (API).
