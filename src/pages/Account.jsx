import { Link, useNavigate } from 'react-router-dom';
import { LogOut, MapPin, Pencil, Users, MessageSquareText, ChevronRight, ShieldCheck, CloudOff, UserPlus } from 'lucide-react';
import { useViewer } from '../lib/viewer';
import { useStoreVersion, runAction } from '../lib/cloud';
import { getBooks, getUserStats, getDecisions, getMyWishes, getReadingEntries, getBlocks, clearUser } from '../store';

export default function Account({ user }) {
  useStoreVersion();
  const viewer = useViewer();
  const navigate = useNavigate();
  const stats = getUserStats(user.id);
  const listed = getBooks().filter(book => book.ownerId === user.id && book.status !== 'gone').length;
  const saved = getDecisions().filter(item => item.decision === 'saved').length;
  const counts = [['Listed', listed, '/shelves?tab=listings'], ['Saved', saved, '/shelves?tab=saved'], ['Wishlist', getMyWishes(user.id).length, '/shelves?tab=wishlist'], ['Handed off', stats.shared, '/shelves?tab=listings']];

  const signOut = async () => {
    if (viewer.isGuest) {
      if (!window.confirm('End this guest preview? Guest shelves and sample books in this browser will be cleared.')) return;
      await clearUser();
      navigate('/welcome', { replace: true });
      return;
    }
    if (!window.confirm('Log out of Ctrl+Us on this device?')) return;
    await runAction(async () => { await viewer.signOut(); return true; });
  };

  return <div className="flex-1 min-h-0 overflow-y-auto">
    <div className="max-w-2xl px-4 md:px-8 pt-3 md:pt-6 pb-12 space-y-6">
      <h1 className="display text-2xl md:text-3xl font-semibold text-ink-900">Account</h1>

      <section className="panel p-5 flex items-center gap-4">
        <span className="w-14 h-14 rounded-full bg-forest-700 text-ivory grid place-items-center display text-2xl font-semibold shrink-0">{(user.name || '?').slice(0, 1).toUpperCase()}</span>
        <div className="min-w-0 flex-1">
          <p className="font-semibold text-ink-900 text-lg truncate">{user.name}</p>
          {viewer.isGuest ? <p className="text-sm text-paper-700">{viewer.cloud ? 'Guest preview · not signed in' : 'Browser-only preview'}</p> : <p className="text-sm text-paper-700 truncate">{viewer.email}</p>}
          <p className="text-sm text-ink-700 flex items-center gap-1 mt-0.5"><MapPin className="w-3.5 h-3.5" />{user.neighborhood || 'Neighborhood set'}</p>
        </div>
        <Link to="/setup?edit=1&next=%2Faccount" className="btn-secondary text-sm px-3.5 py-1.5"><Pencil className="w-4 h-4" />Edit</Link>
      </section>

      {viewer.isGuest && <section className="alert-preview space-y-3">
        {viewer.cloud ? <>
          <p><strong>You’re a guest.</strong> You’re seeing fictional sample books, and anything you save stays in this browser. Create an account to see real listings, publish books and keep your shelves on every device.</p>
          <div className="flex flex-wrap gap-2"><Link className="btn-primary text-sm" to="/auth?mode=signup&next=%2F"><UserPlus className="w-4 h-4" />Sign up</Link><Link className="btn-secondary text-sm" to="/auth?mode=login&next=%2F">Log in</Link></div>
        </> : <p><CloudOff className="w-4 h-4 inline -mt-0.5 mr-1" /><strong>Browser-only preview.</strong> This deployment isn’t connected to a shared database, so accounts are unavailable and everything stays on this device.</p>}
      </section>}

      <section className="grid grid-cols-4 gap-2">
        {counts.map(([label, value, to]) => <Link key={label} to={to} className="panel p-3 text-center hover:border-paper-300"><span className="block display text-2xl font-semibold text-ink-900">{value}</span><span className="block text-xs text-paper-700">{label}</span></Link>)}
      </section>
      {!viewer.isGuest && <p className="hint flex items-center gap-1.5"><ShieldCheck className="w-4 h-4 text-forest-700" />Your profile, saved books, wishlist and reading shelf ({getReadingEntries().length}) are private to your account and sync across devices.</p>}

      <nav className="panel divide-y divide-paper-200 overflow-hidden" aria-label="More">
        <Row to="/community" icon={Users} label="Community and groups" />
        <Row to="/messages" icon={MessageSquareText} label="Messages and meetups" />
        <Row to="/study-feedback" icon={MessageSquareText} label="Share feedback" />
        {getBlocks().length > 0 && <Row to="/community" icon={ShieldCheck} label={`Blocked readers · ${getBlocks().length}`} />}
      </nav>

      <button className="btn-secondary w-full text-red-700" onClick={signOut}><LogOut className="w-4 h-4" />{viewer.isGuest ? 'End guest preview' : 'Log out'}</button>
    </div>
  </div>;
}

function Row({ to, icon: Icon, label }) {
  return <Link to={to} className="flex items-center gap-3 px-4 py-3.5 hover:bg-paper-50"><Icon className="w-4 h-4 text-paper-700" /><span className="flex-1 text-ink-800">{label}</span><ChevronRight className="w-4 h-4 text-paper-500" /></Link>;
}
