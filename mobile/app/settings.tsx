import { Redirect } from 'expo-router';
import { useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Switch, Text, View } from 'react-native';
import { api, ApiError } from '../src/api';
import { signOutDevice } from '../src/session';
import { useSession } from '../src/SessionContext';

export default function SettingsScreen() {
  const { signedIn, setSignedIn } = useSession();
  const [privateMode, setPrivateMode] = useState<boolean | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!signedIn) return;
    api<{ widget_private: boolean }>('/widget/settings')
      .then((s) => setPrivateMode(s.widget_private))
      .catch(onError);
  }, [signedIn]);

  if (!signedIn) return <Redirect href="/" />;

  function onError(e: unknown) {
    if (e instanceof ApiError && e.status === 401) {
      setSignedIn(false); // session expired: back to sign-in
      return;
    }
    setError('Could not reach Nexus Mail. Check your connection.');
  }

  async function togglePrivate(value: boolean) {
    const previous = privateMode;
    setPrivateMode(value);
    setError(null);
    try {
      await api('/widget/settings', { method: 'PATCH', json: { widget_private: value } });
    } catch (e) {
      setPrivateMode(previous);
      onError(e);
    }
  }

  async function signOut() {
    await signOutDevice();
    setSignedIn(false);
  }

  return (
    <View style={styles.container}>
      <Text style={styles.body}>
        You're signed in. Long-press your home screen, choose Widgets, and add Nexus Mail.
      </Text>

      <View style={styles.row}>
        <View style={{ flex: 1 }}>
          <Text style={styles.label}>Private mode</Text>
          <Text style={styles.hint}>Hide senders and summaries in the widget.</Text>
        </View>
        {privateMode === null ? (
          <ActivityIndicator />
        ) : (
          <Switch value={privateMode} onValueChange={togglePrivate} accessibilityLabel="Private mode" />
        )}
      </View>
      {error && <Text style={styles.error}>{error}</Text>}

      <Pressable accessibilityRole="button" onPress={signOut} style={styles.signOut}>
        <Text style={styles.signOutText}>Sign out of this device</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, padding: 24, gap: 24 },
  body: { fontSize: 16, lineHeight: 22, color: '#555' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  label: { fontSize: 16, fontWeight: '600' },
  hint: { fontSize: 13, color: '#777', marginTop: 2 },
  error: { color: '#c5221f' },
  signOut: { marginTop: 'auto', paddingVertical: 14, alignItems: 'center' },
  signOutText: { color: '#c5221f', fontSize: 16, fontWeight: '600' },
});
