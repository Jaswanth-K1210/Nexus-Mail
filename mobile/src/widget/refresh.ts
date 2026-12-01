import { Platform } from 'react-native';

/** Redraw the home-screen widgets on either platform with fresh data. */
export async function refreshWidgets() {
  if (Platform.OS === 'ios') {
    // iOS widgets fetch for themselves; just ask WidgetKit to reload their timelines.
    const { ExtensionStorage } = require('@bacons/apple-targets') as typeof import('@bacons/apple-targets');
    ExtensionStorage.reloadWidget();
  } else if (Platform.OS === 'android') {
    const { refreshAllWidgets } = require('./taskHandler') as typeof import('./taskHandler');
    await refreshAllWidgets();
  }
}
