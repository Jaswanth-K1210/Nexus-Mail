import Constants from 'expo-constants';
import { Platform } from 'react-native';

const enabled: boolean = Constants.expoConfig?.extra?.pushEnabled?.[Platform.OS] ?? false;

function messaging() {
  // Only touch the Firebase native module when this build was configured with Firebase files.
  return require('@react-native-firebase/messaging') as typeof import('@react-native-firebase/messaging');
}

/** FCM token for widget refresh pushes, or null when push isn't configured or available. */
export async function getPushToken(): Promise<string | null> {
  if (!enabled) return null;
  try {
    const m = messaging();
    // Data-only pushes need no notification permission prompt.
    return await m.getToken(m.getMessaging());
  } catch (e) {
    console.warn('Push token unavailable', e);
    return null;
  }
}

export function onPushTokenRefresh(listener: (token: string) => void): () => void {
  if (!enabled) return () => {};
  const m = messaging();
  return m.onTokenRefresh(m.getMessaging(), listener);
}

export async function deletePushToken() {
  if (!enabled) return;
  try {
    const m = messaging();
    await m.deleteToken(m.getMessaging());
  } catch {}
}

/**
 * Run `refresh` when a widget_refresh data push arrives, in the foreground or background.
 * Registered at the app entry so the background handler exists before the app UI starts.
 */
export function onWidgetRefreshPush(refresh: () => Promise<void>) {
  if (!enabled) return;
  const m = messaging();
  const handle = async (msg: { data?: Record<string, unknown> }) => {
    if (msg.data?.type === 'widget_refresh') await refresh().catch(() => {});
  };
  m.setBackgroundMessageHandler(m.getMessaging(), handle);
  m.onMessage(m.getMessaging(), handle);
}
