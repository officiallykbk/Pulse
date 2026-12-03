import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { X, Mail, Lock } from 'lucide-react';
import { toast } from 'sonner';
import { trackFunnelEvent } from '@/lib/funnelTelemetry';
import { useModalNavigation } from '@/hooks/useModalNavigation';

interface AuthScreenProps {
  open: boolean;
  onClose: () => void;
  onAuthenticated?: () => void;
  reason?: string;
  onSignIn: (email: string, password: string) => Promise<{ error: string | null; authenticated?: boolean }>;
  onSignUp: (email: string, password: string) => Promise<{ error: string | null; authenticated?: boolean }>;
}

export function AuthScreen({ open, onClose: onDismiss, onAuthenticated, reason, onSignIn, onSignUp }: AuthScreenProps) {
  const [mode, setMode] = useState<'signin' | 'signup'>('signup');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const requestVersion = useRef(0);
  const onClose = useModalNavigation(open, () => {
    requestVersion.current += 1;
    onDismiss();
  }, dialogRef);
  useEffect(() => {
    requestVersion.current += 1;
    setLoading(false);
    setError(null);
    if (!open) setPassword('');
    return () => { requestVersion.current += 1; };
  }, [open]);

  if (!open) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (loading) return;
    const version = requestVersion.current;
    setLoading(true);
    setError(null);
    if (mode === 'signup') {
      trackFunnelEvent('signup_started');
    }
    const fn = mode === 'signin' ? onSignIn : onSignUp;
    let err: string | null;
    let authenticated: boolean | undefined;
    try { ({ error: err, authenticated } = await fn(email, password)); }
    catch { err = 'Could not sign in. Check your connection and try again.'; }
    if (version !== requestVersion.current) return;
    setLoading(false);
    if (err) {
      setError(err);
      toast.error(err);
      if (mode === 'signup' && /already exists|already registered/i.test(err)) {
        setMode('signin');
      }
    } else if (authenticated === false) {
      setError('Check your email to confirm your account, then sign in to continue.');
      setMode('signin');
    } else {
      if (mode === 'signup') {
        trackFunnelEvent('signup_completed');
        toast.success('Account ready — welcome to Pulse');
      } else {
        toast.success('Welcome back to Pulse');
      }
      await onClose();
      onAuthenticated?.();
    }
  };

  return createPortal(
    <div className="fixed inset-0 z-[140] flex items-center justify-center bg-black/80 backdrop-blur-sm">
      <div ref={dialogRef} role="dialog" aria-modal="true" aria-labelledby="auth-title" className="relative mx-4 max-h-[90dvh] w-full max-w-sm overflow-y-auto overscroll-y-contain rounded-card bg-surface-raised p-6">
        <button
          onClick={onClose}
          aria-label="Close sign-in"
          className="absolute right-4 top-4 flex h-9 w-9 items-center justify-center rounded-full bg-white/10 text-white/60 transition-colors hover:bg-white/20"
        >
          <X className="h-5 w-5" />
        </button>

        <h2 id="auth-title" className="mb-1 text-xl font-bold text-white">
          {mode === 'signin' ? 'Welcome Back' : 'Create Account'}
        </h2>
        <p className="mb-6 text-sm text-white/50">
          {reason ?? (mode === 'signin' ? 'Sign in to reduce ads' : 'Register for fewer ads and upload videos')}
        </p>

        {error && (
          <p className="mb-4 rounded-lg bg-error/15 px-3 py-2 text-sm text-error">{error}</p>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label className="mb-1.5 block text-sm font-medium text-white/80">Email</label>
            <div className="flex items-center rounded-lg bg-surface-elevated ring-1 ring-white/10 focus-within:ring-accent">
              <Mail className="ml-3 h-4 w-4 text-white/40" />
              <input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
                className="w-full bg-transparent px-3 py-3 text-white placeholder-white/30 outline-none"
                placeholder="you@example.com"
              />
            </div>
          </div>

          <div>
            <label className="mb-1.5 block text-sm font-medium text-white/80">Password</label>
            <div className="flex items-center rounded-lg bg-surface-elevated ring-1 ring-white/10 focus-within:ring-accent">
              <Lock className="ml-3 h-4 w-4 text-white/40" />
              <input
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
                minLength={6}
                className="w-full bg-transparent px-3 py-3 text-white placeholder-white/30 outline-none"
                placeholder="Min 6 characters"
              />
            </div>
          </div>

          <button
            type="submit"
            disabled={loading}
            className="w-full rounded-full bg-accent py-3.5 font-semibold text-white transition-colors hover:bg-accent-hover disabled:opacity-50"
          >
            {loading ? 'Please wait...' : mode === 'signin' ? 'Sign In' : 'Create Account'}
          </button>
        </form>

        <button
          disabled={loading}
          onClick={() => {
            setMode(mode === 'signin' ? 'signup' : 'signin');
            setError(null);
          }}
          className="mt-4 w-full text-center text-sm text-white/50 transition-colors hover:text-white"
        >
          {mode === 'signin' ? "Don't have an account? Sign up" : 'Already have an account? Sign in'}
        </button>
      </div>
    </div>, document.body
  );
}
