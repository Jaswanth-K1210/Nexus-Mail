import { lazy, Suspense } from 'react';
import { BrowserRouter as Router, Routes, Route, Navigate } from 'react-router-dom';
import { Toaster } from 'react-hot-toast';
import Landing from './pages/Landing';
import ErrorBoundary from './components/ErrorBoundary';

const Dashboard = lazy(() => import('./pages/Dashboard'));
const Login = lazy(() => import('./pages/Login'));
const AuthCallback = lazy(() => import('./pages/AuthCallback'));
const UserProfile = lazy(() => import('./pages/UserProfile'));
const Onboarding = lazy(() => import('./pages/Onboarding'));
const Legal = lazy(() => import('./pages/Legal'));

function App() {
  return (
    <Router>
      <Toaster
        position="bottom-center"
        toastOptions={{
          className: '!bg-ink !text-paper !text-sm !rounded-lg !shadow-lift',
          success: { iconTheme: { primary: 'rgb(var(--paper))', secondary: 'rgb(var(--ink))' } },
        }}
      />
      <Suspense fallback={<p role="status" className="p-8 text-center text-muted">Loading…</p>}>
      <Routes>
        <Route path="/" element={<ErrorBoundary><div className="legacy-landing"><Landing /></div></ErrorBoundary>} />
        <Route path="/login" element={<ErrorBoundary><Login /></ErrorBoundary>} />
        <Route path="/callback" element={<ErrorBoundary><AuthCallback /></ErrorBoundary>} />
        <Route path="/onboarding" element={<ErrorBoundary><Onboarding /></ErrorBoundary>} />
        <Route path="/dashboard" element={
          <ErrorBoundary>
            <Suspense fallback={<p role="status" className="p-8 text-center text-muted">Loading dashboard…</p>}>
              <Dashboard />
            </Suspense>
          </ErrorBoundary>
        } />
        <Route path="/profile" element={<ErrorBoundary><UserProfile /></ErrorBoundary>} />
        <Route path="/privacy" element={<ErrorBoundary><Legal doc="privacy" /></ErrorBoundary>} />
        <Route path="/terms" element={<ErrorBoundary><Legal doc="terms" /></ErrorBoundary>} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
      </Suspense>
    </Router>
  );
}

export default App;
