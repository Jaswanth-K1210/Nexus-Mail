import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Search, Inbox as InboxIcon } from 'lucide-react';
import toast from 'react-hot-toast';
import api from '../../api';
import { MailThreadCard, type EmailThread } from '../MailThreadCard';
import { EmailDetail, EmailDetailModal, type EmailDetailProps } from '../panel/EmailDetailModal';
import { useKeyboardShortcut } from '../../hooks/useKeyboardShortcut';
import { byNewest, laneOf, needsAction, type Lane } from '../../lib/mail';

function useIsWide() {
    const query = '(min-width: 1024px)';
    const [wide, setWide] = useState(() => typeof window !== 'undefined' && !!window.matchMedia && window.matchMedia(query).matches);
    useEffect(() => {
        if (!window.matchMedia) return;
        const mq = window.matchMedia(query);
        const on = () => setWide(mq.matches);
        mq.addEventListener?.('change', on);
        return () => mq.removeEventListener?.('change', on);
    }, []);
    return wide;
}

function dayBucket(iso: string | undefined, now: Date): string {
    if (!iso) return 'Older';
    const d = new Date(iso);
    const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    const t = d.getTime();
    if (t >= startOfToday) return 'Today';
    if (t >= startOfToday - 86400000) return 'Yesterday';
    if (t >= startOfToday - 6 * 86400000) return 'Earlier this week';
    return 'Older';
}

export interface InboxViewProps extends Pick<EmailDetailProps, 'taskStatuses' | 'onToggleTask' | 'onReplied'> {
    title: string;
    description: ReactNode;
    threads: EmailThread[];
    lanes: Lane[];
    /** Show the lane filter chips (All mail) */
    showLaneFilter?: boolean;
    selectedId: string | null;
    onSelect: (id: string | null) => void;
    onRead: (id: string) => void;
    onArchived: (id: string) => void;
    emptyState: ReactNode;
    searchRef?: React.RefObject<HTMLInputElement | null>;
}

export function InboxView({
    title, description, threads, lanes, showLaneFilter = false, selectedId, onSelect,
    onRead, onArchived, onReplied, taskStatuses, onToggleTask, emptyState, searchRef,
}: InboxViewProps) {
    const wide = useIsWide();
    const [query, setQuery] = useState('');
    const [laneKey, setLaneKey] = useState<string>('all');
    const [modalOpen, setModalOpen] = useState(false);
    const rowRefs = useRef(new Map<string, HTMLButtonElement>());
    const [now] = useState(() => new Date());

    const laneCounts = useMemo(() => {
        const counts = new Map<string, number>();
        for (const t of threads) {
            const l = laneOf(t, lanes);
            const k = l?.key ?? 'other';
            counts.set(k, (counts.get(k) ?? 0) + 1);
        }
        return counts;
    }, [threads, lanes]);

    // The visible list, in the exact order it is drawn. j/k walk this list,
    // so keyboard movement always matches what is on screen.
    const visible = useMemo(() => {
        const q = query.trim().toLowerCase();
        return threads
            .filter((t) => {
                if (showLaneFilter && laneKey !== 'all') {
                    const k = laneOf(t, lanes)?.key ?? 'other';
                    if (k !== laneKey) return false;
                }
                if (!q) return true;
                return [t.sender, t.senderEmail, t.subject, t.snippet, t.summary]
                    .some((f) => (f || '').toLowerCase().includes(q));
            })
            .sort(byNewest);
    }, [threads, query, laneKey, showLaneFilter, lanes]);

    const groups = useMemo(() => {
        const out: { label: string; items: EmailThread[] }[] = [];
        for (const t of visible) {
            const label = dayBucket(t.receivedAt, now);
            const last = out[out.length - 1];
            if (last && last.label === label) last.items.push(t);
            else out.push({ label, items: [t] });
        }
        return out;
    }, [visible, now]);

    // Desktop: keep something open in the reading pane
    useEffect(() => {
        if (!wide) return;
        if (visible.length && (!selectedId || !visible.some((t) => t.id === selectedId))) {
            onSelect(visible[0].id);
        }
    }, [wide, visible, selectedId, onSelect]);

    useEffect(() => {
        if (selectedId) rowRefs.current.get(selectedId)?.scrollIntoView({ block: 'nearest' });
    }, [selectedId]);

    const open = (id: string) => {
        onSelect(id);
        if (!wide) setModalOpen(true);
    };

    const move = (delta: number) => {
        if (modalOpen || !visible.length) return;
        const idx = visible.findIndex((t) => t.id === selectedId);
        const next = visible[Math.max(0, Math.min(visible.length - 1, (idx === -1 ? -1 : idx) + delta))];
        if (next) onSelect(next.id);
    };

    const archiveSelected = async () => {
        if (!selectedId) return;
        const idx = visible.findIndex((t) => t.id === selectedId);
        const nextId = visible[idx + 1]?.id ?? visible[idx - 1]?.id ?? null;
        try {
            await api.post(`/gmail/emails/${selectedId}/archive`);
            onArchived(selectedId);
            onSelect(nextId);
            toast.success('Archived');
        } catch {
            toast.error("Couldn't archive this email.");
        }
    };

    useKeyboardShortcut({ key: 'j' }, () => move(1));
    useKeyboardShortcut({ key: 'ArrowDown' }, (e) => { e.preventDefault(); move(1); });
    useKeyboardShortcut({ key: 'k' }, () => move(-1));
    useKeyboardShortcut({ key: 'ArrowUp' }, (e) => { e.preventDefault(); move(-1); });
    useKeyboardShortcut({ key: 'Enter' }, () => { if (selectedId && !wide) setModalOpen(true); });
    useKeyboardShortcut({ key: 'e' }, () => { if (!modalOpen) archiveSelected(); });
    useKeyboardShortcut({ key: '/' }, (e) => { e.preventDefault(); searchRef?.current?.focus(); });

    const handleArchived = (id: string) => {
        const idx = visible.findIndex((t) => t.id === id);
        const nextId = visible[idx + 1]?.id ?? visible[idx - 1]?.id ?? null;
        onArchived(id);
        onSelect(nextId);
        setModalOpen(false);
    };

    const detailProps = { onRead, onArchived: handleArchived, onReplied, taskStatuses, onToggleTask };

    return (
        <div className="h-full flex min-h-0">
            {/* List */}
            <section className="flex flex-col min-h-0 w-full lg:w-[400px] xl:w-[440px] lg:border-r border-line bg-surface" aria-label={title}>
                <div className="px-5 pt-6 pb-3">
                    <h1 className="h-display text-[28px] font-[650] leading-none">{title}</h1>
                    <p className="text-sm text-muted mt-2">{description}</p>
                    <label className="relative block mt-4">
                        <span className="sr-only">Search {title}</span>
                        <Search className="w-4 h-4 text-muted absolute left-3 top-1/2 -translate-y-1/2" />
                        <input
                            ref={searchRef}
                            className="field pl-9"
                            placeholder="Search sender, subject or summary"
                            value={query}
                            onChange={(e) => setQuery(e.target.value)}
                            onKeyDown={(e) => { if (e.key === 'Escape') { setQuery(''); e.currentTarget.blur(); } }}
                        />
                        <kbd className="hidden sm:block absolute right-3 top-1/2 -translate-y-1/2 text-[11px] text-muted border border-line rounded px-1.5">/</kbd>
                    </label>
                    {showLaneFilter && (
                        <div className="flex gap-1.5 mt-3 overflow-x-auto pb-1 -mx-1 px-1" role="group" aria-label="Filter by type">
                            <button className="chip shrink-0" aria-pressed={laneKey === 'all'} onClick={() => setLaneKey('all')}>
                                Everything <span className="tabular-nums opacity-70">{threads.length}</span>
                            </button>
                            {[...lanes, { key: 'other', label: 'Other', dot: 'bg-slate-300', categories: [] }]
                                .filter((l) => (laneCounts.get(l.key) ?? 0) > 0)
                                .map((l) => (
                                    <button key={l.key} className="chip shrink-0" aria-pressed={laneKey === l.key} onClick={() => setLaneKey(l.key)}>
                                        <span className={`w-1.5 h-1.5 rounded-full ${l.dot}`} />
                                        {l.label} <span className="tabular-nums opacity-70">{laneCounts.get(l.key)}</span>
                                    </button>
                                ))}
                        </div>
                    )}
                </div>

                <div className="flex-1 overflow-y-auto min-h-0 border-t border-line">
                    {visible.length === 0 ? (
                        <div className="p-8 text-center">
                            {query ? (
                                <>
                                    <p className="text-ink font-medium">Nothing matches “{query}”.</p>
                                    <button className="btn mt-3" onClick={() => setQuery('')}>Clear search</button>
                                </>
                            ) : emptyState}
                        </div>
                    ) : (
                        groups.map((g) => (
                            <div key={g.label}>
                                <h2 className="sticky top-0 z-[1] bg-surface/95 backdrop-blur px-5 py-1.5 text-xs font-medium text-muted border-b border-line">
                                    {g.label}
                                </h2>
                                {g.items.map((t) => {
                                    const lane = laneOf(t, lanes);
                                    return (
                                        <MailThreadCard
                                            key={t.id}
                                            ref={(el) => { if (el) rowRefs.current.set(t.id, el); else rowRefs.current.delete(t.id); }}
                                            thread={t}
                                            isSelected={t.id === selectedId}
                                            onClick={() => open(t.id)}
                                            lane={lane ? { label: lane.label, dot: lane.dot } : undefined}
                                            priority={needsAction(t)}
                                        />
                                    );
                                })}
                            </div>
                        ))
                    )}
                </div>
                <p className="hidden lg:block px-5 py-2 text-[11px] text-muted border-t border-line">
                    <kbd className="font-sans">j</kbd>/<kbd className="font-sans">k</kbd> to move, <kbd className="font-sans">e</kbd> to archive, <kbd className="font-sans">/</kbd> to search
                </p>
            </section>

            {/* Reading pane */}
            {wide && (
                <section className="flex-1 min-w-0 bg-paper" aria-label="Reading pane">
                    {selectedId ? (
                        <EmailDetail key={selectedId} emailId={selectedId} {...detailProps} />
                    ) : (
                        <div className="h-full flex flex-col items-center justify-center text-muted gap-2">
                            <InboxIcon className="w-6 h-6" />
                            <p className="text-sm">Pick an email to read it here.</p>
                        </div>
                    )}
                </section>
            )}

            {!wide && (
                <EmailDetailModal
                    isOpen={modalOpen}
                    emailId={selectedId || ''}
                    onClose={() => setModalOpen(false)}
                    {...detailProps}
                />
            )}
        </div>
    );
}
