import { useState } from 'react';
import { Plus, Trash2, Mail } from 'lucide-react';
import clsx from 'clsx';
import { shortDate } from '../../lib/mail';

export interface EmailTask {
    id: string;
    text: string;
    status: string;
    sender: string;
    subject: string;
    receivedAt: string;
    emailId: string;
}

export interface TodoItem {
    id: string;
    text: string;
    done: boolean;
    createdAt: string;
}

const isDone = (s: string) => s === 'done' || s === 'resolved' || s === 'cancelled';

export function AddTodo({ todos, onTodosChange, compact = false }: { todos: TodoItem[]; onTodosChange: (t: TodoItem[]) => void; compact?: boolean }) {
    const [text, setText] = useState('');
    const add = () => {
        const t = text.trim();
        if (!t) return;
        onTodosChange([...todos, { id: Date.now().toString(), text: t, done: false, createdAt: new Date().toISOString() }]);
        setText('');
    };
    return (
        <form onSubmit={(e) => { e.preventDefault(); add(); }} className="flex gap-2">
            <label className="sr-only" htmlFor={compact ? 'todo-quick' : 'todo-main'}>Add a task</label>
            <input
                id={compact ? 'todo-quick' : 'todo-main'}
                className="field"
                placeholder="Add your own task"
                value={text}
                onChange={(e) => setText(e.target.value)}
            />
            <button type="submit" className="btn" disabled={!text.trim()} aria-label="Add task">
                <Plus className="w-4 h-4" />{!compact && 'Add'}
            </button>
        </form>
    );
}

export function TaskRow({
    text, meta, done, onToggle, onOpen, onDelete,
}: { text: string; meta?: string; done: boolean; onToggle: () => void; onOpen?: () => void; onDelete?: () => void }) {
    return (
        <li className="group flex items-start gap-3 py-2.5 border-b border-line last:border-b-0">
            <input
                type="checkbox"
                checked={done}
                onChange={onToggle}
                className="mt-1 w-4 h-4 accent-[rgb(var(--air-blue))] cursor-pointer shrink-0"
                aria-label={done ? `Mark "${text}" as not done` : `Mark "${text}" as done`}
            />
            <div className="flex-1 min-w-0">
                <p className={clsx('text-sm', done ? 'line-through text-muted' : 'text-ink')}>{text}</p>
                {meta && (
                    onOpen ? (
                        <button onClick={onOpen} className="text-xs text-muted hover:text-airblue inline-flex items-center gap-1 mt-0.5 max-w-full">
                            <Mail className="w-3 h-3 shrink-0" /> <span className="truncate">{meta}</span>
                        </button>
                    ) : <p className="text-xs text-muted mt-0.5 truncate">{meta}</p>
                )}
            </div>
            {onDelete && (
                <button onClick={onDelete} className="opacity-0 group-hover:opacity-100 focus:opacity-100 text-muted hover:text-airred p-1" aria-label={`Delete "${text}"`}>
                    <Trash2 className="w-3.5 h-3.5" />
                </button>
            )}
        </li>
    );
}

export function TasksView({
    emailTasks, todos, onTodosChange, onToggleTask, onOpenEmail,
}: {
    emailTasks: EmailTask[];
    todos: TodoItem[];
    onTodosChange: (t: TodoItem[]) => void;
    onToggleTask: (id: string, done: boolean) => void;
    onOpenEmail: (emailId: string) => void;
}) {
    const [showDone, setShowDone] = useState(false);
    const openEmailTasks = emailTasks.filter((t) => !isDone(t.status));
    const doneEmailTasks = emailTasks.filter((t) => isDone(t.status));
    const openTodos = todos.filter((t) => !t.done);
    const doneTodos = todos.filter((t) => t.done);
    const doneCount = doneEmailTasks.length + doneTodos.length;

    const toggleTodo = (id: string) => onTodosChange(todos.map((t) => (t.id === id ? { ...t, done: !t.done } : t)));
    const deleteTodo = (id: string) => onTodosChange(todos.filter((t) => t.id !== id));

    return (
        <div className="h-full overflow-y-auto">
            <div className="max-w-3xl mx-auto px-5 lg:px-10 py-8">
                <h1 className="h-display text-[28px] font-[650] leading-none">Tasks</h1>
                <p className="text-sm text-muted mt-2">
                    Things your email asked you to do in the last two weeks, plus anything you add yourself.
                </p>

                <section className="mt-8">
                    <h2 className="text-sm font-semibold text-ink">From your email <span className="text-muted font-normal">{openEmailTasks.length}</span></h2>
                    {openEmailTasks.length === 0 ? (
                        <p className="text-sm text-muted mt-2">No open tasks from email. When a message asks you to do something, it lands here.</p>
                    ) : (
                        <ul className="mt-2">
                            {openEmailTasks.map((t) => (
                                <TaskRow
                                    key={t.id}
                                    text={t.text}
                                    meta={[t.sender, t.subject].filter(Boolean).join(': ') + (t.receivedAt ? `, ${shortDate(t.receivedAt)}` : '')}
                                    done={false}
                                    onToggle={() => onToggleTask(t.id, true)}
                                    onOpen={() => onOpenEmail(t.emailId)}
                                />
                            ))}
                        </ul>
                    )}
                </section>

                <section className="mt-10">
                    <h2 className="text-sm font-semibold text-ink mb-3">Your own <span className="text-muted font-normal">{openTodos.length}</span></h2>
                    <AddTodo todos={todos} onTodosChange={onTodosChange} />
                    {openTodos.length > 0 && (
                        <ul className="mt-2">
                            {openTodos.map((t) => (
                                <TaskRow key={t.id} text={t.text} done={false} onToggle={() => toggleTodo(t.id)} onDelete={() => deleteTodo(t.id)} />
                            ))}
                        </ul>
                    )}
                </section>

                {doneCount > 0 && (
                    <section className="mt-10">
                        <button className="text-sm text-muted hover:text-ink" onClick={() => setShowDone((s) => !s)} aria-expanded={showDone}>
                            {showDone ? 'Hide' : 'Show'} {doneCount} completed
                        </button>
                        {showDone && (
                            <ul className="mt-2">
                                {doneEmailTasks.map((t) => (
                                    <TaskRow key={t.id} text={t.text} meta={t.sender} done onToggle={() => onToggleTask(t.id, false)} />
                                ))}
                                {doneTodos.map((t) => (
                                    <TaskRow key={t.id} text={t.text} done onToggle={() => toggleTodo(t.id)} onDelete={() => deleteTodo(t.id)} />
                                ))}
                            </ul>
                        )}
                    </section>
                )}
            </div>
        </div>
    );
}
