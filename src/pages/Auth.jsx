import { useEffect, useState } from 'react';
import { Navigate, useNavigate, useSearchParams } from 'react-router-dom';
import { Eye, EyeOff, MailCheck, ArrowLeft } from 'lucide-react';
import Brand from '../components/Brand';
import { supabase, authLinkError, clearAuthLinkError, getAuthSettings } from '../lib/cloud';
import { useViewer } from '../lib/viewer';

const safeNext = value => (value && value.startsWith('/') && !value.startsWith('//') ? value : '/');
const RESEND_COOLDOWN = 60; // Supabase allows one email per address about every 60 seconds.

// Supabase/GoTrue errors → what the person can do about them.
const authMessage = error => {
  const message = error?.message || '';
  const code = error?.code || '';
  const wait = message.match(/after (\d+) seconds?/i);
  if (wait) return `Please wait ${wait[1]} seconds before asking for another email.`;
  if (/invalid login credentials/i.test(message)) return 'That email and password don’t match an account. Check them or reset your password.';
  if (/email not confirmed/i.test(message)) return 'Your email isn’t confirmed yet. Open the link we sent you, or send a new one below.';
  if (/already registered|already been registered|user_already_exists/i.test(message + code)) return 'An account with this email already exists. Sign in instead, or reset your password.';
  if (/over_email_send_rate_limit|email rate limit/i.test(message + code)) return 'Too many emails were sent recently. Wait a few minutes before asking for another link.';
  if (/error sending .*email|sending (confirmation|recovery)/i.test(message)) return 'We couldn’t send the email just now. Your details weren’t lost — try again in a few minutes. If it keeps failing, the site’s email service needs attention.';
  if (/signups? not allowed|signup_disabled/i.test(message + code)) return 'New sign-ups are closed right now.';
  if (/email address .* is invalid|invalid email|email_address_invalid/i.test(message + code)) return 'Enter a valid email address.';
  if (/weak_password|password should/i.test(message + code)) return 'Choose a stronger password with at least 8 characters.';
  if (/rate limit|too many/i.test(message)) return 'Too many attempts. Wait a minute and try again.';
  if (/fetch|network|load failed/i.test(message)) return 'You appear to be offline. Check your connection and try again.';
  return message || 'Something went wrong. Please try again.';
};
// Errors carried back by an email link (for example an expired confirmation link).
const linkMessage = linkError => (/otp_expired|expired|invalid/i.test(`${linkError.code} ${linkError.description}`)
  ? 'That email link has expired or was already used. If you already confirmed your email, sign in below. Otherwise, enter your email and send a new confirmation link.'
  : `That email link didn’t work${linkError.description ? `: ${linkError.description}` : ''}. Sign in below or request a new link.`);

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
  const [linkError] = useState(() => authLinkError());
  const [notice, setNotice] = useState('');
  const [sent, setSent] = useState(null); // 'confirm' | 'reset' — an email is actually on its way
  const [unconfirmed, setUnconfirmed] = useState(Boolean(authLinkError()));
  const [cooldown, setCooldown] = useState(0);
  const [settings, setSettings] = useState(null);
  useEffect(() => { clearAuthLinkError(); getAuthSettings().then(setSettings); }, []);
  useEffect(() => {
    if (!cooldown) return undefined;
    const timer = setTimeout(() => setCooldown(value => Math.max(0, value - 1)), 1000);
    return () => clearTimeout(timer);
  }, [cooldown]);

  if (viewer.status === 'account' && mode !== 'forgot') return <Navigate to={next} replace />;
  const setMode = value => { setError(''); setNotice(''); setUnconfirmed(false); setParams(current => { const copy = new URLSearchParams(current); copy.set('mode', value); copy.delete('confirmed'); return copy; }, { replace: true }); };
  const redirect = path => `${window.location.origin}${path}`;
  const confirmRedirect = redirect(`/auth?mode=login&next=${encodeURIComponent(next)}`);

  async function submit(event) {
    event.preventDefault();
    if (busy) return;
    setBusy(true); setError(''); setNotice(''); setUnconfirmed(false);
    try {
      if (mode === 'signup') {
        const { data, error: failure } = await supabase.auth.signUp({ email: email.trim(), password, options: { data: { name: name.trim() }, emailRedirectTo: confirmRedirect } });
        if (failure) throw failure;
        // Email confirmation switched off: Supabase signs the person in right away.
        if (data.session) { navigate(next, { replace: true }); return; }
        // Confirmation on and the address already has a confirmed account (GoTrue hides it).
        if (data.user && Array.isArray(data.user.identities) && data.user.identities.length === 0) throw new Error('already registered');
        setSent('confirm'); setCooldown(RESEND_COOLDOWN);
      } else if (mode === 'login') {
        const { error: failure } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
        if (failure) { if (/not confirmed/i.test(failure.message)) setUnconfirmed(true); throw failure; }
        navigate(next, { replace: true });
      } else {
        const { error: failure } = await supabase.auth.resetPasswordForEmail(email.trim(), { redirectTo: redirect('/auth/reset') });
        if (failure) throw failure;
        setSent('reset'); setCooldown(RESEND_COOLDOWN);
      }
    } catch (failure) { setError(authMessage(failure)); }
    finally { setBusy(false); }
  }
  async function resend() {
    if (!email.trim()) { setError('Enter your email address first.'); return; }
    setBusy(true); setError(''); setNotice('');
    try {
      const { error: failure } = await supabase.auth.resend({ type: 'signup', email: email.trim(), options: { emailRedirectTo: confirmRedirect } });
      if (failure) throw failure;
      setCooldown(RESEND_COOLDOWN);
      // Supabase gives the same answer for unknown and already-confirmed addresses.
      if (sent) setNotice(`We sent a new confirmation link to ${email.trim()}.`);
      else { setSent('confirm'); setNotice('If this address still needs confirming, a new link is on its way. Already confirmed? Go back and sign in.'); }
    } catch (failure) { setError(authMessage(failure)); }
    finally { setBusy(false); }
  }
  async function resendReset() {
    setBusy(true); setError(''); setNotice('');
    try {
      const { error: failure } = await supabase.auth.resetPasswordForEmail(email.trim(), { redirectTo: redirect('/auth/reset') });
      if (failure) throw failure;
      setCooldown(RESEND_COOLDOWN); setNotice(`We sent another reset link to ${email.trim()}.`);
    } catch (failure) { setError(authMessage(failure)); }
    finally { setBusy(false); }
  }

  const resendLabel = cooldown ? `Resend in ${cooldown}s` : sent === 'reset' ? 'Send Another Link' : 'Resend Confirmation Email';
  if (sent) return <AuthFrame>
    <div className="text-center space-y-4">
      <span className="inline-grid place-items-center w-14 h-14 rounded-full bg-forest-50 text-forest-700"><MailCheck className="w-7 h-7" /></span>
      <h1 className="display text-2xl font-semibold text-ink-900">Check Your Email</h1>
      {sent === 'confirm'
        ? <p className="text-ink-600">We sent a confirmation link to <strong>{email.trim()}</strong>. Open it to finish creating your account — you’ll be signed in and taken to BookSwap. The link works once.</p>
        : <p className="text-ink-600">If an account exists for <strong>{email.trim()}</strong>, we sent a link to choose a new password. The link works once.</p>}
      <p className="text-sm text-paper-600">Nothing there after a few minutes? Check your spam folder, or send it again.</p>
      {notice && <p role="status" className="alert-info">{notice}</p>}
      {error && <p role="alert" className="alert-error">{error}</p>}
      <button className="btn-secondary w-full" disabled={busy || cooldown > 0} onClick={sent === 'reset' ? resendReset : resend}>{busy ? 'Sending…' : resendLabel}</button>
      <button className="btn-ghost w-full" onClick={() => { setSent(null); setMode('login'); }}>Back to Sign In</button>
      {sent === 'confirm' && <button className="link text-sm" onClick={() => { setSent(null); setMode('signup'); }}>Use a Different Email</button>}
    </div>
  </AuthFrame>;

  const title = { login: 'Sign In to BookSwap', signup: 'Create Your BookSwap Account', forgot: 'Reset Your Password' }[mode];
  const intro = mode === 'signup'
    ? (settings?.confirmEmail === false ? 'Publish listings to your community and keep your shelves on every device.' : 'Publish listings to your community and keep your shelves on every device. We’ll email you a link to confirm your address.')
    : mode === 'login' ? 'Welcome back. Sign in to see books near you.' : 'Enter your email and we’ll send a link to choose a new password.';
  return <AuthFrame>
    <form onSubmit={submit} className="space-y-4" noValidate={false}>
      <div className="space-y-1.5">
        <h1 className="display text-3xl font-semibold text-ink-900">{title}</h1>
        <p className="text-ink-600 text-sm">{intro}</p>
      </div>
      {linkError && mode === 'login' && <p role="alert" className="alert-error">{linkMessage(linkError)}</p>}
      {notice && <p role="status" className="alert-info">{notice}</p>}
      {mode === 'signup' && settings?.signupsOpen === false && <p role="alert" className="alert-error">New sign-ups are closed right now.</p>}
      {mode === 'signup' && <label className="block"><span className="label">Display Name</span><input className="input" autoComplete="nickname" required maxLength={60} value={name} onChange={e => setName(e.target.value)} placeholder="How neighbors will see you" /></label>}
      <label className="block"><span className="label">Email</span><input className="input" type="email" autoComplete="email" required value={email} onChange={e => setEmail(e.target.value)} /></label>
      {mode !== 'forgot' && <label className="block"><span className="label flex justify-between">Password{mode === 'login' && <button type="button" className="text-sm font-normal link" onClick={() => setMode('forgot')}>Forgot Password?</button>}</span>
        <span className="relative block">
          <input className="input pr-12" type={show ? 'text' : 'password'} autoComplete={mode === 'signup' ? 'new-password' : 'current-password'} required minLength={8} value={password} onChange={e => setPassword(e.target.value)} />
          <button type="button" className="absolute inset-y-0 right-0 px-3 text-paper-500 hover:text-ink-800" aria-label={show ? 'Hide password' : 'Show password'} aria-pressed={show} onClick={() => setShow(value => !value)}>{show ? <EyeOff size={18} /> : <Eye size={18} />}</button>
        </span>
        {mode === 'signup' && <span className="hint block">At least 8 characters.</span>}
      </label>}
      {error && <div role="alert" className="alert-error"><p>{error}</p></div>}
      {unconfirmed && mode === 'login' && <button type="button" className="btn-secondary w-full" disabled={busy || cooldown > 0} onClick={resend}>{cooldown ? `Resend in ${cooldown}s` : 'Send a New Confirmation Link'}</button>}
      <button className="btn-primary w-full py-3 text-base" disabled={busy}>{busy ? 'Please Wait…' : mode === 'signup' ? 'Create Account' : mode === 'login' ? 'Sign In' : 'Send Reset Link'}</button>
      <p className="text-sm text-center text-ink-600">
        {mode === 'signup' ? <>Already have an account? <button type="button" className="link" onClick={() => setMode('login')}>Sign In</button></>
          : mode === 'login' ? <>New to BookSwap? <button type="button" className="link" onClick={() => setMode('signup')}>Sign Up</button></>
            : <button type="button" className="link" onClick={() => setMode('login')}>Back to Sign In</button>}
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
    </div>
  </main>;
}
