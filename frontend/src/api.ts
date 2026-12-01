import axios, { isAxiosError } from 'axios';

const api = axios.create({
    baseURL: import.meta.env.VITE_API_URL || '/api',
    timeout: 30000,
    headers: {
        'Content-Type': 'application/json',
    },
});

// Add interceptor to include the JWT token
api.interceptors.request.use((config) => {
    const token = localStorage.getItem('nexus_token');
    if (token) {
        config.headers.Authorization = `Bearer ${token}`;
    }
    return config;
});

// Handle 401 responses — try silent refresh, then redirect to login
let isRefreshing = false;
type Subscriber = { resolve: (token: string) => void; reject: (err: unknown) => void };
let refreshSubscribers: Subscriber[] = [];

function onRefreshed(token: string) {
    refreshSubscribers.forEach((s) => s.resolve(token));
    refreshSubscribers = [];
}

// Previously queued requests were simply dropped when the refresh failed, so
// their promises never settled and spinners ran forever.
function onRefreshFailed(err: unknown) {
    refreshSubscribers.forEach((s) => s.reject(err));
    refreshSubscribers = [];
}

api.interceptors.response.use(
    (response) => response,
    async (error) => {
        const originalRequest = error.config;

        if (error.response?.status === 401 && !originalRequest._retry) {
            // Don't try to refresh the refresh request itself
            if (originalRequest.url?.includes('/auth/refresh')) {
                localStorage.removeItem('nexus_token');
                if (window.location.pathname !== '/' && window.location.pathname !== '/login') {
                    window.location.href = '/login';
                }
                return Promise.reject(error);
            }

            if (isRefreshing) {
                // Queue this request until refresh completes
                return new Promise((resolve, reject) => {
                    refreshSubscribers.push({
                        resolve: (token: string) => {
                            originalRequest.headers.Authorization = `Bearer ${token}`;
                            resolve(api(originalRequest));
                        },
                        reject,
                    });
                });
            }

            originalRequest._retry = true;
            isRefreshing = true;

            try {
                const token = localStorage.getItem('nexus_token');
                if (!token) throw new Error('No token');

                const res = await axios.post(
                    `${api.defaults.baseURL}/auth/refresh`,
                    {},
                    { headers: { Authorization: `Bearer ${token}` } }
                );

                const newToken = res.data.access_token;
                localStorage.setItem('nexus_token', newToken);
                isRefreshing = false;
                onRefreshed(newToken);

                originalRequest.headers.Authorization = `Bearer ${newToken}`;
                return api(originalRequest);
            } catch {
                isRefreshing = false;
                onRefreshFailed(error);
                localStorage.removeItem('nexus_token');
                if (window.location.pathname !== '/' && window.location.pathname !== '/login') {
                    window.location.href = '/login';
                }
                return Promise.reject(error);
            }
        }

        return Promise.reject(error);
    }
);

/**
 * Sync Gmail, then run the AI pipeline until nothing is left to process.
 * The backend handles 10 emails per /process call, so one call isn't enough.
 * Stops early when a pass makes no progress (e.g. AI provider erroring) so a
 * persistent failure can't loop forever. A 429 means "slow down", not "your
 * Google account is broken": stop and let the background worker finish.
 */
export async function syncAndProcess(maxPasses = 15, onProgress?: (processed: number) => void) {
    const opts = { timeout: 180000 };
    await api.post('/gmail/sync', null, opts);
    let total = 0;
    for (let i = 0; i < maxPasses; i++) {
        try {
            const { data } = await api.post('/gmail/process', null, opts);
            total += data?.processed ?? 0;
            onProgress?.(total);
            if (!data?.processed) return { failed: data?.errors > 0, rateLimited: false, processed: total };
        } catch (err) {
            if (isAxiosError(err) && err.response?.status === 429) {
                return { failed: false, rateLimited: true, processed: total };
            }
            throw err;
        }
    }
    return { failed: false, rateLimited: false, processed: total };
}

export default api;
