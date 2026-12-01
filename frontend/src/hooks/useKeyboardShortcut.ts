import { useEffect, useRef } from 'react';

type KeyCombo = {
    key: string;
    ctrlKey?: boolean;
    metaKey?: boolean;
    shiftKey?: boolean;
    altKey?: boolean;
    /** Fire even while the user is typing in an input/textarea. Defaults to
     *  true for Escape and modifier combos (Ctrl/Cmd+K), false otherwise. */
    allowInInputs?: boolean;
};

function isTypingTarget(target: EventTarget | null): boolean {
    if (!(target instanceof HTMLElement)) return false;
    const tag = target.tagName;
    return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable;
}

export function useKeyboardShortcut(combo: KeyCombo, callback: (e: KeyboardEvent) => void) {
    // Keep the latest callback without re-binding the listener every render.
    const cbRef = useRef(callback);
    useEffect(() => {
        cbRef.current = callback;
    });

    const { key, ctrlKey, metaKey, shiftKey, altKey, allowInInputs } = combo;

    useEffect(() => {
        const allowWhileTyping = allowInInputs ?? (key === 'Escape' || !!ctrlKey || !!metaKey);
        const handler = (e: KeyboardEvent) => {
            const match =
                e.key.toLowerCase() === key.toLowerCase() &&
                !!e.ctrlKey === !!ctrlKey &&
                !!e.metaKey === !!metaKey &&
                !!e.shiftKey === !!shiftKey &&
                !!e.altKey === !!altKey;
            if (!match) return;
            // Typing "j" in the search box must not move the selection.
            if (!allowWhileTyping && isTypingTarget(e.target)) return;
            cbRef.current(e);
        };
        window.addEventListener('keydown', handler);
        return () => window.removeEventListener('keydown', handler);
    }, [key, ctrlKey, metaKey, shiftKey, altKey, allowInInputs]);
}
