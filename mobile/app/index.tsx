import { Redirect } from 'expo-router';
import { useState } from 'react';
import { ActivityIndicator, Linking, Pressable, StyleSheet, Switch, Text, View } from 'react-native';
import { WEB_URL } from '../src/config';
import { signIn } from '../src/session';
import { useSession } from '../src/SessionContext';

export default function SignInScreen() {
  const { signedIn, setSignedIn } = useSession();
  const [agreed, setAgreed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (signedIn === null) return <ActivityIndicator style={styles.center} />;
  if (signedIn) return <Redirect href="/settings" />;

  async function onSignIn() {
    setBusy(true);
    setError(null);
    try {
      if (await signIn()) setSignedIn(true);
    } catch (e: any) {
      setError(e?.message ?? 'Sign-in failed.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <View style={styles.container}>
      <Text style={styles.title}>Your inbox on your home screen</Text>
      <Text style={styles.body}>
        Sign in with the Google account you use for Nexus Mail, then add the Nexus Mail widget to your home screen.
      </Text>

      <View style={styles.row}>
        <Switch value={agreed} onValueChange={setAgreed} accessibilityLabel="Agree to the terms and privacy policy" />
        <Text style={styles.consent}>
          I agree to the{' '}
          <Text style={styles.link} onPress={() => Linking.openURL(`${WEB_URL}/terms`)}>Terms of Service</Text> and{' '}
          <Text style={styles.link} onPress={() => Linking.openURL(`${WEB_URL}/privacy`)}>Privacy Policy</Text>.
        </Text>
      </View>

      <Pressable
        accessibilityRole="button"
        disabled={!agreed || busy}
        onPress={onSignIn}
        style={[styles.button, (!agreed || busy) && styles.buttonDisabled]}
      >
        {busy ? <ActivityIndicator color="#fff" /> : <Text style={styles.buttonText}>Sign in with Google</Text>}
      </Pressable>
      {error && <Text style={styles.error}>{error}</Text>}
    </View>
  );
}

const styles = StyleSheet.create({
  center: { flex: 1 },
  container: { flex: 1, padding: 24, gap: 20, justifyContent: 'center' },
  title: { fontSize: 24, fontWeight: '700' },
  body: { fontSize: 16, lineHeight: 22, color: '#555' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  consent: { flex: 1, fontSize: 14, lineHeight: 20 },
  link: { textDecorationLine: 'underline' },
  button: { backgroundColor: '#1a73e8', borderRadius: 10, paddingVertical: 14, alignItems: 'center' },
  buttonDisabled: { opacity: 0.4 },
  buttonText: { color: '#fff', fontSize: 16, fontWeight: '600' },
  error: { color: '#c5221f' },
});
