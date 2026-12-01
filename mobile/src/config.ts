import Constants from 'expo-constants';

// Set in mobile/.env (local) or in eas.json / EAS environment variables (builds).
export const API_URL = (process.env.EXPO_PUBLIC_API_URL ?? 'http://localhost:8000').replace(/\/$/, '');
export const WEB_URL = (process.env.EXPO_PUBLIC_WEB_URL ?? 'http://localhost:5173').replace(/\/$/, '');

export const APP_GROUP: string = Constants.expoConfig?.extra?.appGroup ?? 'group.com.nexusmail.shared';
export const APP_REDIRECT = 'nexusmail://auth';
