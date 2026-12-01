import { motion, AnimatePresence } from 'framer-motion';
import {
    X, Send, Archive, Loader2, ShieldAlert, RefreshCw, PenLine, ChevronDown,
    ImageOff, MessageSquare,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { isAxiosError } from 'axios';
import toast from 'react-hot-toast';
import clsx from 'clsx';
import api from '../../api';
import { sanitizeHTML } from '../../utils/sanitize';
import { humanCategory, initials, riskText } from '../../lib/mail';
import { useKeyboardShortcut } from '../../hooks/useKeyboardShortcut';

type ActionItem = string | { task?: string; action?: string; due_date?: string; deadline?: string; assignee?: string };

interface EmailDetailData {
    _id?: string;
    gmail_id?: string;
    thread_id?: string;
    subject?: string;
    snippet?: string;
    body_text?: string;
    body_html?: string;
    sender_name?: string;
    sender_email?: string;
    received_at: string;
    category?: string;
    priority_score?: number;
    suggested_action?: string;
    summary?: string;
    ai_summary?: string;
    risk_flags?: unknown[];
    action_items?: ActionItem[];
}

interface Draft {
    _id: string;
    email_id: string;
    draft_body?: string;
    ai_confidence: number;
}

export interface EmailDetailProps {
    emailId: string;
    onClose?: () => void;
    onArchived?: (id: string) => void;
    onRead?: (id: string) => void;
    onReplied?: (id: string) => void;
    /** action-item statuses keyed `${emailId}_${index}` (same ids as /assistant/timeline) */
    taskStatuses?: Record<string, string>;
    onToggleTask?: (taskId: string, done: boolean) => void;
}

const NO_DRAFT_CATEGORIES = new Set(['spam', 'promotional', 'newsletter']);
const BASE_CATEGORIES = ['important', 'requires_response', 'meeting_invitation', 'newsletter', 'promotional', 'social', 'transactional', 'spam'];
const REFINE_STYLES: { key: string; label: string }[] = [
    { key: 'polish', label: 'Polish' },
    { key: 'shorter', label: 'Shorter' },
    { key: 'formal', label: 'More formal' },
    { key: 'casual', label: 'More casual' },
];

const ACTION_COPY: Record<string, string> = {
    'ACTION REQUIRED': 'Needs action from you',
    'REVIEW ONLY': 'Worth a read',
    'LOW RELEVANCE': 'Low relevance',
    'AUTO-ARCHIVE': 'Safe to archive',
};

/** Sanitise sender HTML and, unless allowed, neutralise remote images (tracking pixels). */
function prepareHtml(html: string, showImages: boolean): { html: string; blocked: number } {
    const clean = sanitizeHTML(html);
    if (typeof DOMParser === 'undefined') return { html: clean, blocked: 0 };
    const doc = new DOMParser().parseFromString(clean, 'text/html');
    doc.querySelectorAll('style, link').forEach((n) => n.remove());
    let blocked = 0;
    doc.querySelectorAll('img').forEach((img) => {
        const src = img.getAttribute('src') || '';
        if (!showImages && /^https?:/i.test(src)) {
            img.removeAttribute('src');
            img.setAttribute('alt', img.getAttribute('alt') || '');
            blocked++;
        }
    });
    doc.querySelectorAll('a').forEach((a) => {
        a.setAttribute('target', '_blank');
        a.setAttribute('rel', 'noopener noreferrer nofollow');
    });
    return { html: doc.body.innerHTML, blocked };
}

function errorDetail(err: unknown, fallback: string) {
    return (isAxiosError(err) && typeof err.response?.data?.detail === 'string' && err.response.data.detail) || fallback;
}

export function EmailDetail({ emailId, onClose, onArchived, onRead, onReplied, taskStatuses = {}, onToggleTask }: EmailDetailProps) {
    const [email, setEmail] = useState<EmailDetailData | null>(null);
    const [threadMessages, setThreadMessages] = useState<EmailDetailData[]>([]);
    const [draft, setDraft] = useState<Draft | null>(null);
    const [draftBody, setDraftBody] = useState('');
    const [loading, setLoading] = useState(true);
    const [loadError, setLoadError] = useState(false);
    const [sending, setSending] = useState(false);
    const [generating, setGenerating] = useState(false);
    const [refining, setRefining] = useState<string | null>(null);
    const [showThread, setShowThread] = useState(false);
    const [showReclassify, setShowReclassify] = useState(false);
    const [showImages, setShowImages] = useState(false);
    const [archiving, setArchiving] = useState(false);

    useEffect(() => {
        let cancelled = false;
        setLoading(true);
        setLoadError(false);
        setEmail(null);
        setDraft(null);
        setDraftBody('');
        setThreadMessages([]);
        setShowThread(false);
        setShowReclassify(false);
        setShowImages(false);

        (async () => {
            try {
                const { data } = await api.get(`/gmail/emails/${emailId}`);
                if (cancelled) return;
                setEmail(data);
                onRead?.(emailId);

                const [threadRes, draftsRes] = await Promise.allSettled([
                    data.thread_id ? api.get(`/gmail/threads/${data.thread_id}`) : Promise.resolve(null),
                    api.get('/drafts'),
                ]);
                if (cancelled) return;
                if (threadRes.status === 'fulfilled' && threadRes.value) {
                    const msgs = threadRes.value.data.messages || [];
                    if (msgs.length > 1) setThreadMessages(msgs);
                }
                if (draftsRes.status === 'fulfilled') {
                    const found = (draftsRes.value.data.drafts || []).find((d: Draft) => d.email_id === emailId);
                    if (found) {
                        setDraft(found);
                        setDraftBody(found.draft_body || '');
                    }
                }
            } catch {
                if (!cancelled) setLoadError(true);
            } finally {
                if (!cancelled) setLoading(false);
            }
        })();
        return () => { cancelled = true; };
        // onRead intentionally excluded: it changes identity every parent render
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [emailId]);

    const body = useMemo(() => {
        if (!email) return null;
        if (email.body_html) return prepareHtml(email.body_html, showImages);
        return null;
    }, [email, showImages]);

    const handleArchive = async () => {
        try {
            setArchiving(true);
            const { data } = await api.post(`/gmail/emails/${emailId}/archive`);
            toast.success(data?.gmail_archived === false ? 'Archived in Nexus. Sign in again to archive in Gmail too.' : 'Archived');
            onArchived?.(emailId);
        } catch (err) {
            toast.error(errorDetail(err, "Couldn't archive this email."));
        } finally {
            setArchiving(false);
        }
    };

    const handleSendDraft = async () => {
        if (!draft) return;
        try {
            setSending(true);
            if (draftBody !== draft.draft_body) {
                await api.put(`/drafts/${draft._id}/edit`, { body: draftBody });
            }
            await api.post(`/drafts/${draft._id}/approve`);
            toast.success(`Reply sent to ${email?.sender_name || email?.sender_email || 'sender'}`);
            setDraft(null);
            setDraftBody('');
            onReplied?.(emailId);
        } catch (err) {
            toast.error(errorDetail(err, "Reply not sent. Check your Google connection and try again."));
        } finally {
            setSending(false);
        }
    };

    const handleGenerateDraft = async () => {
        try {
            setGenerating(true);
            if (draft?._id) {
                try { await api.post(`/drafts/${draft._id}/reject`); } catch { /* already gone */ }
                setDraft(null);
                setDraftBody('');
            }
            const res = await api.post(`/drafts/generate/${emailId}`);
            setDraft(res.data);
            setDraftBody(res.data.draft_body || '');
        } catch (err) {
            toast.error(errorDetail(err, "Couldn't write a draft. Try again in a moment."));
        } finally {
            setGenerating(false);
        }
    };

    const handleDiscardDraft = async () => {
        if (!draft) return;
        try { await api.post(`/drafts/${draft._id}/reject`); } catch { /* ignore */ }
        setDraft(null);
        setDraftBody('');
    };

    const handleRefine = async (style: string) => {
        if (!draft?._id) return;
        try {
            setRefining(style);
            const res = await api.post(`/drafts/${draft._id}/refine`, { style });
            setDraft(res.data);
            setDraftBody(res.data.draft_body || '');
        } catch (err) {
            toast.error(errorDetail(err, "Couldn't rewrite the draft."));
        } finally {
            setRefining(null);
        }
    };

    const handleReclassify = async (newCategory: string) => {
        try {
            await api.put(`/gmail/emails/${emailId}/category`, { category: newCategory });
            setEmail((prev) => (prev ? { ...prev, category: newCategory } : prev));
            setShowReclassify(false);
            toast.success(`Moved to ${humanCategory(newCategory)}`);
        } catch (err) {
            toast.error(errorDetail(err, "Couldn't change the category."));
        }
    };

    if (loading) {
        return (
            <div className="h-full flex items-center justify-center text-muted gap-2" role="status">
                <Loader2 className="w-4 h-4 animate-spin" /> Opening email…
            </div>
        );
    }
    if (loadError || !email) {
        return (
            <div className="h-full flex flex-col items-center justify-center text-center gap-3 p-8">
                <p className="text-ink font-medium">This email couldn't be opened.</p>
                <p className="text-sm text-muted max-w-xs">It may have been deleted or archived. Sync again to refresh your inbox.</p>
                {onClose && <button className="btn" onClick={onClose}>Close</button>}
            </div>
        );
    }

    const summaryText = email.ai_summary || email.summary;
    const category = (email.category || '').toLowerCase().trim();
    const risks = (email.risk_flags || []).map(riskText);
    const actions = email.action_items || [];
    const senderLabel = email.sender_name || email.sender_email || 'Unknown sender';
    const actionCopy = ACTION_COPY[(email.suggested_action || '').toUpperCase()];
    const priority = email.priority_score ?? 50;

    return (
        <article className="h-full flex flex-col min-h-0" aria-label={email.subject || 'Email'}>
            {/* Header */}
            <header className="px-6 lg:px-8 pt-6 pb-4 border-b border-line">
                <div className="flex items-start gap-3">
                    <h2 className="h-display text-[22px] leading-tight font-[650] flex-1 min-w-0 break-words">
                        {email.subject || '(no subject)'}
                    </h2>
                    <div className="flex items-center gap-1 shrink-0">
                        <button className="btn btn-ghost !px-2.5" onClick={handleArchive} disabled={archiving} title="Archive (e)">
                            {archiving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Archive className="w-4 h-4" />}
                            <span className="sr-only sm:not-sr-only">Archive</span>
                        </button>
                        {onClose && (
                            <button className="btn btn-ghost !px-2.5" onClick={onClose} aria-label="Close email">
                                <X className="w-4 h-4" />
                            </button>
                        )}
                    </div>
                </div>
                <div className="flex items-center gap-3 mt-3">
                    <span className="w-9 h-9 rounded-full bg-sunk border border-line flex items-center justify-center text-xs font-semibold text-ink">
                        {initials(senderLabel)}
                    </span>
                    <div className="min-w-0 text-sm">
                        <p className="text-ink font-medium truncate">
                            {email.sender_name || email.sender_email}
                            {email.sender_name && email.sender_email && <span className="text-muted font-normal"> &lt;{email.sender_email}&gt;</span>}
                        </p>
                        <p className="text-muted text-xs">
                            {new Date(email.received_at).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}
                        </p>
                    </div>
                </div>
            </header>

            <div className="flex-1 overflow-y-auto min-h-0">
                <div className="px-6 lg:px-8 py-5 flex flex-col gap-5 max-w-[760px]">
                    {/* What Nexus thinks */}
                    <section aria-label="Nexus summary" className="rounded-xl bg-sunk/70 border border-line p-4">
                        <p className="text-[15px] text-ink leading-relaxed">
                            {summaryText || 'No summary yet. It appears after the next sync processes this email.'}
                        </p>
                        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 mt-3 text-xs text-muted">
                            {actionCopy && <span className={clsx(actionCopy === ACTION_COPY['ACTION REQUIRED'] && 'text-airred font-medium')}>{actionCopy}</span>}
                            <span>Priority {priority} of 100</span>
                            <span className="relative">
                                <button
                                    className="inline-flex items-center gap-1 hover:text-ink underline decoration-dotted underline-offset-4"
                                    onClick={() => setShowReclassify((s) => !s)}
                                    aria-expanded={showReclassify}
                                >
                                    {humanCategory(email.category)} <ChevronDown className="w-3 h-3" />
                                </button>
                            </span>
                        </div>
                        {showReclassify && (
                            <div className="mt-3 pt-3 border-t border-line">
                                <p className="text-xs text-muted mb-2">Wrong category? Move it to:</p>
                                <div className="flex flex-wrap gap-1.5">
                                    {BASE_CATEGORIES.filter((c) => c !== category).map((cat) => (
                                        <button key={cat} className="chip" onClick={() => handleReclassify(cat)}>
                                            {humanCategory(cat)}
                                        </button>
                                    ))}
                                </div>
                            </div>
                        )}
                    </section>

                    {risks.length > 0 && (
                        <section className="rounded-xl border border-airred/40 bg-airred/[0.06] p-4" aria-label="Risk warning">
                            <p className="flex items-center gap-2 text-sm font-semibold text-airred">
                                <ShieldAlert className="w-4 h-4" /> Be careful with this email
                            </p>
                            <ul className="mt-2 space-y-1 text-sm text-ink list-disc pl-5">
                                {risks.map((r, i) => <li key={i}>{r}</li>)}
                            </ul>
                        </section>
                    )}

                    {actions.length > 0 && (
                        <section aria-label="Tasks from this email">
                            <h3 className="text-sm font-semibold text-ink mb-2">Tasks from this email</h3>
                            <ul className="space-y-1.5">
                                {actions.map((action, idx) => {
                                    const text = typeof action === 'string' ? action : action.task || action.action || '';
                                    const due = typeof action === 'object' ? action.due_date || action.deadline : null;
                                    const taskId = `${emailId}_${idx}`;
                                    const done = ['done', 'resolved'].includes(taskStatuses[taskId] || '');
                                    return (
                                        <li key={idx}>
                                            <label className="flex items-start gap-3 cursor-pointer rounded-lg px-3 py-2 hover:bg-sunk">
                                                <input
                                                    type="checkbox"
                                                    className="mt-1 accent-[rgb(var(--air-blue))]"
                                                    checked={done}
                                                    onChange={() => onToggleTask?.(taskId, !done)}
                                                />
                                                <span className={clsx('text-sm', done ? 'line-through text-muted' : 'text-ink')}>
                                                    {text}
                                                    {due && <span className="block text-xs text-muted mt-0.5">Due {due}</span>}
                                                </span>
                                            </label>
                                        </li>
                                    );
                                })}
                            </ul>
                        </section>
                    )}

                    {/* The letter itself: always on paper, whatever the theme */}
                    <section aria-label="Email body">
                        {body && body.blocked > 0 && !showImages && (
                            <button className="mb-2 inline-flex items-center gap-1.5 text-xs text-muted hover:text-ink" onClick={() => setShowImages(true)}>
                                <ImageOff className="w-3.5 h-3.5" /> {body.blocked} remote image{body.blocked === 1 ? '' : 's'} blocked to stop tracking. Show them
                            </button>
                        )}
                        <div className="rounded-xl bg-[#ffffff] dark:bg-[#f4f6fb] text-[#1b2340] border border-line px-5 py-4 text-[15px] leading-relaxed shadow-glass">
                            {body ? (
                                <div className="mail-html !text-[#1b2340]" dangerouslySetInnerHTML={{ __html: body.html }} />
                            ) : (
                                <div className="whitespace-pre-wrap">{email.body_text || email.snippet || 'This email has no text content.'}</div>
                            )}
                        </div>
                    </section>

                    {threadMessages.length > 1 && (
                        <section>
                            <button
                                onClick={() => setShowThread((s) => !s)}
                                aria-expanded={showThread}
                                className="inline-flex items-center gap-2 text-sm text-airblue hover:underline"
                            >
                                <MessageSquare className="w-4 h-4" />
                                {showThread ? 'Hide' : 'Show'} the other {threadMessages.length - 1} message{threadMessages.length > 2 ? 's' : ''} in this conversation
                            </button>
                            {showThread && (
                                <ol className="mt-3 space-y-3 border-l-2 border-line pl-4">
                                    {threadMessages.filter((m) => m.gmail_id !== email.gmail_id).map((msg, idx) => (
                                        <li key={msg._id || idx} className="text-sm">
                                            <p className="text-xs text-muted mb-1">
                                                <span className="text-ink font-medium">{msg.sender_name || msg.sender_email}</span>
                                                {msg.received_at && <> wrote on {new Date(msg.received_at).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}</>}
                                            </p>
                                            <p className="text-ink/85 whitespace-pre-wrap leading-relaxed line-clamp-[12]">{msg.body_text || msg.snippet}</p>
                                        </li>
                                    ))}
                                </ol>
                            )}
                        </section>
                    )}
                </div>
            </div>

            {/* Reply */}
            {!NO_DRAFT_CATEGORIES.has(category) && (
                <footer className="border-t border-line bg-surface px-6 lg:px-8 py-4">
                    {!draft ? (
                        <button onClick={handleGenerateDraft} disabled={generating} className="btn btn-primary">
                            {generating ? <Loader2 className="w-4 h-4 animate-spin" /> : <PenLine className="w-4 h-4" />}
                            {generating ? 'Writing a reply in your voice…' : 'Draft a reply'}
                        </button>
                    ) : (
                        <div className="max-w-[760px]">
                            <label htmlFor="reply-body" className="flex items-center justify-between text-xs text-muted mb-1.5">
                                <span>Reply to {email.sender_name || email.sender_email}. Nothing is sent until you press Send.</span>
                                <span className="tabular-nums">{Math.round((draft.ai_confidence || 0) * 100)}% match to your style</span>
                            </label>
                            <textarea
                                id="reply-body"
                                className="field min-h-[120px] resize-y leading-relaxed"
                                value={draftBody}
                                onChange={(e) => setDraftBody(e.target.value)}
                            />
                            <div className="flex flex-wrap items-center gap-2 mt-2">
                                {REFINE_STYLES.map((s) => (
                                    <button key={s.key} className="chip" disabled={!!refining} onClick={() => handleRefine(s.key)}>
                                        {refining === s.key && <Loader2 className="w-3 h-3 animate-spin" />}
                                        {s.label}
                                    </button>
                                ))}
                                <button className="chip" disabled={generating} onClick={handleGenerateDraft}>
                                    {generating ? <Loader2 className="w-3 h-3 animate-spin" /> : <RefreshCw className="w-3 h-3" />} Start over
                                </button>
                                <span className="flex-1" />
                                <button className="btn btn-ghost" onClick={handleDiscardDraft}>Discard</button>
                                <button className="btn btn-primary" onClick={handleSendDraft} disabled={sending || !draftBody.trim()}>
                                    {sending ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
                                    {sending ? 'Sending…' : 'Send'}
                                </button>
                            </div>
                        </div>
                    )}
                </footer>
            )}
        </article>
    );
}

interface EmailDetailModalProps extends Omit<EmailDetailProps, 'emailId' | 'onClose'> {
    isOpen: boolean;
    onClose: () => void;
    emailId: string;
}

/** Full-screen sheet for small screens; the reading pane replaces it on desktop. */
export function EmailDetailModal({ isOpen, onClose, emailId, ...rest }: EmailDetailModalProps) {
    useKeyboardShortcut({ key: 'Escape' }, () => { if (isOpen) onClose(); });
    // Move focus into the sheet when it opens. Without this, keyboard and
    // screen-reader users stayed on the list behind the modal.
    const panelRef = useRef<HTMLDivElement>(null);
    useEffect(() => { if (isOpen && emailId) panelRef.current?.focus(); }, [isOpen, emailId]);
    return (
        <AnimatePresence>
            {isOpen && emailId && (
                <div className="fixed inset-0 z-[100] flex items-stretch sm:items-center justify-center sm:p-6 bg-ink/40" role="dialog" aria-modal="true">
                    <div className="absolute inset-0" onClick={onClose} />
                    <motion.div
                        ref={panelRef}
                        tabIndex={-1}
                        initial={{ opacity: 0, y: 24 }}
                        animate={{ opacity: 1, y: 0 }}
                        exit={{ opacity: 0, y: 24 }}
                        transition={{ type: 'spring', damping: 30, stiffness: 320 }}
                        className="relative w-full max-w-3xl sm:h-[88vh] bg-paper sm:rounded-2xl overflow-hidden shadow-lift border border-line focus:outline-none"
                    >
                        <EmailDetail emailId={emailId} onClose={onClose} {...rest} />
                    </motion.div>
                </div>
            )}
        </AnimatePresence>
    );
}

