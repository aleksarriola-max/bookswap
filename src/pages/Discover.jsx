import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Heart, X, Undo2, Info, SlidersHorizontal, LayoutGrid, Layers, Map as MapIcon, RotateCcw, BookHeart, Plus, Sparkles, Compass } from 'lucide-react';
import SwipeCard from '../components/SwipeCard';
import { BookTile } from '../components/BookCard';
import Sheet from '../components/Sheet';
import { useStoreVersion, reportError, notifyToast, friendlyError } from '../lib/cloud';
import { getNearbyBooks, distanceKm, GENRES, conditionLabel, getDecisions, decideBook, clearDecision, clearPassed, getMyWishes, getJoinedGroups, getPreferences, getOnboarding, saveOnboarding } from '../store';
import { interestCoverage, interestReason } from '../lib/interests';
import { useTour } from '../lib/tour';
import { matchWish } from '../lib/community';
import { rankBooks } from '../lib/swipe';
import { recordListingSelected } from '../lib/trackedActions';

const NeighborhoodMap = lazy(() => import('../components/NeighborhoodMap'));
const DEFAULT_FILTERS = { genre: 'all', radius: 5, condition: 'any', mode: 'any', groupId: '' };
const FILTER_KEY = 'ctrl-us-discover';

function loadPrefs() {
  try { return { view: 'swipe', ...JSON.parse(localStorage.getItem(FILTER_KEY) || '{}') }; } catch { return { view: 'swipe' }; }
}

export default function Discover({ user }) {
  const dataVersion = useStoreVersion();
  const navigate = useNavigate();
  const [prefs, setPrefs] = useState(loadPrefs);
  const filters = { ...DEFAULT_FILTERS, ...prefs.filters };
  const view = prefs.view;
  const [showFilters, setShowFilters] = useState(false);
  const [pending, setPending] = useState(() => new Map()); // bookId -> decision being saved
  const [history, setHistory] = useState([]); // undo stack of { book, decision }
  const [front, setFront] = useState(null); // a card returned by undo goes back on top
  const [notice, setNotice] = useState('');
  const topCard = useRef(null);
  const ranks = useRef(new Map());
  const explore = useRef(new Set());
  const ranksFor = useRef('');
  const lastTop = useRef(null);
  const tour = useTour();
  const interests = getPreferences();

  useEffect(() => { try { localStorage.setItem(FILTER_KEY, JSON.stringify(prefs)); } catch { /* ignore */ } }, [prefs]);
  const setFilters = changes => setPrefs(current => ({ ...current, filters: { ...DEFAULT_FILTERS, ...current.filters, ...changes } }));
  const setView = value => setPrefs(current => ({ ...current, view: value }));

  // Everything nearby that this reader may see (visibility, blocking, groups and
  // availability are enforced by getNearbyBooks and the database policies).
  const nearby = useMemo(() => getNearbyBooks(user.lat, user.lng, filters.radius).filter(book => book.ownerId !== user.id), [user, filters.radius, dataVersion]); // eslint-disable-line react-hooks/exhaustive-deps
  const distances = useMemo(() => new Map(nearby.map(book => [book.id, distanceKm(user.lat, user.lng, book.lat, book.lng)])), [nearby, user.lat, user.lng]);
  const pool = nearby.filter(book => (filters.genre === 'all' || book.genre === filters.genre)
    && (filters.condition === 'any' || book.condition === filters.condition)
    && (filters.mode === 'any' || book.exchangeMode === filters.mode)
    && (!filters.groupId || book.groupId === filters.groupId));
  const decisions = getDecisions();
  const decided = new Map(decisions.map(item => [item.bookId, item.decision]));
  const wishes = getMyWishes(user.id);
  const wishlistIds = new Set(pool.filter(book => wishes.some(wish => matchWish(wish, book))).map(book => book.id));
  const passedCount = decisions.filter(item => item.decision === 'passed').length;

  // Stable deck order: rank books when first seen so refreshes don't reshuffle the deck.
  // Changing your interests starts a fresh order.
  const interestKey = JSON.stringify(interests || null);
  if (ranksFor.current !== interestKey) { ranks.current = new Map(); explore.current = new Set(); ranksFor.current = interestKey; }
  const undecided = pool.filter(book => !decided.has(book.id) && !pending.has(book.id));
  const unseen = undecided.filter(book => !ranks.current.has(book.id));
  if (unseen.length) {
    const affinity = new Map();
    decisions.filter(item => item.decision === 'saved').forEach(item => { const genre = item.snapshot?.genre; if (genre) affinity.set(genre, (affinity.get(genre) || 0) + 1); });
    let next = ranks.current.size;
    const ordered = rankBooks(unseen, { wishlistIds, genreAffinity: affinity, distances, preferences: interests });
    ordered.forEach(book => ranks.current.set(book.id, next++));
    ordered.explore.forEach(id => explore.current.add(id));
  }
  const deck = undecided.sort((a, b) => (a.id === front ? -1 : b.id === front ? 1 : ranks.current.get(a.id) - ranks.current.get(b.id)));
  const top = deck[0];
  const coverage = interestCoverage(pool, interests);
  const cardReason = book => (wishlistIds.has(book.id) ? null : interestReason(book, interests) ? 'interest' : explore.current.has(book.id) ? 'explore' : null);

  // The guided tour shows the swipe deck.
  const tourStep = tour?.stepId;
  useEffect(() => { if ((tourStep === 'discover' || tourStep === 'decide') && view !== 'swipe') setView('swipe'); }, [tourStep, view]);

  // If the card someone was looking at disappears (taken, removed, owner blocked), say so.
  useEffect(() => {
    const previous = lastTop.current;
    if (previous && previous !== top?.id && !decided.has(previous) && !pending.has(previous) && !pool.some(book => book.id === previous)) {
      setNotice('That listing is no longer available, so we moved on to the next book.');
    }
    lastTop.current = top?.id || null;
  }); // eslint-disable-line react-hooks/exhaustive-deps

  const openDetails = book => { recordListingSelected(book, { groupId: filters.groupId }); navigate(`/book/${book.id}`, { state: { from: 'discover' } }); };

  // Decisions are optimistic: the card leaves at once and goes on the undo stack while the
  // save is in flight. Undo waits for that save, so a quick U never gets lost.
  const inFlight = useRef(new Map());
  async function decide(book, decision) {
    setNotice('');
    setFront(current => (current === book.id ? null : current));
    setPending(current => new Map(current).set(book.id, decision));
    const entry = { book, decision };
    setHistory(list => [...list.filter(item => item.book.id !== book.id).slice(-19), entry]);
    const saving = decideBook(book.id, decision);
    inFlight.current.set(book.id, saving);
    try {
      await saving;
      if (decision === 'saved') notifyToast({ message: `Saved “${book.title}” to your shelf.`, action: { label: 'Undo', run: () => undoLast(entry) } });
      else notifyToast({ message: `Passed on “${book.title}”.`, tone: 'pass', duration: 2400, action: { label: 'Undo', run: () => undoLast(entry) } });
    } catch (error) {
      setHistory(list => list.filter(item => item !== entry));
      const message = friendlyError(error);
      if (/no longer available/i.test(message)) setNotice('That listing was just taken or removed.');
      else { setFront(book.id); reportError(new Error(`${message} The book is back on top so you can try again.`)); }
    } finally {
      inFlight.current.delete(book.id);
      setPending(current => { const copy = new Map(current); copy.delete(book.id); return copy; });
    }
  }
  async function undoLast(entry = history[history.length - 1]) {
    if (!entry) return;
    setHistory(list => list.filter(item => item !== entry));
    try {
      const saving = inFlight.current.get(entry.book.id);
      if (saving) await saving.catch(() => {});
      await clearDecision(entry.book.id);
      setFront(entry.book.id);
      setView('swipe');
    } catch (error) { setHistory(list => [...list, entry]); reportError(error); }
  }
  async function revisitPassed() {
    try { await clearPassed(); setHistory(list => list.filter(item => item.decision !== 'passed')); notifyToast({ message: 'Passed books are back in your deck.' }); }
    catch (error) { reportError(error); }
  }

  // Keyboard: ← pass, → save, Enter/↑ details, Backspace or U to undo.
  useEffect(() => {
    if (view !== 'swipe') return undefined;
    const onKey = event => {
      if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) return;
      if (event.target.closest?.('input, textarea, select, [role="dialog"], [contenteditable="true"]')) return;
      if (document.querySelector('[role="dialog"]')) return;
      if (event.key === 'ArrowRight' && top) { event.preventDefault(); topCard.current?.swipe('saved'); }
      else if (event.key === 'ArrowLeft' && top) { event.preventDefault(); topCard.current?.swipe('passed'); }
      else if ((event.key === 'Enter' && event.target === document.body) || event.key === 'ArrowUp') { if (top) { event.preventDefault(); openDetails(top); } }
      else if (event.key === 'Backspace' || event.key.toLowerCase() === 'u') { if (history.length) { event.preventDefault(); undoLast(); } }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const activeFilters = ['genre', 'condition', 'mode', 'groupId'].filter(key => filters[key] !== DEFAULT_FILTERS[key]).length + (filters.radius !== DEFAULT_FILTERS.radius ? 1 : 0);
  const groups = getJoinedGroups();

  return <div className="flex-1 min-h-0 flex flex-col">
    {/* Toolbar */}
    <div className="shrink-0 px-4 md:px-8 pt-3 md:pt-6 pb-2 flex items-center gap-2 flex-wrap">
      <div className="mr-auto min-w-0">
        <h1 className="display text-2xl md:text-3xl font-semibold text-ink-900 leading-tight">Discover</h1>
        <p className="text-sm text-paper-600 truncate">{pool.length} book{pool.length === 1 ? '' : 's'} within {filters.radius} km{user.neighborhood ? ` of ${user.neighborhood}` : ''}</p>
      </div>
      <div className="segmented" role="group" aria-label="Discover view">
        {[['swipe', 'Swipe', Layers], ['grid', 'Grid', LayoutGrid], ['map', 'Map', MapIcon]].map(([value, label, Icon]) => <button key={value} aria-pressed={view === value} onClick={() => setView(value)} className="inline-flex items-center gap-1.5"><Icon className="w-4 h-4" /><span className="hidden sm:inline">{label}</span><span className="sr-only sm:hidden">{label}</span></button>)}
      </div>
      <button className="chip relative" onClick={() => setShowFilters(true)} aria-label={`Filters${activeFilters ? `, ${activeFilters} active` : ''}`}><SlidersHorizontal className="w-4 h-4" /><span className="hidden sm:inline">Filters</span>{activeFilters > 0 && <span className="absolute -top-1 -right-1 w-5 h-5 rounded-full bg-forest-700 text-ivory text-[11px] grid place-items-center">{activeFilters}</span>}</button>
    </div>

    <IntroInvite />
    {coverage.active && coverage.total > 0 && (coverage.broadened || coverage.matches === 0) && filters.genre === 'all' && <p className="shrink-0 mx-4 md:mx-8 mb-2 hint flex items-start gap-1.5" role="note">
      <Sparkles className="w-4 h-4 shrink-0 mt-0.5 text-clay-500" />
      <span>{coverage.matches === 0
        ? `None of the books nearby match your interests yet, so you’re seeing everything nearby. Matches will come first as neighbors list them.`
        : `Only ${coverage.matches} nearby book${coverage.matches === 1 ? ' matches' : 's match'} your interests, so we’ve added other genres to keep your deck full.`}
        {' '}<Link className="link" to="/onboarding?edit=1&next=%2F">Edit Interests</Link></span>
    </p>}
    {notice && <p role="status" className="shrink-0 mx-4 md:mx-8 mb-2 alert-info flex items-center gap-2"><span className="flex-1">{notice}</span><button aria-label="Dismiss" onClick={() => setNotice('')}><X className="w-4 h-4" /></button></p>}

    {view === 'swipe' && <section className="flex-1 min-h-0 flex flex-col items-center px-4 pb-3 md:pb-6" aria-label="Book discovery deck" aria-describedby="deck-help">
      <p id="deck-help" className="sr-only">Swipe right or press the right arrow key to save a book. Swipe left or press the left arrow key to pass. Press the up arrow to open details, and U to undo.</p>
      {top ? <>
        <div className="relative w-full max-w-[26rem] flex-1 min-h-[22rem] max-h-[40rem]" data-tour="deck-card">
          {deck[1] && <div className="deck-under absolute inset-0 rounded-[1.75rem] overflow-hidden scale-[0.95] translate-y-3 opacity-80 bg-ink-800 shadow-soft" aria-hidden="true" />}
          <SwipeCard key={top.id} ref={topCard} book={top} distance={distances.get(top.id)} wishlistMatch={wishlistIds.has(top.id)} reason={cardReason(top)} onOpen={openDetails} onDecide={decision => decide(top, decision)} />
        </div>
        <div className="shrink-0 w-full max-w-[26rem] grid grid-cols-4 items-end gap-2 pt-4" role="group" aria-label="Decide on this book" data-tour="deck-actions">
          <DeckButton label="Undo" onClick={() => undoLast()} disabled={!history.length} small><Undo2 className="w-5 h-5" /></DeckButton>
          <DeckButton label="Pass" onClick={() => topCard.current?.swipe('passed')}><X className="w-8 h-8" /></DeckButton>
          <DeckButton label="Save" tone="save" onClick={() => topCard.current?.swipe('saved')}><Heart className="w-7 h-7" /></DeckButton>
          <DeckButton label="Details" onClick={() => openDetails(top)} small><Info className="w-5 h-5" /></DeckButton>
        </div>
        <p className="hidden md:block text-xs text-paper-500 mt-3">Tip: use ← and → to decide, ↑ for details, U to undo.</p>
      </> : <DeckEmpty nearby={nearby.length} pool={pool.length} filtered={activeFilters > 0} passedCount={passedCount} radius={filters.radius} canUndo={history.length > 0}
        onUndo={() => undoLast()} onRevisit={revisitPassed} onWiden={() => setFilters({ radius: Math.min(25, filters.radius + 10) })} onClear={() => setPrefs(current => ({ ...current, filters: { ...DEFAULT_FILTERS } }))} onGrid={() => setView('grid')} />}
    </section>}

    {view === 'grid' && <div className="flex-1 min-h-0 overflow-y-auto px-4 md:px-8 pb-8">
      {pool.length ? <ul className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-x-4 gap-y-6 pt-2">
        {[...pool].sort((a, b) => Boolean(interestReason(b, interests)) - Boolean(interestReason(a, interests)) || (distances.get(a.id) ?? 0) - (distances.get(b.id) ?? 0)).map(book => <li key={book.id}><BookTile book={book} distance={distances.get(book.id)} saved={decided.get(book.id) === 'saved'} onOpen={item => recordListingSelected(item, { groupId: filters.groupId })} /></li>)}
      </ul> : <DeckEmpty nearby={nearby.length} pool={0} filtered={activeFilters > 0} passedCount={0} radius={filters.radius} onWiden={() => setFilters({ radius: Math.min(25, filters.radius + 10) })} onClear={() => setPrefs(current => ({ ...current, filters: { ...DEFAULT_FILTERS } }))} />}
    </div>}

    {view === 'map' && <div className="flex-1 min-h-0 overflow-y-auto px-4 md:px-8 pb-8">
      <Suspense fallback={<div className="neighborhood-map skeleton" role="status" aria-label="Loading map" />}>
        <NeighborhoodMap user={user} books={pool} radius={filters.radius} onOpen={book => recordListingSelected(book, { groupId: filters.groupId })} />
      </Suspense>
    </div>}

    {showFilters && <Sheet title="Filters" onClose={() => setShowFilters(false)} footer={<div className="flex gap-2"><button className="btn-ghost flex-1" onClick={() => setPrefs(current => ({ ...current, filters: { ...DEFAULT_FILTERS } }))}>Reset</button><button className="btn-primary flex-1" onClick={() => setShowFilters(false)}>Show {pool.length} Book{pool.length === 1 ? '' : 's'}</button></div>}>
      <div className="space-y-6">
        <fieldset><legend className="label">Distance · Within {filters.radius} km</legend><input type="range" min="1" max="25" value={filters.radius} onChange={e => setFilters({ radius: Number(e.target.value) })} className="w-full accent-forest-700" aria-label="Maximum distance in kilometers" /></fieldset>
        <fieldset><legend className="label">Offer</legend><div className="flex flex-wrap gap-2">{[['any', 'Any'], ['sale', 'For Sale'], ['exchange', 'Swap']].map(([value, label]) => <button key={value} className="chip" aria-pressed={filters.mode === value} onClick={() => setFilters({ mode: value })}>{label}</button>)}</div></fieldset>
        <fieldset><legend className="label">Genre</legend><div className="flex flex-wrap gap-2"><button className="chip" aria-pressed={filters.genre === 'all'} onClick={() => setFilters({ genre: 'all' })}>All</button>{GENRES.map(genre => <button key={genre.id} className="chip" aria-pressed={filters.genre === genre.id} onClick={() => setFilters({ genre: genre.id })}>{genre.label}</button>)}</div></fieldset>
        <fieldset><legend className="label">Condition</legend><div className="flex flex-wrap gap-2">{['any', 'Like new', 'Good', 'Worn'].map(value => <button key={value} className="chip" aria-pressed={filters.condition === value} onClick={() => setFilters({ condition: value })}>{value === 'any' ? 'Any' : conditionLabel(value)}</button>)}</div></fieldset>
        {groups.length > 0 && <label className="block"><span className="label">Group</span><select className="input" value={filters.groupId} onChange={e => setFilters({ groupId: e.target.value })}><option value="">Everyone Nearby</option>{groups.map(group => <option key={group.id} value={group.id}>{group.name}</option>)}</select></label>}
      </div>
    </Sheet>}
  </div>;
}

// Existing readers (and anyone who put it off) are invited once to personalize BookSwap.
// It never blocks the page: "Not Now" hides it, and Settings keeps both options.
let invitedThisSession = false;
function IntroInvite() {
  const navigate = useNavigate();
  const tour = useTour();
  const [hidden, setHidden] = useState(false);
  const progress = getOnboarding();
  const eligible = !progress.questionnaire && !progress.tour && (!progress.introOfferedAt || invitedThisSession);
  useEffect(() => {
    if (!eligible || progress.introOfferedAt || invitedThisSession) return;
    invitedThisSession = true;
    saveOnboarding({ introOffered: true }).catch(() => {});
  }, [eligible, progress.introOfferedAt]);
  if (!eligible || hidden || tour?.active) return null;
  return <section className="shrink-0 mx-4 md:mx-8 mb-3 panel p-4 flex flex-wrap items-center gap-3" aria-label="Personalize BookSwap">
    <span className="w-10 h-10 rounded-full bg-clay-50 text-clay-600 grid place-items-center shrink-0"><Compass className="w-5 h-5" /></span>
    <div className="flex-1 min-w-[12rem]">
      <p className="font-semibold text-ink-900">Personalize Your Discovery</p>
      <p className="text-sm text-ink-600">Answer three quick questions and take a short tour. It takes about a minute.</p>
    </div>
    <div className="flex gap-2">
      <button className="btn-ghost text-sm" onClick={() => setHidden(true)}>Not Now</button>
      <button className="btn-primary text-sm" onClick={() => navigate('/onboarding?next=%2F')}>Get Started</button>
    </div>
  </section>;
}

function DeckButton({ label, onClick, disabled, small, tone, children }) {
  return <div className="flex flex-col items-center gap-1.5">
    <button type="button" aria-label={label} onClick={onClick} disabled={disabled}
      className={`grid place-items-center rounded-full border transition active:scale-95 disabled:opacity-35 disabled:active:scale-100 shadow-soft ${small ? 'w-12 h-12' : 'w-16 h-16'} ${tone === 'save' ? 'bg-clay-500 border-clay-500 text-white hover:bg-clay-600' : 'bg-white border-paper-200 text-ink-700 hover:border-paper-300'}`}>
      {children}
    </button>
    <span className="text-xs font-medium text-paper-600" aria-hidden="true">{label}</span>
  </div>;
}

function DeckEmpty({ nearby, pool, filtered, passedCount, radius, canUndo, onUndo, onRevisit, onWiden, onClear, onGrid }) {
  const caughtUp = pool > 0;
  return <div className="flex-1 grid place-items-center w-full">
    <div className="max-w-sm text-center space-y-4 py-10" data-tour="deck-empty">
      <span className="inline-grid place-items-center w-16 h-16 rounded-full bg-paper-100 text-forest-700"><BookHeart className="w-8 h-8" /></span>
      <h2 className="display text-2xl font-semibold text-ink-900">{caughtUp ? 'You’re All Caught Up' : filtered ? 'No Books Match These Filters' : nearby ? 'Nothing New Nearby' : 'No Books Listed Nearby Yet'}</h2>
      <p className="text-ink-600">{caughtUp ? 'You’ve seen every book that matches. New listings will appear here as neighbors post them.' : filtered ? 'Try fewer filters or a wider distance.' : `Be the first to list a book within ${radius} km, or add titles to your wishlist.`}</p>
      <div className="flex flex-col gap-2">
        {passedCount > 0 && onRevisit && <button className="btn-primary" onClick={onRevisit}><RotateCcw className="w-4 h-4" />Revisit {passedCount} Passed Book{passedCount === 1 ? '' : 's'}</button>}
        {canUndo && <button className="btn-secondary" onClick={onUndo}><Undo2 className="w-4 h-4" />Undo Last Decision</button>}
        {filtered && <button className="btn-secondary" onClick={onClear}>Clear Filters</button>}
        {radius < 25 && <button className="btn-secondary" onClick={onWiden}>Look Further Away</button>}
        {caughtUp && onGrid && <button className="btn-ghost" onClick={onGrid}>Browse Everything as a Grid</button>}
        <div className="flex gap-2 justify-center pt-1"><Link className="btn-ghost text-sm" to="/post"><Plus className="w-4 h-4" />List a Book</Link><Link className="btn-ghost text-sm" to="/shelves?tab=wishlist">Add to Wishlist</Link></div>
      </div>
    </div>
  </div>;
}
