import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, type ComponentType } from 'react';
import { useNavigate } from 'react-router-dom';
import toast from 'react-hot-toast';
import { isAxiosError } from 'axios';
import clsx from 'clsx';
import {
    Sun, Moon, Inbox, Flag, CornerUpLeft, CheckSquare, CalendarDays, BarChart3,
    Settings, LogOut, RefreshCw, Loader2, Menu, X, Home,
} from 'lucide-react';
import api, { syncAndProcess } from '../api';
import ErrorBoundary from '../components/ErrorBoundary';
import { CommandPalette } from '../components/CommandPalette';
import { InboxView } from '../components/inbox/InboxView';
import { TodayView } from '../components/views/TodayView';
import { TasksView, type EmailTask, type TodoItem } from '../components/views/TasksView';
import { MeetingAlerts } from '../components/MeetingAlerts';
import { UpcomingMeetings } from '../components/UpcomingMeetings';
import { AutoReplyLog } from '../components/AutoReplyLog';
import { MailSpecialistTimeline } from '../components/MailSpecialistTimeline';
import type { EmailThread } from '../components/MailThreadCard';
import { isPriority, lanesFor, toThread, type RawEmail } from '../lib/mail';
import { useTheme } from '../lib/theme';
import { useLiveEvents } from '../lib/liveEvents';

// Charts (recharts) are heavy; load them only when Insights is opened
const AnalyticsDashboard = lazy(() => import('../components/AnalyticsDashboard').then((m) => ({ default: m.AnalyticsDashboard })));

type View = 'today' | 'priority' | 'all' | 'replies' | 'tasks' | 'calendar' | 'insights';

interface RawActionItem { id: string; text: string; status: string; source_sender?: string; source_subject?: string; received_at?: string }

const TODO_KEY = 'nexus_todos';
function loadTodos(): TodoItem[] {
    try { return JSON.parse(localStorage.getItem(TODO_KEY) || '[]'); } catch { return []; }
}

function relativeSync(iso: string | null, now: number): string {
    if (!iso) return 'Not synced yet';
    const mins = Math.round((now - new Date(iso).getTime()) / 60000);
    if (mins < 1) return 'Synced just now';
    if (mins < 60) return `Synced ${mins} min ago`;
    const hrs = Math.round(mins / 60);
    if (hrs < 24) return `Synced ${hrs} h ago`;
    return `Synced ${Math.round(hrs / 24)} d ago`;
}

export default function Dashboard() {
    const navigate = useNavigate();
    const { dark, toggle: toggleTheme } = useTheme();
    const searchRef = useRef<HTMLInputElement | null>(null);

    const [loading, setLoading] = useState(true);
    const [loadError, setLoadError] = useState<string | null>(null);
    const [syncing, setSyncing] = useState(false);
    const [syncProgress, setSyncProgress] = useState(0);
    const [lastSync, setLastSync] = useState<string | null>(null);
    const [clock, setClock] = useState(() => Date.now());

    const [view, setView] = useState<View>('today');
    const [navOpen, setNavOpen] = useState(false);
    const [selectedId, setSelectedId] = useState<string | null>(null);

    const [inbox, setInbox] = useState<EmailThread[]>([]);
    const [needsReplyIds, setNeedsReplyIds] = useState<Set<string>>(new Set());
    const [emailTasks, setEmailTasks] = useState<EmailTask[]>([]);
    const [todos, setTodos] = useState<TodoItem[]>(loadTodos);
    const [roleKey, setRoleKey] = useState<string | undefined>();
    const [profile, setProfile] = useState<{ name: string; email: string }>({ name: '', email: '' });
    const [alertsKey, setAlertsKey] = useState(0);

    const lanes = useMemo(() => lanesFor(roleKey), [roleKey]);

    const fetchData = useCallback(async () => {
        if (!localStorage.getItem('nexus_token')) {
            navigate('/');
            return;
        }
        try {
            const [emailsRes, draftsRes, roleRes, timelineRes, repliesRes, statusRes] = await Promise.all([
                api.get('/gmail/emails', { params: { limit: 200 } }),
                api.get('/drafts').catch(() => ({ data: { drafts: [] } })),
                api.get('/tone/role').catch(() => ({ data: {} })),
                api.get('/assistant/timeline').catch(() => ({ data: { action_items: [] } })),
                api.get('/replies/needs-reply').catch(() => ({ data: { emails: [] } })),
                api.get('/gmail/status').catch(() => ({ data: {} })),
            ]);

            const draftMap = new Map<string, { ai_confidence: number }>();
            for (const d of draftsRes.data.drafts || []) draftMap.set(d.email_id, d);
            setInbox((emailsRes.data.emails || []).map((e: RawEmail) => toThread(e, draftMap.get(e._id))));

            setEmailTasks((timelineRes.data.action_items || []).map((a: RawActionItem) => ({
                id: a.id,
                text: a.text,
                status: a.status || 'pending',
                sender: a.source_sender || '',
                subject: a.source_subject || '',
                receivedAt: a.received_at || '',
                emailId: a.id.split('_')[0],
            })));
            setNeedsReplyIds(new Set((repliesRes.data.emails || []).map((e: { id: string }) => e.id)));
            if (roleRes.data?.role_key) setRoleKey(roleRes.data.role_key);
            if (statusRes.data?.last_sync !== undefined) setLastSync(statusRes.data.last_sync);
            setLoadError(null);
        } catch (err) {
            // Auth failures are handled by the api interceptor (refresh, then /login).
            // Anything else is a server/network problem: say so, don't log the user out.
            if (!(isAxiosError(err) && err.response?.status === 401)) {
                setLoadError('Nexus could not reach the server. Your mail is safe; try again in a moment.');
            }
        } finally {
            setLoading(false);
        }
    }, [navigate]);

    useEffect(() => {
        fetchData();
        api.get('/auth/me').then((r) => setProfile({ name: r.data.name || '', email: r.data.email || '' })).catch(() => {});
        const t = setInterval(() => setClock(Date.now()), 60000);
        return () => clearInterval(t);
    }, [fetchData]);

    // Real-time: refresh when the backend finishes processing mail
    const refreshTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
    useLiveEvents((ev) => {
        if (ev.type === 'email_processed' || ev.type === 'new_draft' || ev.type === 'reply_received') {
            if (refreshTimer.current) clearTimeout(refreshTimer.current);
            refreshTimer.current = setTimeout(fetchData, 2500);
        } else if (ev.type === 'meeting_alert') {
            setAlertsKey((k) => k + 1);
            toast(`Meeting request from ${String(ev.data.sender_name || ev.data.sender_email || 'someone')}`);
        }
    }, !loading);

    const handleSync = async () => {
        if (syncing) return;
        try {
            setSyncing(true);
            setSyncProgress(0);
            const res = await syncAndProcess(15, setSyncProgress);
            if (res.rateLimited) toast('Synced. The rest of your mail is processing in the background.');
            else if (res.failed) toast.error("Some emails couldn't be sorted. They'll be retried on the next sync.");
            else toast.success(res.processed ? `Sorted ${res.processed} new email${res.processed === 1 ? '' : 's'}` : 'You are up to date');
            await fetchData();
        } catch (err) {
            const status = isAxiosError(err) ? err.response?.status : undefined;
            toast.error(status === 400
                ? 'Gmail access has expired. Sign in again to reconnect your Google account.'
                : 'Sync failed. Check your connection and try again.');
        } finally {
            setSyncing(false);
        }
    };

    const logout = () => {
        localStorage.removeItem('nexus_token');
        navigate('/');
    };

    // ── Mutations shared by the views ──
    const markRead = useCallback((id: string) => {
        setInbox((prev) => prev.map((e) => (e.id === id && e.isUnread ? { ...e, isUnread: false } : e)));
    }, []);
    const removeEmail = useCallback((id: string) => {
        setInbox((prev) => prev.filter((e) => e.id !== id));
    }, []);
    const markReplied = useCallback((id: string) => {
        setInbox((prev) => prev.map((e) => (e.id === id ? { ...e, replied: true, hasAiDraft: false } : e)));
        setNeedsReplyIds((prev) => { const n = new Set(prev); n.delete(id); return n; });
    }, []);

    const taskStatuses = useMemo(
        () => Object.fromEntries(emailTasks.map((t) => [t.id, t.status])),
        [emailTasks],
    );

    const setTaskStatus = useCallback(async (taskId: string, done: boolean) => {
        const status = done ? 'done' : 'pending';
        setEmailTasks((prev) => {
            if (prev.some((t) => t.id === taskId)) return prev.map((t) => (t.id === taskId ? { ...t, status } : t));
            return prev; // tasks older than the timeline window are tracked server-side only
        });
        try {
            await api.post('/assistant/timeline/resolve', { action_id: taskId, status });
        } catch {
            toast.error("Couldn't save that task. Try again.");
            setEmailTasks((prev) => prev.map((t) => (t.id === taskId ? { ...t, status: done ? 'pending' : 'done' } : t)));
        }
    }, []);

    const updateTodos = (next: TodoItem[]) => {
        setTodos(next);
        try { localStorage.setItem(TODO_KEY, JSON.stringify(next)); } catch { /* storage full or blocked */ }
    };

    const openEmail = (id: string, from: View = 'priority') => {
        setSelectedId(id);
        setView(from);
    };

    // ── Derived lists ──
    const priority = useMemo(() => inbox.filter(isPriority), [inbox]);
    const needsReply = useMemo(() => inbox.filter((e) => needsReplyIds.has(e.id) && !e.replied), [inbox, needsReplyIds]);
    const unread = inbox.filter((e) => e.isUnread).length;
    const openTasks = emailTasks.filter((t) => t.status === 'pending').length + todos.filter((t) => !t.done).length;

    const nav: { id: View; label: string; icon: ComponentType<{ className?: string }>; count?: number }[] = [
        { id: 'today', label: 'Today', icon: Home },
        { id: 'priority', label: 'Priority', icon: Flag, count: priority.filter((e) => e.isUnread).length || undefined },
        { id: 'all', label: 'All mail', icon: Inbox, count: unread || undefined },
        { id: 'replies', label: 'Needs reply', icon: CornerUpLeft, count: needsReply.length || undefined },
        { id: 'tasks', label: 'Tasks', icon: CheckSquare, count: openTasks || undefined },
        { id: 'calendar', label: 'Calendar', icon: CalendarDays },
        { id: 'insights', label: 'Insights', icon: BarChart3 },
    ];

    const handleCommand = (actionId: string) => {
        switch (actionId) {
            case 'sync': handleSync(); break;
            case 'logout': logout(); break;
            case 'search':
                if (!['priority', 'all', 'replies'].includes(view)) setView('all');
                setTimeout(() => searchRef.current?.focus(), 50);
                break;
            case 'settings': navigate('/profile'); break;
            case 'theme': toggleTheme(); break;
            default:
                if (actionId.startsWith('go:')) setView(actionId.slice(3) as View);
        }
    };

    const inboxShared = {
        lanes,
        selectedId,
        onSelect: setSelectedId,
        onRead: markRead,
        onArchived: removeEmail,
        onReplied: markReplied,
        taskStatuses,
        onToggleTask: setTaskStatus,
        searchRef,
    };

    const sidebar = (
        <nav className="flex flex-col h-full" aria-label="Main">
            <div className="px-5 pt-5 pb-4 flex items-center gap-2.5">
                <span className="airmail w-7 h-5 rounded-[3px] ring-1 ring-line" aria-hidden />
                <span className="h-display text-lg font-[800]">Nexus Mail</span>
                <button className="ml-auto md:hidden btn btn-ghost !p-1.5" onClick={() => setNavOpen(false)} aria-label="Close menu">
                    <X className="w-4 h-4" />
                </button>
            </div>
            <div className="px-3">
                <button className="btn btn-primary w-full" onClick={handleSync} disabled={syncing}>
                    {syncing ? <Loader2 className="w-4 h-4 animate-spin" /> : <RefreshCw className="w-4 h-4" />}
                    {syncing ? (syncProgress ? `Sorting… ${syncProgress}` : 'Checking Gmail…') : 'Sync now'}
                </button>
                <p className="text-[11px] text-muted mt-1.5 text-center" aria-live="polite">{relativeSync(lastSync, clock)}</p>
            </div>
            <ul className="mt-4 px-3 space-y-0.5">
                {nav.map((item) => {
                    const Icon = item.icon;
                    const active = view === item.id;
                    return (
                        <li key={item.id}>
                            <button
                                onClick={() => { setView(item.id); setNavOpen(false); }}
                                aria-current={active ? 'page' : undefined}
                                className={clsx(
                                    'w-full flex items-center gap-3 rounded-lg px-3 py-2 text-sm transition-colors',
                                    active ? 'bg-ink text-paper font-medium' : 'text-ink/80 hover:bg-sunk',
                                )}
                            >
                                <Icon className="w-4 h-4 shrink-0" />
                                <span className="flex-1 text-left">{item.label}</span>
                                {item.count !== undefined && (
                                    <span className={clsx('text-xs tabular-nums', active ? 'text-paper/70' : 'text-muted')}>{item.count}</span>
                                )}
                            </button>
                        </li>
                    );
                })}
            </ul>
            <div className="mt-auto px-3 pb-4 space-y-0.5">
                <button className="w-full flex items-center gap-3 rounded-lg px-3 py-2 text-sm text-ink/80 hover:bg-sunk" onClick={toggleTheme}>
                    {dark ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />} {dark ? 'Light theme' : 'Dark theme'}
                </button>
                <button className="w-full flex items-center gap-3 rounded-lg px-3 py-2 text-sm text-ink/80 hover:bg-sunk" onClick={() => navigate('/profile')}>
                    <Settings className="w-4 h-4" /> Settings
                </button>
                <button className="w-full flex items-center gap-3 rounded-lg px-3 py-2 text-sm text-ink/80 hover:bg-sunk" onClick={logout}>
                    <LogOut className="w-4 h-4" /> Sign out
                </button>
                {profile.email && <p className="px-3 pt-2 text-[11px] text-muted truncate" title={profile.email}>{profile.email}</p>}
            </div>
        </nav>
    );

    if (loading) {
        return (
            <div className="min-h-screen flex items-center justify-center gap-2 text-muted" role="status">
                <Loader2 className="w-4 h-4 animate-spin" /> Opening your inbox…
            </div>
        );
    }

    return (
        <div className="h-[100dvh] flex flex-col bg-paper text-ink">
            <CommandPalette onAction={handleCommand} />

            <div className="flex flex-1 min-h-0">
                {/* Sidebar: fixed on desktop, drawer on mobile */}
                <aside className="hidden md:block w-[232px] shrink-0 border-r border-line bg-paper">{sidebar}</aside>
                {navOpen && (
                    <div className="md:hidden fixed inset-0 z-50 flex">
                        <div className="w-[260px] bg-paper border-r border-line shadow-lift">{sidebar}</div>
                        <button className="flex-1 bg-ink/30" aria-label="Close menu" onClick={() => setNavOpen(false)} />
                    </div>
                )}

                <main className="flex-1 min-w-0 flex flex-col min-h-0">
                    {/* Mobile top bar */}
                    <div className="md:hidden flex items-center gap-2 px-3 py-2 border-b border-line bg-surface">
                        <button className="btn btn-ghost !p-2" onClick={() => setNavOpen(true)} aria-label="Open menu">
                            <Menu className="w-5 h-5" />
                        </button>
                        <span className="font-medium">{nav.find((n) => n.id === view)?.label}</span>
                        <button className="ml-auto btn !py-1.5" onClick={handleSync} disabled={syncing}>
                            {syncing ? <Loader2 className="w-4 h-4 animate-spin" /> : <RefreshCw className="w-4 h-4" />} Sync
                        </button>
                    </div>

                    {loadError && (
                        <div className="flex items-center gap-3 px-5 py-2.5 bg-airred/[0.07] border-b border-airred/30 text-sm" role="alert">
                            <span className="flex-1">{loadError}</span>
                            <button className="btn !py-1" onClick={() => { setLoading(true); fetchData(); }}>Try again</button>
                        </div>
                    )}

                    <div className="flex-1 min-h-0">
                        <ErrorBoundary name="this view">
                            {view === 'today' && (
                                <TodayView
                                    name={profile.name}
                                    priority={priority}
                                    needsReply={needsReply}
                                    lanes={lanes}
                                    emailTasks={emailTasks}
                                    todos={todos}
                                    onTodosChange={updateTodos}
                                    onToggleTask={setTaskStatus}
                                    onOpenEmail={(id) => openEmail(id, 'priority')}
                                    onOpenReply={(id) => openEmail(id, 'replies')}
                                    onGo={(v) => setView(v as View)}
                                    alertsKey={alertsKey}
                                    hasMail={inbox.length > 0}
                                    onSync={handleSync}
                                    syncing={syncing}
                                />
                            )}
                            {view === 'priority' && (
                                <InboxView
                                    {...inboxShared}
                                    title="Priority"
                                    description="Mail from people and services that matter to you, newest first."
                                    threads={priority}
                                    emptyState={<p className="text-sm text-muted">Nothing needs you right now. New priority mail will show up here after a sync.</p>}
                                />
                            )}
                            {view === 'all' && (
                                <InboxView
                                    {...inboxShared}
                                    title="All mail"
                                    description="Everything Nexus has sorted from the last 30 days."
                                    threads={inbox}
                                    showLaneFilter
                                    emptyState={
                                        <div>
                                            <p className="text-ink font-medium">No mail yet.</p>
                                            <p className="text-sm text-muted mt-1">Sync to pull in the last 30 days from Gmail.</p>
                                            <button className="btn btn-primary mt-3" onClick={handleSync} disabled={syncing}>Sync now</button>
                                        </div>
                                    }
                                />
                            )}
                            {view === 'replies' && (
                                <InboxView
                                    {...inboxShared}
                                    title="Needs reply"
                                    description="People waiting on an answer from you. Sending a reply from Nexus clears it from this list."
                                    threads={needsReply}
                                    emptyState={<p className="text-sm text-muted">You're not keeping anyone waiting.</p>}
                                />
                            )}
                            {view === 'tasks' && (
                                <TasksView
                                    emailTasks={emailTasks}
                                    todos={todos}
                                    onTodosChange={updateTodos}
                                    onToggleTask={setTaskStatus}
                                    onOpenEmail={(id) => openEmail(id, 'all')}
                                />
                            )}
                            {view === 'calendar' && (
                                <div className="h-full overflow-y-auto">
                                    <div className="max-w-5xl mx-auto px-5 lg:px-10 py-8 space-y-6">
                                        <header>
                                            <h1 className="h-display text-[28px] font-[650] leading-none">Calendar</h1>
                                            <p className="text-sm text-muted mt-2">Meeting requests found in your mail, and what is coming up on Google Calendar.</p>
                                        </header>
                                        <MeetingAlerts key={`cal-${alertsKey}`} />
                                        <UpcomingMeetings />
                                        <section className="panel p-5"><AutoReplyLog /></section>
                                    </div>
                                </div>
                            )}
                            {view === 'insights' && (
                                <div className="h-full overflow-y-auto">
                                    <div className="max-w-6xl mx-auto px-5 lg:px-10 py-8 space-y-6">
                                        <header>
                                            <h1 className="h-display text-[28px] font-[650] leading-none">Insights</h1>
                                            <p className="text-sm text-muted mt-2">What lands in your inbox, who writes most, and how quickly you reply.</p>
                                        </header>
                                        <Suspense fallback={<p className="text-sm text-muted">Loading charts…</p>}><AnalyticsDashboard roleKey={roleKey} /></Suspense>
                                        <div className="h-[640px]"><MailSpecialistTimeline fullWidth /></div>
                                    </div>
                                </div>
                            )}
                        </ErrorBoundary>
                    </div>
                </main>
            </div>
        </div>
    );
}
