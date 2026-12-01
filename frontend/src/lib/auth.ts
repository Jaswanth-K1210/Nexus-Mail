import api from '../api';

export const OAUTH_STATE_KEY = 'nexus_oauth_state';

/** Start Google OAuth with a random `state` so the callback can reject forged redirects (CSRF). */
export async function startGoogleSignIn() {
    const state = Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('');
    sessionStorage.setItem(OAUTH_STATE_KEY, state);
    const res = await api.get('/auth/google/url', { params: { state } });
    if (!res.data?.auth_url) throw new Error('no auth url');
    window.location.href = res.data.auth_url;
}
