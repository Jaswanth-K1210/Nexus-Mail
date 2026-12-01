import { useNavigate, Link } from 'react-router-dom';
import { GhostCursor } from '../components/GhostCursor';
import { Github, CalendarDays, CheckSquare, PenLine } from 'lucide-react';

const REPO = 'https://github.com/Jaswanth-K1210/Nexus-Mail';

/** A still of the real Today screen, so visitors see the product rather than a slogan. */
function InboxPreview() {
    const rows = [
        { from: 'Placement Cell', subject: 'Interview slot confirmed for Thursday', note: 'Bring two printed copies of your resume. Reporting time 9:30.', priority: false, time: '9:12' },
        { from: 'Prof. Raghavan', subject: 'Minor project review moved', note: 'Review is now on Monday at 11:00 in Lab 4. Reply to confirm your team can attend.', priority: true, time: '8:47' },
        { from: 'HDFC Bank', subject: 'Credit card statement for November', note: 'Total due ₹4,280 by 18 Dec.', priority: false, time: 'Sun' },
    ];
    return (
        // .landing-preview pins the light app palette so the card looks like the real Today screen.
        <div className="landing-preview relative">
            {/* envelope edge */}
            <div className="airmail absolute -inset-3 rounded-[22px]" aria-hidden />
            <div className="relative rounded-2xl bg-surface border border-line shadow-lift overflow-hidden text-left">
                <div className="px-5 pt-5 pb-4 border-b border-line">
                    <p className="text-xs text-muted">Monday, 30 November</p>
                    <p className="font-display text-2xl font-[800] tracking-[-0.02em] mt-0.5">Good morning, Aditi.</p>
                    <p className="text-sm text-ink/80 mt-1">2 emails need you, 1 person is waiting on a reply and you have 3 open tasks.</p>
                </div>
                {rows.map((r) => (
                    <div key={r.subject} className="relative pl-5 pr-4 py-3 border-b border-line">
                        {r.priority && <span className="airmail absolute left-0 inset-y-0 w-[4px]" aria-hidden />}
                        <div className="flex items-baseline gap-2">
                            <span className="text-sm font-semibold truncate">{r.from}</span>
                            <span className="ml-auto text-xs text-muted tabular-nums">{r.time}</span>
                        </div>
                        <p className="text-sm font-medium truncate">{r.subject}</p>
                        <p className="text-[13px] text-muted truncate">{r.note}</p>
                    </div>
                ))}
                <div className="grid grid-cols-2 text-xs">
                    <div className="px-5 py-3 border-r border-line">
                        <p className="text-muted">Coming up</p>
                        <p className="font-medium mt-0.5">Project review, Mon 11:00</p>
                    </div>
                    <div className="px-5 py-3">
                        <p className="text-muted">Task from email</p>
                        <p className="font-medium mt-0.5">Print two copies of resume</p>
                    </div>
                </div>
            </div>
        </div>
    );
}

const FEATURES = [
    { icon: CheckSquare, title: 'Tasks come out of your mail', text: 'Deadlines, forms to fill and things people asked you to do land in one list you can tick off.' },
    { icon: CalendarDays, title: 'Meeting requests checked against your calendar', text: 'Nexus spots invitations, tells you if you are free, and adds the ones you accept.' },
    { icon: PenLine, title: 'Replies that sound like you', text: 'It learns your tone from mail you have sent. You review every draft and press Send yourself.' },
];

export default function Landing() {
    const navigate = useNavigate();

    return (
        <div className="relative min-h-screen flex flex-col bg-nexus-bg text-white overflow-x-hidden selection:bg-nexus-primary selection:text-black">
            {/* Ghost Cursor running in the background; decorative, so hidden from screen readers */}
            <div aria-hidden>
            <GhostCursor
                color="#B19EEF"
                brightness={1.2}
                edgeIntensity={0}
                trailLength={20}
                inertia={0.4}
                grainIntensity={0.05}
                bloomStrength={0.5}
                bloomRadius={0.7}
                bloomThreshold={0}
                fadeDelayMs={200}
                fadeDurationMs={1000}
            />
            </div>

            {/* Background decoration: Glows */}
            <div className="fixed inset-0 z-0 bg-[radial-gradient(circle_at_top_right,_var(--tw-gradient-stops))] from-[rgba(177,158,239,0.1)] via-transparent to-transparent opacity-80 pointer-events-none" />
            <div className="fixed inset-0 z-0 bg-[radial-gradient(circle_at_bottom_left,_var(--tw-gradient-stops))] from-[rgba(130,110,234,0.05)] via-transparent to-transparent opacity-60 pointer-events-none" />

            <nav className="relative z-20 w-full py-4">
                <div className="max-w-6xl mx-auto px-5 sm:px-8 flex items-center justify-between">
                    <span className="inline-flex items-center gap-2.5">
                        <span className="airmail w-7 h-5 rounded-[3px] ring-1 ring-white/20" aria-hidden />
                        <span className="font-display text-lg font-[800] tracking-[-0.02em]">Nexus Mail</span>
                    </span>
                    <div className="flex items-center gap-3">
                        <a href={REPO} target="_blank" rel="noreferrer" className="hidden sm:inline-flex items-center gap-2 text-sm font-medium text-white/70 hover:text-white transition-colors px-3 py-2">
                            <Github className="w-4 h-4" /> Source code
                        </a>
                        <button onClick={() => navigate('/login')} className="glass-button text-sm !py-2 !px-5">
                            Sign in
                        </button>
                    </div>
                </div>
            </nav>

            <main className="relative z-10 flex-1">
                <section className="max-w-6xl mx-auto px-5 sm:px-8 pt-10 lg:pt-20 pb-16 grid grid-cols-[minmax(0,1fr)] lg:grid-cols-[minmax(0,1.05fr)_minmax(0,1fr)] gap-14 lg:gap-16 items-center">
                    <div>
                        <h1 className="font-display text-[44px] sm:text-[64px] font-[800] leading-[0.98] tracking-[-0.02em]">
                            Your Gmail, sorted before you open it.
                        </h1>
                        <p className="text-lg text-white/75 mt-6 max-w-[34ch] leading-relaxed">
                            Nexus reads your inbox, tells you what needs you today, pulls out tasks and meetings,
                            and drafts replies in your own voice. Nothing is sent until you say so.
                        </p>
                        <div className="flex flex-col sm:flex-row gap-3 mt-8">
                            <button onClick={() => navigate('/login')} className="glass-button glass-button-primary !px-6 !py-3 text-[15px]">
                                Sign in with Google
                            </button>
                            <a href={REPO} target="_blank" rel="noreferrer" className="glass-button !px-6 !py-3 text-[15px]">
                                <Github className="w-4 h-4" /> Run it yourself
                            </a>
                        </div>
                        <p className="text-sm text-white/60 mt-5 max-w-[46ch]">
                            Free and open source under MIT. Bring your own AI key. Stored mail is deleted after 30 days.
                        </p>
                    </div>
                    <div className="px-3 lg:px-0"><InboxPreview /></div>
                </section>

                <section className="border-t border-white/10 bg-black/20">
                    <div className="max-w-6xl mx-auto px-5 sm:px-8 py-14 grid sm:grid-cols-3 gap-10">
                        {FEATURES.map(({ icon: Icon, title, text }) => (
                            <div key={title}>
                                <Icon className="w-5 h-5 text-nexus-primary" aria-hidden />
                                <h2 className="font-semibold mt-3">{title}</h2>
                                <p className="text-sm text-white/60 mt-1.5">{text}</p>
                            </div>
                        ))}
                    </div>
                </section>
            </main>

            <footer className="relative z-10 w-full border-t border-white/10 bg-black/40">
                <div className="max-w-6xl mx-auto px-5 sm:px-8 py-6 flex flex-col sm:flex-row gap-3 justify-between text-sm text-white/60">
                    <p>Nexus Mail, open source under the MIT License.</p>
                    <div className="flex gap-5">
                        <Link to="/privacy" className="hover:text-white transition-colors">Privacy</Link>
                        <Link to="/terms" className="hover:text-white transition-colors">Terms</Link>
                        <a href={REPO} target="_blank" rel="noreferrer" className="hover:text-white transition-colors">GitHub</a>
                    </div>
                </div>
            </footer>
        </div>
    );
}
