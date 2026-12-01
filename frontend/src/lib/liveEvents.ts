import { useEffect, useRef } from 'react';
import api from '../api';

export type LiveEvent = { type: string; data: Record<string, unknown> };

/**
 * Subscribe to the backend's Server-Sent Events stream (/api/events/stream).
 *
 * The browser's EventSource can't send an Authorization header, so the stream
 * was never reachable from the UI. This reads it with fetch() instead, parses
 * the SSE frames, and reconnects with backoff.
 */
export function useLiveEvents(onEvent: (e: LiveEvent) => void, enabled = true) {
    const handlerRef = useRef(onEvent);
    useEffect(() => {
        handlerRef.current = onEvent;
    });

    useEffect(() => {
        if (!enabled || typeof fetch === 'undefined' || typeof TextDecoder === 'undefined') return;
        const controller = new AbortController();
        let retry = 0;
        let stopped = false;

        const connect = async () => {
            const token = localStorage.getItem('nexus_token');
            if (!token || stopped) return;
            try {
                const res = await fetch(`${api.defaults.baseURL}/events/stream`, {
                    headers: { Authorization: `Bearer ${token}`, Accept: 'text/event-stream' },
                    signal: controller.signal,
                });
                if (!res.ok || !res.body) throw new Error(`stream ${res.status}`);
                retry = 0;
                const reader = res.body.getReader();
                const decoder = new TextDecoder();
                let buffer = '';
                for (;;) {
                    const { value, done } = await reader.read();
                    if (done) break;
                    buffer += decoder.decode(value, { stream: true });
                    let idx;
                    while ((idx = buffer.indexOf('\n\n')) !== -1) {
                        const frame = buffer.slice(0, idx);
                        buffer = buffer.slice(idx + 2);
                        let type = 'message';
                        const dataLines: string[] = [];
                        for (const line of frame.split('\n')) {
                            if (line.startsWith('event:')) type = line.slice(6).trim();
                            else if (line.startsWith('data:')) dataLines.push(line.slice(5).trim());
                        }
                        if (!dataLines.length) continue; // keep-alive comment
                        try {
                            handlerRef.current({ type, data: JSON.parse(dataLines.join('\n')) });
                        } catch { /* malformed frame */ }
                    }
                }
            } catch {
                if (controller.signal.aborted) return;
            }
            if (stopped) return;
            retry = Math.min(retry + 1, 6);
            setTimeout(connect, 1000 * 2 ** retry);
        };

        connect();
        return () => {
            stopped = true;
            controller.abort();
        };
    }, [enabled]);
}
