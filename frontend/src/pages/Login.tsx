import { useState } from 'react';
import { Link } from 'react-router-dom';
import toast from 'react-hot-toast';
import { Loader2 } from 'lucide-react';
import { startGoogleSignIn } from '../lib/auth';

function GoogleMark() {
    return (
        <svg className="w-5 h-5" viewBox="0 0 24 24" aria-hidden>
            <path d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z" fill="#4285F4" />
            <path d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z" fill="#34A853" />
            <path d="M5.84 14.1c-.22-.66-.35-1.36-.35-2.1s.13-1.44.35-2.1V7.06H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.94l3.66-2.84z" fill="#FBBC05" />
            <path d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.06l3.66 2.84c.87-2.6 3.3-4.52 6.16-4.52z" fill="#EA4335" />
        </svg>
    );
}

export default function Login() {
    const [isLoading, setIsLoading] = useState(false);

    const handleGoogleLogin = async () => {
        try {
            setIsLoading(true);
            await startGoogleSignIn();
        } catch {
            toast.error("Couldn't reach the Nexus server. Check that the backend is running and try again.");
            setIsLoading(false);
        }
    };

    return (
        <div className="min-h-screen bg-paper flex flex-col">
            <div className="flex-1 flex items-center justify-center px-5 py-12">
                <div className="w-full max-w-[420px]">
                    <Link to="/" className="inline-flex items-center gap-2.5 mb-10">
                        <span className="airmail w-7 h-5 rounded-[3px] ring-1 ring-line" aria-hidden />
                        <span className="h-display text-lg font-[800]">Nexus Mail</span>
                    </Link>
                    <h1 className="h-display text-[36px] font-[800] leading-[1.05]">Sign in with your Gmail account</h1>
                    <p className="text-muted mt-3">
                        Nexus asks Google for permission to read your mail and calendar, mark mail as read,
                        and send the replies you approve. It never sends anything on its own unless you turn on auto-reply.
                    </p>
                    <button onClick={handleGoogleLogin} disabled={isLoading} className="btn w-full mt-8 !py-3 text-[15px]">
                        {isLoading ? <Loader2 className="w-5 h-5 animate-spin" /> : <GoogleMark />}
                        {isLoading ? 'Opening Google…' : 'Continue with Google'}
                    </button>
                    <p className="mt-4 text-xs text-muted">
                        By continuing you agree to the <Link to="/terms" className="underline hover:text-ink">Terms</Link> and{' '}
                        <Link to="/privacy" className="underline hover:text-ink">Privacy Policy</Link>. Your Google tokens are encrypted,
                        and Nexus deletes stored mail after 30 days.
                    </p>
                </div>
            </div>
        </div>
    );
}
