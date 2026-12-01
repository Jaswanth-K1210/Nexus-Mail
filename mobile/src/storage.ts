import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';
import { API_URL, APP_GROUP } from './config';

const JWT = 'jwt';
const DEVICE_ID = 'device_id';
// Read by the widgets: the Android widget task (Prompt 5) runs in this app's JS runtime, so it
// reads SecureStore directly; the iOS widget extension (Prompt 6) is separate Swift and can only
// read the shared App Group.
export const WIDGET_TOKEN_KEY = 'widget_device_token';
// The iOS widget also needs to know where the backend is.
const WIDGET_API_URL_KEY = 'widget_api_url';

export const getJwt = () => SecureStore.getItemAsync(JWT);
export const setJwt = (token: string) => SecureStore.setItemAsync(JWT, token);
export const getDeviceId = () => SecureStore.getItemAsync(DEVICE_ID);

function appGroup() {
  // Loaded lazily: the native module only exists in an iOS build.
  const { ExtensionStorage } = require('@bacons/apple-targets') as typeof import('@bacons/apple-targets');
  return { storage: new ExtensionStorage(APP_GROUP), reload: () => ExtensionStorage.reloadWidget() };
}

export async function saveDevice(deviceId: string, deviceToken: string) {
  await SecureStore.setItemAsync(DEVICE_ID, deviceId);
  if (Platform.OS === 'ios') {
    const group = appGroup();
    group.storage.set(WIDGET_API_URL_KEY, API_URL);
    group.storage.set(WIDGET_TOKEN_KEY, deviceToken);
    group.reload();
  } else {
    await SecureStore.setItemAsync(WIDGET_TOKEN_KEY, deviceToken);
  }
}

export async function clearAll() {
  await Promise.all([JWT, DEVICE_ID, WIDGET_TOKEN_KEY, 'widget_cache'].map((k) => SecureStore.deleteItemAsync(k)));
  if (Platform.OS === 'ios') {
    const group = appGroup();
    group.storage.remove(WIDGET_TOKEN_KEY);
    group.storage.remove('widget_cache');
    group.reload();
  }
}
