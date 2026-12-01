import * as SecureStore from 'expo-secure-store';
import { API_URL } from '../config';
import { WIDGET_TOKEN_KEY } from '../storage';

// Android widget data. The widget task runs in this app's JS runtime, so it reads the device token
// from SecureStore (backed by SharedPreferences) and caches there too. iOS has its own Swift copy.

export type Important = { id: string; sender: string | null; summary: string; reason: string; link: string };
export type Category = { key: string; label: string; unread: number };
export type Task = {
  id: string;
  task: string;
  deadline: string | null;
  deadline_text: string | null;
  priority: 'high' | 'medium' | 'low';
  link: string;
};
export type Payload = { generated_at: string; important: Important[]; categories: Category[]; tasks: Task[] };

export type Page = 'important' | 'categories' | 'tasks';
export type WidgetState =
  | { kind: 'signed_out' }
  | { kind: 'offline' } // never fetched successfully
  | { kind: 'ok'; payload: Payload; updatedAt: number; stale: boolean };

const CACHE = 'widget_cache';
const TAB = 'widget_tab';

async function request<T>(token: string, path: string, method = 'GET'): Promise<T> {
  const res = await fetch(`${API_URL}/api${path}`, { method, headers: { Authorization: `Device ${token}` } });
  if (!res.ok) throw Object.assign(new Error(`HTTP ${res.status}`), { status: res.status });
  return res.json();
}

async function readCache(): Promise<{ payload: Payload; updatedAt: number } | null> {
  try {
    const raw = await SecureStore.getItemAsync(CACHE);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

const writeCache = (payload: Payload) =>
  SecureStore.setItemAsync(CACHE, JSON.stringify({ payload, updatedAt: Date.now() }));

function fromCache(cached: Awaited<ReturnType<typeof readCache>>): WidgetState {
  return cached ? { kind: 'ok', ...cached, stale: true } : { kind: 'offline' };
}

/** Fresh payload, or the last good one marked stale when the network fails. */
export async function loadWidget(): Promise<WidgetState> {
  const token = await SecureStore.getItemAsync(WIDGET_TOKEN_KEY);
  if (!token) return { kind: 'signed_out' };
  try {
    const payload = await request<Payload>(token, '/widget');
    await writeCache(payload);
    return { kind: 'ok', payload, updatedAt: Date.now(), stale: false };
  } catch (e: any) {
    if (e?.status === 401) {
      // Token revoked (signed out elsewhere): drop it so the widget asks to sign in.
      await SecureStore.deleteItemAsync(WIDGET_TOKEN_KEY);
      await SecureStore.deleteItemAsync(CACHE);
      return { kind: 'signed_out' };
    }
    return fromCache(await readCache());
  }
}

/** Cached state only, for fast redraws (tab switches) without a network call. */
export async function cachedWidget(): Promise<WidgetState> {
  if (!(await SecureStore.getItemAsync(WIDGET_TOKEN_KEY))) return { kind: 'signed_out' };
  const cached = await readCache();
  return cached ? { kind: 'ok', ...cached, stale: false } : loadWidget();
}

/** Marks a task done and returns the new state; on failure, the cached state unchanged. */
export async function completeTask(id: string): Promise<WidgetState> {
  const token = await SecureStore.getItemAsync(WIDGET_TOKEN_KEY);
  if (!token) return { kind: 'signed_out' };
  const cached = await readCache();
  try {
    const { tasks } = await request<{ tasks: Task[] }>(token, `/widget/tasks/${encodeURIComponent(id)}/done`, 'POST');
    if (!cached) return loadWidget();
    const payload = { ...cached.payload, tasks };
    await writeCache(payload);
    return { kind: 'ok', payload, updatedAt: Date.now(), stale: false };
  } catch {
    return fromCache(cached);
  }
}

export async function getTab(): Promise<Page> {
  const tab = await SecureStore.getItemAsync(TAB);
  return tab === 'categories' || tab === 'tasks' ? tab : 'important';
}

export const setTab = (tab: Page) => SecureStore.setItemAsync(TAB, tab);

export const clearWidgetCache = () => SecureStore.deleteItemAsync(CACHE);
