import { router } from 'expo-router';
import { useEffect } from 'react';
import { ActivityIndicator, Linking } from 'react-native';
import { WEB_URL } from './config';

/**
 * Widget taps land on nexusmail://email/<id>, /category/<key> or /task/<id>.
 * There is no in-app inbox yet, so open the web dashboard; the query param lets the web app
 * jump to the item once it supports it.
 */
export function OpenInWeb({ param, value }: { param: 'email' | 'category' | 'task'; value?: string }) {
  useEffect(() => {
    const query = value ? `?${param}=${encodeURIComponent(value)}` : '';
    Linking.openURL(`${WEB_URL}/dashboard${query}`).finally(() => router.replace('/'));
  }, [param, value]);
  return <ActivityIndicator style={{ flex: 1 }} />;
}
