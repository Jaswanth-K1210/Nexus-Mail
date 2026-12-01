# Nexus Mail mobile

A thin Expo app whose job is the home-screen widgets: sign in, register this phone, and set widget privacy. There is no inbox in the app; widget taps open the web dashboard.

It needs a development build (`expo-dev-client`), not Expo Go, because it uses native modules (Firebase, App Group storage).

## Setup

1. **Backend.** Set `GOOGLE_MOBILE_REDIRECT_URI` in `backend/.env` to `https://<your backend>/api/auth/mobile/callback`, and add that exact URL to your OAuth client's **Authorized redirect URIs** in Google Cloud Console. The backend must be reachable from the phone over https.
2. **App env.** Copy `.env.example` to `.env` and set `EXPO_PUBLIC_API_URL` and `EXPO_PUBLIC_WEB_URL`. For EAS builds, set the same names with `eas env:create --environment development`.
3. **Push (optional).** Create a Firebase project, add an Android app `com.nexusmail.app` (and an iOS app with the same bundle id), and put `google-services.json` / `GoogleService-Info.plist` in this folder. Put the project's service-account JSON in `FIREBASE_CREDENTIALS_JSON` on the backend. Without these files, the app still works, but widgets only refresh on their own schedule.

## Build

```sh
npm install
npx eas login
npm run build:android:dev   # eas build --platform android --profile development
```

Install the APK on the phone, run `npm start`, and open the app.

iOS needs a paid Apple Developer account for the App Group (`group.com.nexusmail.shared`) shared with the widget.

### iPhone (local build on a Mac)

Needs Xcode, CocoaPods (`brew install cocoapods`), a paid Apple Developer account, and Developer Mode on the phone.

```sh
export APPLE_TEAM_ID=<your team id>   # developer.apple.com → Membership
npx expo run:ios --device
```

## Widgets

| | Android | iOS |
|---|---|---|
| Widgets | Important, Categories, Tasks, and Nexus (all three behind tabs) | Important, Categories, Tasks (medium and large). Drag them onto each other for a swipeable Smart Stack |
| Code | `src/widget/` (react-native-android-widget, runs in the app's JS) | `targets/widget/` (SwiftUI extension via @bacons/apple-targets) |
| Refresh | Every 30 min, on a `widget_refresh` push, on app open | Every 15 min (iOS may throttle), on push, on app open |
| Tick a task | Tap the box; runs in the background | Tap the circle; an App Intent runs in the widget (iOS 17+) |
| Lock screen | Not offered; turn on private mode instead | Senders, summaries and tasks are redacted when locked |

Both cache the last good payload and show "Updated <time>" when offline. A revoked device token makes the widget ask you to open the app and sign in.

## How sign-in works

The app opens `/api/auth/mobile/start` in an auth browser. Google redirects to the backend over https, the backend signs the user in, and it hands the app a one-time code via `nexusmail://auth`. The app exchanges that code for a JWT (`/api/auth/mobile/exchange`), then registers the phone with `POST /api/devices`. The widget uses the resulting device token, which can only read the widget and tick tasks.
