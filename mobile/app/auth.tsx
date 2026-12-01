import { Redirect, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { ActivityIndicator, Text, View } from 'react-native';
import { completeSignIn } from '../src/session';
import { useSession } from '../src/SessionContext';

/**
 * nexusmail://auth lands here when Android hands the sign-in redirect to the app as a deep link
 * instead of to the open auth session. Usually signIn() has already handled the code.
 */
export default function AuthRedirect() {
  const { code, error } = useLocalSearchParams<{ code?: string; error?: string }>();
  const { signedIn, setSignedIn } = useSession();
  const [failed, setFailed] = useState<string | null>(error ?? null);

  useEffect(() => {
    if (signedIn || !code || error) return;
    completeSignIn(code)
      .then(() => setSignedIn(true))
      .catch((e) => setFailed(e?.message ?? 'Sign-in failed'));
  }, [code, error, signedIn, setSignedIn]);

  if (signedIn) return <Redirect href="/settings" />;
  if (failed || !code) return <Redirect href="/" />;
  return (
    <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center', gap: 12 }}>
      <ActivityIndicator />
      <Text>Finishing sign-in…</Text>
    </View>
  );
}
