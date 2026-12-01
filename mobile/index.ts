import 'expo-router/entry';
import { Platform } from 'react-native';
import { onWidgetRefreshPush } from './src/push';
import { refreshWidgets } from './src/widget/refresh';

if (Platform.OS === 'android') {
  const { registerWidgetTaskHandler } = require('react-native-android-widget');
  registerWidgetTaskHandler(require('./src/widget/taskHandler').widgetTaskHandler);
}
onWidgetRefreshPush(refreshWidgets);
