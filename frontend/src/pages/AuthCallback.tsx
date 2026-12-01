import { useEffect, useState, useRef } from 'react';
import { useNavigate, useLocation, Link } from 'react-router-dom';
import { isAxiosError } from 'axios';
import { Loader2 } from 'lucide-react';
import api from '../api';
import { OAUTH_STATE_KEY } from '../lib/auth';


export default function AuthCallback() {
    const navigate = useNavigate();
    const location = useLocation();
    const [status, setStatus] = useState('Signing you in…');
    const [failed, setFailed] = useState(false);
    const isProcessed = useRef(false);

    useEffect(() => {
        async function processAuth() {
            if (isProcessed.current) return;
            isProcessed.current = true;

            const params = new URLSearchParams(location.search);
            const code = params.get('code');
            const state = params.get('state');
            const expectedState = sessionStorage.getItem(OAUTH_STATE_KEY);
            sessionStorage.removeItem(OAUTH_STATE_KEY);

            const fail = (msg: string) => { setStatus(msg); setFailed(true); };

            if (params.get('error')) return fail('Google sign-in was cancelled. Nexus needs access to your Gmail to work.');
            if (!code) return fail('Google did not return a sign-in code. Start again from the sign-in page.');
            // CSRF protection: the callback must answer a sign-in this browser started.
            if (!expectedState || state !== expectedState) {
                return fail('This sign-in link is not from this browser session. Start again from the sign-in page.');
            }

            try {
                setStatus('Connecting your Gmail…');
                const response = await api.post('/auth/google/callback', {
                    code,
                    state,
                    consent_given: true, // agreed on the sign-in page ("By continuing, you agree…")
                });
                if (response.data?.access_token) {
                    localStorage.setItem('nexus_token', response.data.access_token);
                    navigate(response.data.is_new_user ? '/onboarding' : '/dashboard', { replace: true });
                } else {
                    fail('Sign-in did not complete. Try again.');
                }
            } catch (err: unknown) {
                const detail = isAxiosError(err) && typeof err.response?.data?.detail === 'string' ? err.response.data.detail : null;
                fail(detail ? `Sign-in failed: ${detail}` : 'Sign-in failed. Try again in a moment.');
            }
        }
        processAuth();
    }, [location.search, navigate]);

    return (
        <div className="min-h-screen bg-paper flex flex-col items-center justify-center p-4">
            <div className="panel w-full max-w-md p-8 text-center">
                {!failed && <Loader2 className="w-6 h-6 animate-spin text-airblue mx-auto mb-4" />}
                <p className="text-ink font-medium" role="status">{status}</p>
                {failed && <Link to="/login" className="btn btn-primary mt-5">Back to sign in</Link>}
            </div>
        </div>
    );
}
