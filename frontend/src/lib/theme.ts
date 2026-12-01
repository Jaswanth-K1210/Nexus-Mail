import { useCallback, useEffect, useState } from 'react';

const KEY = 'nexus_theme';

function currentIsDark() {
    return document.documentElement.classList.contains('dark');
}

/** Light/dark toggle. index.html applies the stored choice before first paint. */
export function useTheme() {
    const [dark, setDark] = useState<boolean>(() => currentIsDark());

    useEffect(() => {
        document.documentElement.classList.toggle('dark', dark);
    }, [dark]);

    const toggle = useCallback(() => {
        setDark((d) => {
            const next = !d;
            try { localStorage.setItem(KEY, next ? 'dark' : 'light'); } catch { /* private mode */ }
            return next;
        });
    }, []);

    return { dark, toggle };
}
