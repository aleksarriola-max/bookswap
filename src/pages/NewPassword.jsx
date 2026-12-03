import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import Brand from '../components/Brand';
import { supabase } from '../lib/cloud';
import { useViewer } from '../lib/viewer';

export default function NewPassword() {
  const viewer = useViewer();
  const navigate = useNavigate();
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  return <main className="min-h-[100dvh] bg-ivory grid place-items-center p-5">
    <div className="card p-7 w-full max-w-md space-y-5">
      <Brand />
      {viewer.status !== 'account' ? <>
        <h1 className="display text-2xl font-semibold">This reset link has expired</h1>
        <p className="text-ink-600">Reset links work once and expire after a while. Request a new one to choose a password.</p>
        <Link className="btn-primary w-full" to="/auth?mode=forgot">Send a new link</Link>
      </> : <form className="space-y-4" onSubmit={async event => {
        event.preventDefault(); setBusy(true); setError('');
        const { error: failure } = await supabase.auth.updateUser({ password });
        setBusy(false);
        if (failure) setError(failure.message); else navigate('/', { replace: true });
      }}>
        <h1 className="display text-2xl font-semibold">Choose a new password</h1>
        <label className="block"><span className="label">New password</span><input className="input" type="password" autoComplete="new-password" minLength={8} required value={password} onChange={e => setPassword(e.target.value)} /><span className="hint block">At least 8 characters.</span></label>
        {error && <p role="alert" className="alert-error">{error}</p>}
        <button className="btn-primary w-full" disabled={busy}>{busy ? 'Saving…' : 'Save password'}</button>
      </form>}
    </div>
  </main>;
}
