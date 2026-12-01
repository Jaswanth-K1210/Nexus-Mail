import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useEffect, useState } from 'react';
import { AppState } from 'react-native';
import { onPushTokenRefresh } from '../src/push';
import { refreshSession, updatePushToken } from '../src/session';
import { SessionContext } from '../src/SessionContext';
import { refreshWidgets } from '../src/widget/refresh';

export default function RootLayout() {
  const [signedIn, setSignedIn] = useState<boolean | null>(null);

  useEffect(() => {
    refreshSession().then(setSignedIn);
    const offPush = onPushTokenRefresh(updatePushToken);
    // Opening the app is a good moment to catch the widgets up (iOS throttles their own refreshes).
    const sub = AppState.addEventListener('change', (s) => s === 'active' && refreshWidgets().catch(() => {}));
    return () => {
      offPush();
      sub.remove();
    };
  }, []);

  return (
    <SessionContext.Provider value={{ signedIn, setSignedIn }}>
      <StatusBar style="auto" />
      <Stack screenOptions={{ headerTitleAlign: 'center' }}>
        <Stack.Screen name="index" options={{ title: 'Nexus Mail' }} />
        <Stack.Screen name="settings" options={{ title: 'Widget settings', headerBackVisible: false }} />
        <Stack.Screen name="auth" options={{ title: 'Signing in' }} />
      </Stack>
    </SessionContext.Provider>
  );
}
