import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import Brand from '../components/Brand';
import { supabase, authLinkError, clearAuthLinkError } from '../lib/cloud';
import { useViewer } from '../lib/viewer';

export default function NewPassword() {
  const viewer = useViewer();
  const navigate = useNavigate();
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [linkError] = useState(() => authLinkError());
  useEffect(() => { clearAuthLinkError(); }, []);
  return <main className="min-h-[100dvh] bg-ivory grid place-items-center p-5">
    <div className="card p-7 w-full max-w-md space-y-5">
      <Brand />
      {viewer.status !== 'account' ? <>
        <h1 className="display text-2xl font-semibold">{linkError ? 'This Reset Link Has Expired' : 'Open Your Reset Link'}</h1>
        <p role={linkError ? 'alert' : undefined} className="text-ink-600">{linkError ? 'Reset links work once and expire after a while. Request a new one to choose a password.' : 'To choose a new password, open the reset link from your email on this device.'}</p>
        <Link className="btn-primary w-full" to="/auth?mode=forgot">Send a New Link</Link>
        <Link className="btn-ghost w-full" to="/auth?mode=login">Back to Sign In</Link>
      </> : <form className="space-y-4" onSubmit={async event => {
        event.preventDefault(); setBusy(true); setError('');
        const { error: failure } = await supabase.auth.updateUser({ password });
        setBusy(false);
        if (failure) setError(/different from the old/i.test(failure.message) ? 'Choose a password that’s different from your current one.' : failure.message); else navigate('/', { replace: true });
      }}>
        <h1 className="display text-2xl font-semibold">Choose a New Password</h1>
        <label className="block"><span className="label">New Password</span><input className="input" type="password" autoComplete="new-password" minLength={8} required value={password} onChange={e => setPassword(e.target.value)} /><span className="hint block">At least 8 characters.</span></label>
        {error && <p role="alert" className="alert-error">{error}</p>}
        <button className="btn-primary w-full" disabled={busy}>{busy ? 'Saving…' : 'Save Password'}</button>
      </form>}
    </div>
  </main>;
}
