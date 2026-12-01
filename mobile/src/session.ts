import * as WebBrowser from 'expo-web-browser';
import { Platform } from 'react-native';
import { api } from './api';
import { API_URL, APP_REDIRECT } from './config';
import { deletePushToken, getPushToken } from './push';
import { clearAll, getDeviceId, getJwt, saveDevice, setJwt } from './storage';
import { refreshWidgets } from './widget/refresh';

type SignInResult = { access_token: string };
type Device = { id: string; token: string };

let exchanging: Promise<void> | null = null;

/**
 * Opens Google sign-in through the backend bridge. Resolves true once signed in.
 * The user must have accepted the terms in the app first (the bridge records consent).
 */
export async function signIn(): Promise<boolean> {
  const result = await WebBrowser.openAuthSessionAsync(
    `${API_URL}/api/auth/mobile/start?consent=true`,
    APP_REDIRECT,
  );
  if (result.type !== 'success') return false;
  const params = new URL(result.url).searchParams;
  const error = params.get('error');
  if (error) throw new Error(error === 'access_denied' ? 'Sign-in was cancelled.' : `Sign-in failed (${error}).`);
  await completeSignIn(params.get('code') ?? '');
  return true;
}

/**
 * Swap the bridge's one-time code for a JWT, then register this phone for the widgets.
 * Also called from the /auth route, since Android can deliver the redirect to the app as a deep link.
 */
export function completeSignIn(code: string): Promise<void> {
  exchanging ??= (async () => {
    const { access_token } = await api<SignInResult>('/auth/mobile/exchange', { method: 'POST', json: { code } });
    await setJwt(access_token);

    // A previous sign-in on this phone left a device token behind: revoke it before issuing a new one.
    const oldDevice = await getDeviceId();
    if (oldDevice) await api(`/devices/${oldDevice}`, { method: 'DELETE' }).catch(() => {});

    const device = await api<Device>('/devices', {
      method: 'POST',
      json: { platform: Platform.OS === 'ios' ? 'ios' : 'android', fcm_token: await getPushToken() },
    });
    await saveDevice(device.id, device.token);
    refreshWidgets().catch(() => {});
  })().finally(() => {
    exchanging = null;
  });
  return exchanging;
}

/** Keep the 7-day JWT alive while the app keeps being opened. Returns false if the session is gone. */
export async function refreshSession(): Promise<boolean> {
  if (!(await getJwt())) return false;
  try {
    const { access_token } = await api<SignInResult>('/auth/refresh', { method: 'POST' });
    await setJwt(access_token);
    return true;
  } catch (e: any) {
    // Offline: keep the session. Rejected token: the user must sign in again.
    return !(e?.status === 401 || e?.status === 403);
  }
}

/** Revoke this phone's widget token and forget everything stored locally. */
export async function signOutDevice() {
  const deviceId = await getDeviceId();
  if (deviceId) await api(`/devices/${deviceId}`, { method: 'DELETE' }).catch(() => {});
  await deletePushToken();
  await clearAll();
  refreshWidgets().catch(() => {});
}

export async function updatePushToken(token: string) {
  const deviceId = await getDeviceId();
  if (deviceId) await api(`/devices/${deviceId}`, { method: 'PATCH', json: { fcm_token: token } }).catch(() => {});
}
