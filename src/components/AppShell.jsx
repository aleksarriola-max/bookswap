import { useEffect, useState } from 'react';
import { NavLink, Link, Outlet, useLocation } from 'react-router-dom';
import { Compass, Library, Plus, MessageCircle, UserRound, X, CheckCircle2, AlertCircle } from 'lucide-react';
import Brand from './Brand';
import { useViewer } from '../lib/viewer';
import { useStoreVersion } from '../lib/cloud';
import { getRequestsForUser } from '../store';

const NAV = [
  { to: '/', label: 'Discover', icon: Compass, end: true },
  { to: '/shelves', label: 'Shelves', icon: Library },
  { to: '/post', label: 'List a Book', short: 'List', icon: Plus, primary: true },
  { to: '/messages', label: 'Messages', icon: MessageCircle, badge: true },
  { to: '/account', label: 'Account', icon: UserRound },
];

export function AccountStatus({ compact = false }) {
  const viewer = useViewer();
  const location = useLocation();
  const next = encodeURIComponent(`${location.pathname}${location.search}`);
  if (viewer.status === 'account') {
    const name = viewer.user?.name || 'Reader';
    return <Link to="/account" className="inline-flex items-center gap-2 rounded-full pl-1 pr-3 py-1 hover:bg-paper-100" aria-label={`Account: ${name}, signed in`}>
      <span className="w-8 h-8 rounded-full bg-forest-700 text-ivory grid place-items-center text-sm font-semibold">{name.slice(0, 1).toUpperCase()}</span>
      {!compact && <span className="text-sm text-left leading-tight"><span className="block font-medium text-ink-800 truncate max-w-[9rem]">{name}</span><span className="block text-xs text-forest-700">Signed In</span></span>}
    </Link>;
  }
  return <div className="flex items-center gap-1.5">
    <Link to={`/auth?mode=login&next=${next}`} className={`btn-ghost text-sm py-1.5 ${compact ? 'px-2' : 'px-3'}`}>Sign In</Link>
    <Link to={`/auth?mode=signup&next=${next}`} className={`btn-primary text-sm py-1.5 ${compact ? 'px-3' : 'px-4'}`}>Sign Up</Link>
  </div>;
}

function useUnread(user) {
  useStoreVersion();
  if (!user) return 0;
  return getRequestsForUser(user.id).filter(request => request.status === 'pending' && request.ownerId === user.id).length;
}

function Toasts() {
  const [toasts, setToasts] = useState([]);
  const [error, setError] = useState('');
  // Pages outside the app shell (such as the questionnaire) hand a confirmation over
  // through navigation state, since this listener isn't mounted while they're open.
  const location = useLocation();
  const handedOver = location.state?.toast;
  const show = detail => {
    const toast = { id: Math.random().toString(36).slice(2), ...detail };
    setToasts(list => [...list.filter(item => item.message !== toast.message).slice(-2), toast]);
    setTimeout(() => setToasts(list => list.filter(item => item.id !== toast.id)), toast.duration || 4200);
  };
  useEffect(() => { if (handedOver) show({ message: handedOver }); }, [location.key, handedOver]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const onToast = event => show(event.detail);
    const onError = event => setError(event.detail);
    window.addEventListener('bookswap-toast', onToast);
    window.addEventListener('bookswap-error', onError);
    return () => { window.removeEventListener('bookswap-toast', onToast); window.removeEventListener('bookswap-error', onError); };
  }, []);
  return <div className="pointer-events-none fixed inset-x-0 bottom-24 md:bottom-6 z-40 flex flex-col items-center gap-2 px-4" aria-live="polite">
    {error && <div role="alert" className="toast pointer-events-auto max-w-md w-full flex items-start gap-3 rounded-2xl bg-clay-700 text-white px-4 py-3 shadow-lift">
      <AlertCircle className="w-5 h-5 shrink-0 mt-0.5" /><p className="flex-1 text-sm">{error}</p>
      <button className="shrink-0 opacity-80 hover:opacity-100" aria-label="Dismiss message" onClick={() => setError('')}><X className="w-4 h-4" /></button>
    </div>}
    {toasts.map(toast => <div key={toast.id} role="status" className="toast pointer-events-auto max-w-md w-full flex items-center gap-3 rounded-2xl bg-ink-900 text-ivory px-4 py-3 shadow-lift">
      <CheckCircle2 className={`w-5 h-5 shrink-0 ${toast.tone === 'pass' ? 'text-paper-300' : 'text-forest-300'}`} />
      <p className="flex-1 text-sm">{toast.message}</p>
      {toast.action && <button className="shrink-0 text-sm font-semibold text-forest-200 hover:text-white" onClick={() => { toast.action.run(); setToasts(list => list.filter(item => item.id !== toast.id)); }}>{toast.action.label}</button>}
    </div>)}
  </div>;
}

export default function AppShell() {
  const viewer = useViewer();
  const unread = useUnread(viewer.user);
  const location = useLocation();
  const immersive = location.pathname.startsWith('/messages/');
  return <div className="h-[100dvh] flex bg-ivory">
    {/* Desktop sidebar */}
    <aside className="hidden md:flex w-64 shrink-0 flex-col border-r border-paper-200 bg-ivory px-4 py-6">
      <Link to="/" className="px-2 mb-8" aria-label="BookSwap home"><Brand /></Link>
      <nav aria-label="Main" className="space-y-1 flex-1">
        {NAV.map(({ to, label, icon: Icon, end, primary, badge }) => primary
          ? <NavLink key={to} to={to} data-tour={`nav-${to.slice(1) || 'discover'}`} className="btn-primary w-full justify-start px-4 py-3 my-4"><Icon className="w-5 h-5" />{label}</NavLink>
          : <NavLink key={to} to={to} end={end} data-tour={`nav-${to.slice(1) || 'discover'}`} className={({ isActive }) => `flex items-center gap-3 rounded-xl px-3 py-2.5 text-[15px] font-medium transition-colors ${isActive ? 'bg-paper-100 text-ink-900' : 'text-ink-600 hover:bg-paper-100/60'}`}>
            <Icon className="w-5 h-5" /><span className="flex-1">{label}</span>
            {badge && unread > 0 && <span className="badge bg-clay-500 text-white" aria-label={`${unread} new requests`}>{unread}</span>}
          </NavLink>)}
      </nav>
      <div className="pt-4 border-t border-paper-200"><AccountStatus /></div>
    </aside>

    <div className="flex-1 min-w-0 flex flex-col">
      {/* Mobile header */}
      {!immersive && <header className="md:hidden flex items-center justify-between gap-2 px-4 h-14 shrink-0 border-b border-paper-200/70 bg-ivory/95 backdrop-blur">
        <Link to="/" aria-label="BookSwap home"><Brand /></Link>
        <AccountStatus compact />
      </header>}
      {viewer.migrationNeeded && <p role="status" className="bg-clay-50 text-clay-700 text-xs px-4 py-2 text-center">The database is missing update 005: saving or passing books, the reading shelf, descriptions and more than four photos are unavailable until the project admin runs it.</p>}
      <main className="flex-1 min-h-0 flex flex-col overflow-hidden">
        <Outlet />
      </main>
      {/* Mobile tab bar */}
      <nav aria-label="Main" className="md:hidden shrink-0 border-t border-paper-200 bg-ivory safe-bottom">
        <div className="flex items-stretch h-16">
          {NAV.map(({ to, label, short, icon: Icon, end, primary, badge }) => <NavLink key={to} to={to} end={end} aria-label={label} data-tour={`nav-${to.slice(1) || 'discover'}`}
            className={({ isActive }) => `flex-1 flex flex-col items-center justify-center gap-0.5 text-[11px] font-medium relative ${isActive ? 'text-forest-700' : 'text-paper-500'}`}>
            {primary ? <span className="w-11 h-11 -mt-1 rounded-full bg-forest-700 text-ivory grid place-items-center shadow-soft"><Icon className="w-5 h-5" /></span> : <Icon className="w-[22px] h-[22px]" />}
            <span className={primary ? 'sr-only' : ''}>{short || label}</span>
            {badge && unread > 0 && <span className="absolute top-2 right-[calc(50%-18px)] min-w-[18px] h-[18px] px-1 rounded-full bg-clay-500 text-white text-[10px] grid place-items-center">{unread}</span>}
          </NavLink>)}
        </div>
      </nav>
    </div>
    <Toasts />
  </div>;
}
