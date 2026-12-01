import { forwardRef } from 'react';
import { PenLine, ShieldAlert, CornerUpLeft } from 'lucide-react';
import clsx from 'clsx';
import { shortDate } from '../lib/mail';

export type EmailThread = {
    id: string;
    sender: string;
    senderEmail?: string;
    subject: string;
    snippet: string;
    summary?: string;
    isUnread: boolean;
    priorityScore: number;
    category: string;
    hasAiDraft: boolean;
    aiConfidence?: number;
    suggestedAction?: string;
    riskFlags?: string[];
    replied?: boolean;
    receivedAt?: string;
};

interface MailThreadCardProps {
    thread: EmailThread;
    onClick: () => void;
    isSelected?: boolean;
    /** Lane label + dot colour shown under the preview */
    lane?: { label: string; dot: string };
    /** Marks mail that needs the user with the airmail edge */
    priority?: boolean;
}

/** One message in the inbox list. Rendered as a button so it is keyboard reachable. */
export const MailThreadCard = forwardRef<HTMLButtonElement, MailThreadCardProps>(function MailThreadCard(
    { thread, onClick, isSelected = false, lane, priority = false },
    ref,
) {
    const preview = thread.summary || thread.snippet;
    return (
        <button
            ref={ref}
            type="button"
            onClick={onClick}
            aria-current={isSelected ? 'true' : undefined}
            className={clsx(
                'group relative w-full text-left pl-5 pr-4 py-3 border-b border-line transition-colors',
                isSelected ? 'bg-airblue/[0.08]' : 'hover:bg-sunk/70',
            )}
        >
            {priority && <span aria-hidden className="airmail absolute left-0 top-0 bottom-0 w-[4px]" />}
            {isSelected && !priority && <span aria-hidden className="absolute left-0 top-0 bottom-0 w-[3px] bg-airblue" />}

            <div className="flex items-baseline gap-2">
                {thread.isUnread && <span className="w-2 h-2 rounded-full bg-airblue shrink-0 -ml-3 translate-y-[-1px]" aria-label="Unread" />}
                <span className={clsx('truncate text-sm', thread.isUnread ? 'font-semibold text-ink' : 'text-ink/80')}>
                    {thread.sender}
                </span>
                <span className="ml-auto shrink-0 text-xs text-muted tabular-nums">{shortDate(thread.receivedAt)}</span>
            </div>

            <p className={clsx('truncate text-sm mt-0.5', thread.isUnread ? 'font-medium text-ink' : 'text-ink/80')}>
                {thread.subject}
            </p>
            {preview && <p className="text-[13px] text-muted line-clamp-2 mt-0.5 leading-snug">{preview}</p>}

            {(lane || thread.hasAiDraft || thread.replied || (thread.riskFlags && thread.riskFlags.length > 0)) && (
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 mt-1.5 text-xs text-muted">
                    {lane && (
                        <span className="inline-flex items-center gap-1.5">
                            <span className={clsx('w-1.5 h-1.5 rounded-full', lane.dot)} />
                            {lane.label}
                        </span>
                    )}
                    {thread.riskFlags && thread.riskFlags.length > 0 && (
                        <span className="inline-flex items-center gap-1 text-airred font-medium" title={thread.riskFlags.join('\n')}>
                            <ShieldAlert className="w-3.5 h-3.5" /> Looks risky
                        </span>
                    )}
                    {thread.hasAiDraft && (
                        <span className="inline-flex items-center gap-1 text-airblue">
                            <PenLine className="w-3.5 h-3.5" /> Draft ready
                        </span>
                    )}
                    {thread.replied && (
                        <span className="inline-flex items-center gap-1">
                            <CornerUpLeft className="w-3.5 h-3.5" /> Replied
                        </span>
                    )}
                </div>
            )}
        </button>
    );
});
