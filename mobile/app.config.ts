import { existsSync } from 'node:fs';
import type { ExpoConfig } from 'expo/config';

const APP_GROUP = 'group.com.nexusmail.shared';

// Firebase config files come from your own Firebase project (see README). Without them the app
// still builds and signs in; it just registers devices without a push token, so widgets refresh
// on their own schedule instead of on push.
const androidFirebase = existsSync('./google-services.json');
const iosFirebase = existsSync('./GoogleService-Info.plist');

// Names must match src/widget/taskHandler.tsx. Medium (4x2) by default, resizable down to one row
// and up to large; the 30 minute schedule is Android's minimum, pushes fill the gap.
const widget = (name: string, label: string, description: string) => ({
  name,
  label,
  description,
  minWidth: '250dp' as const,
  minHeight: '110dp' as const,
  targetCellWidth: 4,
  targetCellHeight: 2,
  resizeMode: 'horizontal|vertical' as const,
  updatePeriodMillis: 1800000,
});
const androidWidgets = [
  widget('Important', 'Nexus Important', 'Your top unread emails and why they matter'),
  widget('Categories', 'Nexus Categories', 'Unread counts per category'),
  widget('Tasks', 'Nexus Tasks', 'Open tasks from your email; tick to complete'),
  widget('Nexus', 'Nexus Mail', 'Important, Categories and Tasks behind tabs'),
];

const config: ExpoConfig = {
  name: 'Nexus Mail',
  slug: 'nexus-mail',
  scheme: 'nexusmail',
  version: '0.1.0',
  orientation: 'portrait',
  icon: './assets/icon.png',
  userInterfaceStyle: 'light',
  ios: {
    bundleIdentifier: 'com.nexusmail.app',
    // Needed to sign the widget extension; find it at developer.apple.com → Membership.
    appleTeamId: process.env.APPLE_TEAM_ID,
    supportsTablet: false,
    entitlements: { 'com.apple.security.application-groups': [APP_GROUP] },
    ...(iosFirebase && { googleServicesFile: './GoogleService-Info.plist' }),
    infoPlist: { UIBackgroundModes: ['remote-notification'] },
  },
  android: {
    package: 'com.nexusmail.app',
    adaptiveIcon: {
      backgroundColor: '#E6F4FE',
      foregroundImage: './assets/android-icon-foreground.png',
      backgroundImage: './assets/android-icon-background.png',
      monochromeImage: './assets/android-icon-monochrome.png',
    },
    ...(androidFirebase && { googleServicesFile: './google-services.json' }),
  },
  plugins: [
    'expo-router',
    'expo-web-browser',
    'expo-secure-store',
    '@bacons/apple-targets',
    ['react-native-android-widget', { widgets: androidWidgets }],
    // React Native Firebase needs static frameworks on iOS.
    ['expo-build-properties', { ios: { useFrameworks: 'static' } }],
    ...(androidFirebase || iosFirebase ? ['@react-native-firebase/app', '@react-native-firebase/messaging'] : []),
  ],
  extra: {
    appGroup: APP_GROUP,
    pushEnabled: { android: androidFirebase, ios: iosFirebase },
  },
};

export default config;
