import { useState } from 'react';
import { Navigate, useNavigate, useSearchParams } from 'react-router-dom';
import Brand from '../components/Brand';
import NeighborhoodPicker from '../components/NeighborhoodPicker';
import { useViewer } from '../lib/viewer';
import { saveProfile } from '../store';
import { friendlyError, takeConfirmedSignup } from '../lib/cloud';

// First-run setup: display name + approximate neighborhood, saved to the account in Supabase
// so it is restored on any device.
export default function ProfileSetup() {
  const viewer = useViewer();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const next = (params.get('next') || '/').startsWith('/') ? params.get('next') || '/' : '/';
  const [name, setName] = useState(viewer.user?.name || viewer.metadataName || '');
  const [place, setPlace] = useState(() => (params.get('edit') && viewer.user?.lat != null ? { lat: viewer.user.lat, lng: viewer.user.lng, label: viewer.user.neighborhood || 'Current neighborhood' } : null));
  const [justConfirmed] = useState(() => takeConfirmedSignup());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  // (While saving, the new profile appears before finish() decides where to go next.)
  if (viewer.status === 'account' && viewer.user && !params.get('edit') && !busy) return <Navigate to={next} replace />;

  async function finish(event) {
    event.preventDefault();
    if (!place) return setError('Choose your neighborhood so we can show books nearby.');
    if (!name.trim()) return setError('Add a display name.');
    setBusy(true); setError('');
    try {
      const isNew = !viewer.user;
      await saveProfile({ name: name.trim(), lat: place.lat, lng: place.lng, neighborhood: place.label });
      // New readers answer a few questions next. Someone who was in the middle of listing a
      // book goes straight back to their draft and can personalize BookSwap later.
      if (!isNew || params.get('edit')) navigate(next, { replace: true });
      else if (next.startsWith('/post')) navigate(next, { replace: true, state: { introLater: true } });
      else navigate(`/onboarding?next=${encodeURIComponent(next)}`, { replace: true });
    } catch (failure) { setError(friendlyError(failure)); setBusy(false); }
  }

  return <main className="min-h-[100dvh] bg-ivory">
    <div className="max-w-md mx-auto px-5 py-6 space-y-6">
      <Brand />
      <form onSubmit={finish} className="card p-6 sm:p-8 space-y-6">
        <div className="space-y-1.5">
          <p className="eyebrow">{params.get('edit') ? 'Your Profile' : 'Almost Done'}</p>
          <h1 className="display text-3xl font-semibold text-ink-900">{params.get('edit') ? 'Edit Your Profile' : 'Set Up Your Profile'}</h1>
          <p className="text-sm text-ink-600">Your name and neighborhood follow your account to every device. Neighbors see your display name and an approximate neighborhood.</p>
        </div>
        {justConfirmed && <p role="status" className="alert-info">Your email is confirmed and you’re signed in.</p>}
        <label className="block"><span className="label">Display Name</span><input className="input" maxLength={60} value={name} onChange={e => setName(e.target.value)} placeholder="How neighbors will see you" autoComplete="nickname" /></label>
        <NeighborhoodPicker value={place} onChange={setPlace} />
        {error && <p role="alert" className="alert-error">{error}</p>}
        <button className="btn-primary w-full py-3 text-base" disabled={busy}>{busy ? 'Saving…' : 'Save and Continue'}</button>
      </form>
    </div>
  </main>;
}
