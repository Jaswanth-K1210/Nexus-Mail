// Shared mail types and helpers for the inbox, Today and Tasks views.
import type { EmailThread } from '../components/MailThreadCard';
import { getRoleLanes, ROLE_CONFIGS } from '../config/roleCategories';

export interface RawEmail {
    _id: string;
    sender_name?: string;
    sender_email?: string;
    subject?: string;
    snippet?: string;
    is_read?: boolean;
    priority_score?: number;
    category?: string;
    suggested_action?: string;
    risk_flags?: unknown[];
    replied?: boolean;
    received_at?: string;
    created_at?: string;
    ai_summary?: string;
    action_items?: unknown[];
}

export interface Lane {
    key: string;
    label: string;
    dot: string;
    categories: string[];
}

/** Categories that never count as "needs you". */
export const LOW_VALUE = new Set([
    'promotional', 'newsletter', 'marketing', 'social', 'transactional',
    'spam', 'noreply', 'no-reply', 'automated',
]);

const DEFAULT_LANES: Lane[] = [
    { key: 'work', label: 'Work', dot: 'bg-blue-500', categories: ['work', 'business', 'professional', 'important', 'requires_response', 'meeting_invitation'] },
    { key: 'bank', label: 'Money', dot: 'bg-emerald-500', categories: ['bank', 'finance', 'financial', 'banking', 'payment', 'bill', 'invoice', 'receipt', 'subscription', 'billing'] },
    { key: 'otps', label: 'Codes & alerts', dot: 'bg-amber-500', categories: ['otp', 'alert', 'notification', 'security', 'verification'] },
    { key: 'personal', label: 'Personal', dot: 'bg-cyan-500', categories: ['personal', 'family', 'friends'] },
    { key: 'promotions', label: 'Promotions', dot: 'bg-purple-500', categories: ['promotional', 'newsletter', 'marketing', 'promotions'] },
    { key: 'donotreply', label: 'Automated', dot: 'bg-slate-400', categories: ['transactional', 'noreply', 'no-reply', 'automated', 'social', 'spam'] },
];

/** Inbox lanes for the user's role (falls back to the generic set). */
export function lanesFor(roleKey?: string): Lane[] {
    if (roleKey && ROLE_CONFIGS[roleKey]) {
        return getRoleLanes(roleKey).map((l) => ({
            key: l.key,
            label: l.label,
            dot: l.dot,
            categories: l.categories,
        }));
    }
    return DEFAULT_LANES;
}

export function laneOf(thread: EmailThread, lanes: Lane[]): Lane | undefined {
    const cat = (thread.category || '').toLowerCase().trim();
    return lanes.find((l) => l.categories.includes(cat));
}

export function isPriority(t: EmailThread): boolean {
    const cat = (t.category || '').toLowerCase().trim();
    return !!cat && !LOW_VALUE.has(cat) && t.priorityScore >= 55;
}

/** Airmail edge: the email asks something of the user. Used sparingly on purpose. */
export function needsAction(t: EmailThread): boolean {
    return (t.suggestedAction || '').toUpperCase() === 'ACTION REQUIRED' && !t.replied;
}

export function riskText(flag: unknown): string {
    if (typeof flag === 'string') return flag;
    if (flag && typeof flag === 'object') {
        const f = flag as Record<string, unknown>;
        return String(f.description || f.type || Object.values(f)[0] || 'Risk detected');
    }
    return 'Risk detected';
}

export function toThread(e: RawEmail, draft?: { ai_confidence: number }): EmailThread {
    return {
        id: e._id,
        sender: e.sender_name || e.sender_email || 'Unknown sender',
        senderEmail: e.sender_email || '',
        subject: e.subject || '(no subject)',
        snippet: e.snippet || '',
        summary: e.ai_summary || '',
        isUnread: e.is_read === false,
        priorityScore: e.priority_score ?? 50,
        category: e.category || '',
        suggestedAction: e.suggested_action || 'REVIEW ONLY',
        hasAiDraft: !!draft,
        aiConfidence: draft ? Math.round(draft.ai_confidence * 100) : undefined,
        riskFlags: (e.risk_flags || []).map(riskText),
        replied: e.replied === true,
        receivedAt: e.received_at || e.created_at || '',
    };
}

export function byNewest(a: EmailThread, b: EmailThread) {
    const tA = a.receivedAt ? new Date(a.receivedAt).getTime() : 0;
    const tB = b.receivedAt ? new Date(b.receivedAt).getTime() : 0;
    return tB - tA || b.priorityScore - a.priorityScore;
}

/** "9:41", "Tue", "12 Nov" — compact, like a mail client. */
export function shortDate(iso?: string, now = new Date()): string {
    if (!iso) return '';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '';
    const sameDay = d.toDateString() === now.toDateString();
    if (sameDay) return d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
    const days = (now.getTime() - d.getTime()) / 86400000;
    if (days < 6) return d.toLocaleDateString([], { weekday: 'short' });
    return d.toLocaleDateString([], { day: 'numeric', month: 'short' });
}

export function humanCategory(cat?: string): string {
    if (!cat) return 'Uncategorised';
    const s = cat.replace(/[_-]+/g, ' ').trim();
    return s.charAt(0).toUpperCase() + s.slice(1);
}

export function initials(name: string): string {
    const parts = name.replace(/[<>"]/g, '').trim().split(/\s+/).filter(Boolean);
    if (!parts.length) return '?';
    return ((parts[0][0] || '') + (parts.length > 1 ? parts[parts.length - 1][0] : '')).toUpperCase();
}
