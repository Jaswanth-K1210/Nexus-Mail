import { useState, useRef } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { Search, RefreshCw, Settings, LogOut, Flag, CornerUpLeft, CheckSquare, SunMoon } from 'lucide-react';
import { useKeyboardShortcut } from '../hooks/useKeyboardShortcut';

interface CommandPaletteProps {
    onAction: (actionId: string) => void;
}

const COMMANDS = [
    { id: 'sync', icon: <RefreshCw className="w-4 h-4" />, label: 'Sync Gmail now', shortcut: '' },
    { id: 'search', icon: <Search className="w-4 h-4" />, label: 'Search mail', shortcut: '/' },
    { id: 'go:priority', icon: <Flag className="w-4 h-4" />, label: 'Go to Priority', shortcut: '' },
    { id: 'go:replies', icon: <CornerUpLeft className="w-4 h-4" />, label: 'Go to Needs reply', shortcut: '' },
    { id: 'go:tasks', icon: <CheckSquare className="w-4 h-4" />, label: 'Go to Tasks', shortcut: '' },
    { id: 'theme', icon: <SunMoon className="w-4 h-4" />, label: 'Switch light / dark theme', shortcut: '' },
    { id: 'settings', icon: <Settings className="w-4 h-4" />, label: 'Settings', shortcut: '' },
    { id: 'logout', icon: <LogOut className="w-4 h-4" />, label: 'Sign out', shortcut: '' },
];

export function CommandPalette({ onAction }: CommandPaletteProps) {
    const [isOpen, setIsOpen] = useState(false);
    const [query, setQuery] = useState('');
    const [activeIndex, setActiveIndex] = useState(0);
    const dialogRef = useRef<HTMLDivElement>(null);
    const returnFocusRef = useRef<HTMLElement | null>(null);

    const open = () => {
        returnFocusRef.current = document.activeElement as HTMLElement | null;
        setQuery('');
        setActiveIndex(0);
        setIsOpen(true);
    };

    const close = () => {
        setIsOpen(false);
        returnFocusRef.current?.focus();
    };

    // Toggle on CMD+K / CTRL+K
    const toggle = (e: KeyboardEvent) => {
        e.preventDefault();
        if (isOpen) close();
        else open();
    };
    useKeyboardShortcut({ key: 'k', metaKey: true }, toggle);
    useKeyboardShortcut({ key: 'k', ctrlKey: true }, toggle);

    // Close on Escape
    useKeyboardShortcut({ key: 'Escape' }, () => {
        if (isOpen) close();
    });

    // Keep Tab / Shift+Tab inside the dialog
    const trapFocus = (e: React.KeyboardEvent) => {
        if (e.key !== 'Tab' || !dialogRef.current) return;
        const focusable = dialogRef.current.querySelectorAll<HTMLElement>(
            'input, button, [href], [tabindex]:not([tabindex="-1"])',
        );
        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        if (e.shiftKey && document.activeElement === first) {
            e.preventDefault();
            last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
            e.preventDefault();
            first.focus();
        }
    };

    const filtered = COMMANDS.filter((c) => c.label.toLowerCase().includes(query.toLowerCase()));

    const handleKeyDown = (e: React.KeyboardEvent) => {
        if (e.key === 'ArrowDown') {
            e.preventDefault();
            setActiveIndex((prev) => (prev + 1) % filtered.length);
        } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            setActiveIndex((prev) => (prev - 1 + filtered.length) % filtered.length);
        } else if (e.key === 'Enter') {
            e.preventDefault();
            if (filtered[activeIndex]) {
                handleSelect(filtered[activeIndex].id);
            }
        }
    };

    const handleSelect = (id: string) => {
        close();
        onAction(id);
    };

    return (
        <AnimatePresence>
            {isOpen && (
                <div className="fixed inset-0 z-[120] flex items-start justify-center pt-[15vh] px-4 bg-ink/30">
                    {/* Click outside to close */}
                    <div className="absolute inset-0" onClick={close} />

                    <motion.div
                        ref={dialogRef}
                        role="dialog"
                        aria-modal="true"
                        aria-label="Command palette"
                        onKeyDown={trapFocus}
                        initial={{ opacity: 0, scale: 0.95, y: -20 }}
                        animate={{ opacity: 1, scale: 1, y: 0 }}
                        exit={{ opacity: 0, scale: 0.95, y: -20 }}
                        transition={{ duration: 0.15 }}
                        className="relative w-full max-w-xl bg-surface border border-line rounded-xl shadow-lift overflow-hidden flex flex-col"
                    >
                        <div className="flex items-center px-4 py-3 border-b border-line gap-3">
                            <Search className="w-5 h-5 text-muted" aria-hidden="true" />
                            <input
                                autoFocus
                                type="text"
                                role="combobox"
                                aria-label="Search commands"
                                aria-expanded="true"
                                aria-controls="command-palette-list"
                                aria-activedescendant={filtered[activeIndex] ? `command-${filtered[activeIndex].id}` : undefined}
                                className="flex-1 bg-transparent border-none outline-none text-ink placeholder:text-muted text-base"
                                placeholder="Type a command"
                                value={query}
                                onChange={(e) => {
                                    setQuery(e.target.value);
                                    setActiveIndex(0);
                                }}
                                onKeyDown={handleKeyDown}
                            />
                            <kbd className="text-[11px] text-muted border border-line rounded px-1.5">Esc</kbd>
                        </div>

                        <div id="command-palette-list" role="listbox" aria-label="Commands" className="py-2 max-h-80 overflow-y-auto">
                            {filtered.length === 0 ? (
                                <p className="px-4 py-8 text-center text-muted">No matching commands.</p>
                            ) : (
                                filtered.map((cmd, idx) => (
                                    <div
                                        key={cmd.id}
                                        id={`command-${cmd.id}`}
                                        role="option"
                                        aria-selected={idx === activeIndex}
                                        className={`px-3 py-2.5 mx-2 rounded-lg flex items-center justify-between cursor-pointer ${idx === activeIndex ? 'bg-airblue/10 text-ink' : 'text-ink/75'}`}
                                        onClick={() => handleSelect(cmd.id)}
                                        onMouseEnter={() => setActiveIndex(idx)}
                                    >
                                        <div className="flex items-center gap-3">
                                            {cmd.icon}
                                            <span className="font-medium text-sm">{cmd.label}</span>
                                        </div>
                                        <div className="flex items-center gap-2">
                                            {cmd.shortcut && (
                                                <span className="text-[11px] text-muted px-1.5 rounded border border-line">
                                                    {cmd.shortcut}
                                                </span>
                                            )}
                                        </div>
                                    </div>
                                ))
                            )}
                        </div>
                    </motion.div>
                </div>
            )}
        </AnimatePresence>
    );
}
