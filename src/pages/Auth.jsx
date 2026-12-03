import { useEffect, useState } from 'react';
import { Link, Navigate, useNavigate, useSearchParams } from 'react-router-dom';
import { Eye, EyeOff, MailCheck, ArrowLeft } from 'lucide-react';
import Brand from '../components/Brand';
import { supabase } from '../lib/cloud';
import { useViewer } from '../lib/viewer';

const safeNext = value => (value && value.startsWith('/') && !value.startsWith('//') ? value : '/');
const authMessage = error => {
  const message = error?.message || '';
  if (/invalid login credentials/i.test(message)) return 'That email and password don’t match an account. Check them or reset your password.';
  if (/email not confirmed/i.test(message)) return 'Confirm your email first. We can send the confirmation link again.';
  if (/already registered|already been registered/i.test(message)) return 'An account with this email already exists. Log in instead.';
  if (/rate limit|too many/i.test(message)) return 'Too many attempts. Wait a minute and try again.';
  if (/fetch|network/i.test(message)) return 'You appear to be offline. Check your connection and try again.';
  return message || 'Something went wrong. Please try again.';
};

export default function AuthPage() {
  const viewer = useViewer();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const mode = ['login', 'signup', 'forgot'].includes(params.get('mode')) ? params.get('mode') : 'login';
  const next = safeNext(params.get('next'));
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState(params.get('confirmed') ? 'Email confirmed. Log in to continue.' : '');
  const [sent, setSent] = useState(null); // 'confirm' | 'reset'
  const [unconfirmed, setUnconfirmed] = useState(false);
  useEffect(() => { setError(''); setUnconfirmed(false); }, [mode]);

  if (!viewer.cloud) return <AuthFrame><p className="alert-preview">Accounts aren’t configured on this copy of Ctrl+Us, so everything stays in this browser. Add the Supabase settings described in the README to enable sign-up.</p><Link to="/welcome" className="btn-secondary w-full mt-4">Back</Link></AuthFrame>;
  if (viewer.status === 'account' && mode !== 'forgot') return <Navigate to={next} replace />;
  const setMode = value => setParams(current => { const copy = new URLSearchParams(current); copy.set('mode', value); copy.delete('confirmed'); return copy; }, { replace: true });
  const redirect = path => `${window.location.origin}${path}`;

  async function submit(event) {
    event.preventDefault();
    if (busy) return;
    setBusy(true); setError(''); setNotice(''); setUnconfirmed(false);
    try {
      if (mode === 'signup') {
        const { data, error: failure } = await supabase.auth.signUp({ email: email.trim(), password, options: { data: { name: name.trim() }, emailRedirectTo: redirect(`/auth?mode=login&confirmed=1&next=${encodeURIComponent(next)}`) } });
        if (failure) throw failure;
        if (data.user && Array.isArray(data.user.identities) && data.user.identities.length === 0) throw new Error('already registered');
        if (!data.session) setSent('confirm'); else navigate(next, { replace: true });
      } else if (mode === 'login') {
        const { error: failure } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
        if (failure) { if (/not confirmed/i.test(failure.message)) setUnconfirmed(true); throw failure; }
        navigate(next, { replace: true });
      } else {
        const { error: failure } = await supabase.auth.resetPasswordForEmail(email.trim(), { redirectTo: redirect('/auth/reset') });
        if (failure) throw failure;
        setSent('reset');
      }
    } catch (failure) { setError(authMessage(failure)); }
    finally { setBusy(false); }
  }
  async function resend() {
    setBusy(true); setError('');
    try {
      const { error: failure } = await supabase.auth.resend({ type: 'signup', email: email.trim(), options: { emailRedirectTo: redirect(`/auth?mode=login&confirmed=1&next=${encodeURIComponent(next)}`) } });
      if (failure) throw failure;
      setSent('confirm'); setNotice('We sent a new confirmation link.');
    } catch (failure) { setError(authMessage(failure)); }
    finally { setBusy(false); }
  }

  if (sent) return <AuthFrame>
    <div className="text-center space-y-4">
      <span className="inline-grid place-items-center w-14 h-14 rounded-full bg-forest-50 text-forest-700"><MailCheck className="w-7 h-7" /></span>
      <h1 className="display text-2xl font-semibold text-ink-900">Check your email</h1>
      <p className="text-ink-600">{sent === 'confirm' ? <>We sent a confirmation link to <strong>{email}</strong>. Open it on this device to finish creating your account.</> : <>If an account exists for <strong>{email}</strong>, a password reset link is on its way.</>}</p>
      {notice && <p role="status" className="alert-info">{notice}</p>}
      {error && <p role="alert" className="alert-error">{error}</p>}
      {sent === 'confirm' && <button className="btn-secondary w-full" disabled={busy} onClick={resend}>{busy ? 'Sending…' : 'Send the link again'}</button>}
      <button className="btn-ghost w-full" onClick={() => { setSent(null); setMode('login'); }}>Back to log in</button>
    </div>
  </AuthFrame>;

  const title = { login: 'Welcome back', signup: 'Create your account', forgot: 'Reset your password' }[mode];
  return <AuthFrame>
    <form onSubmit={submit} className="space-y-4" noValidate={false}>
      <div className="space-y-1.5">
        <h1 className="display text-3xl font-semibold text-ink-900">{title}</h1>
        <p className="text-ink-600 text-sm">{mode === 'signup' ? 'Publish listings to your community and keep your shelves on every device.' : mode === 'login' ? 'Log in to see real listings near you.' : 'Enter your email and we’ll send a reset link.'}</p>
      </div>
      {notice && <p role="status" className="alert-info">{notice}</p>}
      {mode === 'signup' && <label className="block"><span className="label">Display name</span><input className="input" autoComplete="nickname" required maxLength={60} value={name} onChange={e => setName(e.target.value)} placeholder="How neighbors will see you" /></label>}
      <label className="block"><span className="label">Email</span><input className="input" type="email" autoComplete="email" required value={email} onChange={e => setEmail(e.target.value)} /></label>
      {mode !== 'forgot' && <label className="block"><span className="label flex justify-between">Password{mode === 'login' && <button type="button" className="text-sm font-normal link" onClick={() => setMode('forgot')}>Forgot password?</button>}</span>
        <span className="relative block">
          <input className="input pr-12" type={show ? 'text' : 'password'} autoComplete={mode === 'signup' ? 'new-password' : 'current-password'} required minLength={8} value={password} onChange={e => setPassword(e.target.value)} />
          <button type="button" className="absolute inset-y-0 right-0 px-3 text-paper-500 hover:text-ink-800" aria-label={show ? 'Hide password' : 'Show password'} aria-pressed={show} onClick={() => setShow(value => !value)}>{show ? <EyeOff size={18} /> : <Eye size={18} />}</button>
        </span>
        {mode === 'signup' && <span className="hint block">At least 8 characters.</span>}
      </label>}
      {error && <div role="alert" className="alert-error space-y-2"><p>{error}</p>{unconfirmed && <button type="button" className="link text-clay-700" onClick={resend}>Resend confirmation email</button>}</div>}
      <button className="btn-primary w-full py-3 text-base" disabled={busy}>{busy ? 'Please wait…' : mode === 'signup' ? 'Create account' : mode === 'login' ? 'Log in' : 'Send reset link'}</button>
      <p className="text-sm text-center text-ink-600">
        {mode === 'signup' ? <>Already have an account? <button type="button" className="link" onClick={() => setMode('login')}>Log in</button></>
          : mode === 'login' ? <>New to Ctrl+Us? <button type="button" className="link" onClick={() => setMode('signup')}>Create an account</button></>
            : <button type="button" className="link" onClick={() => setMode('login')}>Back to log in</button>}
      </p>
    </form>
  </AuthFrame>;
}

function AuthFrame({ children }) {
  const navigate = useNavigate();
  return <main className="min-h-[100dvh] bg-ivory flex flex-col">
    <header className="px-5 py-5 flex items-center gap-3 max-w-md w-full mx-auto">
      <button className="btn-icon -ml-2" aria-label="Go back" onClick={() => (window.history.length > 1 ? navigate(-1) : navigate('/welcome'))}><ArrowLeft className="w-5 h-5" /></button>
      <Brand />
    </header>
    <div className="flex-1 px-5 pb-10 max-w-md w-full mx-auto">
      <div className="card p-6 sm:p-8">{children}</div>
      <p className="text-xs text-paper-500 text-center mt-6">Guests can still <Link className="link" to="/setup?guest=1">look around</Link> with sample books.</p>
    </div>
  </main>;
}
