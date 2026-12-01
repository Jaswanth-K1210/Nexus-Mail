import { useMemo, useState } from 'react';
import { Loader2, RefreshCw } from 'lucide-react';
import { MailThreadCard, type EmailThread } from '../MailThreadCard';
import { MeetingAlerts } from '../MeetingAlerts';
import { UpcomingMeetings } from '../UpcomingMeetings';
import { AddTodo, TaskRow, type EmailTask, type TodoItem } from './TasksView';
import { byNewest, laneOf, needsAction, type Lane } from '../../lib/mail';

function greeting(hour: number) {
    if (hour < 5) return 'Working late';
    if (hour < 12) return 'Good morning';
    if (hour < 17) return 'Good afternoon';
    return 'Good evening';
}

function plural(n: number, one: string, many: string) {
    return `${n} ${n === 1 ? one : many}`;
}

/** One plain sentence that says what the day looks like. */
function briefing(needYou: number, waiting: number, tasks: number): string {
    const parts: string[] = [];
    if (needYou) parts.push(`${plural(needYou, 'email needs', 'emails need')} you`);
    if (waiting) parts.push(`${plural(waiting, 'person is', 'people are')} waiting on a reply`);
    if (tasks) parts.push(`you have ${plural(tasks, 'open task', 'open tasks')}`);
    if (!parts.length) return 'Nothing is waiting on you. Enjoy the quiet.';
    const sentence = parts.length === 1 ? parts[0] : `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`;
    return sentence.charAt(0).toUpperCase() + sentence.slice(1) + '.';
}

export interface TodayViewProps {
    name: string;
    priority: EmailThread[];
    needsReply: EmailThread[];
    lanes: Lane[];
    emailTasks: EmailTask[];
    todos: TodoItem[];
    onTodosChange: (t: TodoItem[]) => void;
    onToggleTask: (id: string, done: boolean) => void;
    onOpenEmail: (id: string) => void;
    onOpenReply: (id: string) => void;
    onGo: (view: string) => void;
    alertsKey: number;
    hasMail: boolean;
    onSync: () => void;
    syncing: boolean;
}

export function TodayView({
    name, priority, needsReply, lanes, emailTasks, todos, onTodosChange, onToggleTask,
    onOpenEmail, onOpenReply, onGo, alertsKey, hasMail, onSync, syncing,
}: TodayViewProps) {
    const [now] = useState(() => new Date());
    const firstName = name.split(' ')[0];

    const needYou = useMemo(() => priority.filter((e) => !e.replied).sort(byNewest), [priority]);
    const openEmailTasks = emailTasks.filter((t) => t.status === 'pending');
    const openTodos = todos.filter((t) => !t.done);
    const taskTotal = openEmailTasks.length + openTodos.length;

    return (
        <div className="h-full overflow-y-auto">
            <div className="max-w-6xl mx-auto px-5 lg:px-10 py-8 lg:py-10">
                <header className="max-w-3xl">
                    <p className="text-sm text-muted">
                        {now.toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long' })}
                    </p>
                    <h1 className="h-display text-[40px] sm:text-[48px] font-[800] leading-[1.02] mt-1">
                        {greeting(now.getHours())}{firstName ? `, ${firstName}` : ''}.
                    </h1>
                    <p className="text-lg text-ink/80 mt-3 leading-snug">
                        {hasMail ? briefing(needYou.filter((e) => e.isUnread).length || needYou.length, needsReply.length, taskTotal) : 'Your inbox has not been synced yet.'}
                    </p>
                </header>

                {!hasMail && (
                    <section className="panel mt-8 p-6 max-w-xl">
                        <h2 className="font-semibold text-ink">Bring in your mail</h2>
                        <p className="text-sm text-muted mt-1">
                            Nexus reads the last 30 days of your Gmail, sorts it, and pulls out tasks and meeting requests.
                            The first sync takes a minute or two.
                        </p>
                        <button className="btn btn-primary mt-4" onClick={onSync} disabled={syncing}>
                            {syncing ? <Loader2 className="w-4 h-4 animate-spin" /> : <RefreshCw className="w-4 h-4" />}
                            {syncing ? 'Syncing…' : 'Sync my Gmail'}
                        </button>
                    </section>
                )}

                <div className="mt-8"><MeetingAlerts key={`today-${alertsKey}`} /></div>

                <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)] gap-8 mt-2">
                    <div className="space-y-8 min-w-0">
                        <section aria-labelledby="needs-you">
                            <div className="flex items-baseline justify-between mb-2">
                                <h2 id="needs-you" className="text-sm font-semibold text-ink">Needs you</h2>
                                {needYou.length > 6 && (
                                    <button className="text-sm text-airblue hover:underline" onClick={() => onGo('priority')}>
                                        See all {needYou.length}
                                    </button>
                                )}
                            </div>
                            <div className="panel overflow-hidden">
                                {needYou.length === 0 ? (
                                    <p className="p-5 text-sm text-muted">Nothing important is waiting. New priority mail shows up here.</p>
                                ) : (
                                    needYou.slice(0, 6).map((t) => {
                                        const lane = laneOf(t, lanes);
                                        return (
                                            <MailThreadCard
                                                key={t.id}
                                                thread={t}
                                                priority={needsAction(t)}
                                                lane={lane ? { label: lane.label, dot: lane.dot } : undefined}
                                                onClick={() => onOpenEmail(t.id)}
                                            />
                                        );
                                    })
                                )}
                            </div>
                        </section>

                        {needsReply.length > 0 && (
                            <section aria-labelledby="waiting">
                                <div className="flex items-baseline justify-between mb-2">
                                    <h2 id="waiting" className="text-sm font-semibold text-ink">Waiting on your reply</h2>
                                    <button className="text-sm text-airblue hover:underline" onClick={() => onGo('replies')}>Open list</button>
                                </div>
                                <div className="panel overflow-hidden">
                                    {[...needsReply].sort(byNewest).slice(0, 4).map((t) => (
                                        <MailThreadCard key={t.id} thread={t} onClick={() => onOpenReply(t.id)} />
                                    ))}
                                </div>
                            </section>
                        )}
                    </div>

                    <div className="space-y-8 min-w-0">
                        <section aria-labelledby="coming-up">
                            <h2 id="coming-up" className="text-sm font-semibold text-ink mb-2">Coming up</h2>
                            <UpcomingMeetings embedded />
                        </section>

                        <section aria-labelledby="today-tasks">
                            <div className="flex items-baseline justify-between mb-2">
                                <h2 id="today-tasks" className="text-sm font-semibold text-ink">Tasks</h2>
                                <button className="text-sm text-airblue hover:underline" onClick={() => onGo('tasks')}>All tasks</button>
                            </div>
                            <div className="panel px-4 py-2">
                                {taskTotal === 0 ? (
                                    <p className="py-3 text-sm text-muted">No open tasks.</p>
                                ) : (
                                    <ul>
                                        {openEmailTasks.slice(0, 5).map((t) => (
                                            <TaskRow
                                                key={t.id}
                                                text={t.text}
                                                meta={t.sender || t.subject}
                                                done={false}
                                                onToggle={() => onToggleTask(t.id, true)}
                                                onOpen={() => onOpenEmail(t.emailId)}
                                            />
                                        ))}
                                        {openTodos.slice(0, Math.max(0, 6 - Math.min(5, openEmailTasks.length))).map((t) => (
                                            <TaskRow
                                                key={t.id}
                                                text={t.text}
                                                done={false}
                                                onToggle={() => onTodosChange(todos.map((x) => (x.id === t.id ? { ...x, done: true } : x)))}
                                            />
                                        ))}
                                    </ul>
                                )}
                                <div className="py-3 border-t border-line mt-1"><AddTodo todos={todos} onTodosChange={onTodosChange} compact /></div>
                            </div>
                        </section>
                    </div>
                </div>
            </div>
        </div>
    );
}
