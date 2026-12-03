import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Heart, X, Undo2, Info, SlidersHorizontal, LayoutGrid, Layers, Map as MapIcon, RotateCcw, BookHeart, Plus } from 'lucide-react';
import SwipeCard from '../components/SwipeCard';
import { BookTile } from '../components/BookCard';
import Sheet from '../components/Sheet';
import { useViewer } from '../lib/viewer';
import { useStoreVersion, reportError, notifyToast, friendlyError } from '../lib/cloud';
import { getNearbyBooks, distanceKm, seedDemoData, GENRES, getDecisions, decideBook, clearDecision, clearPassed, getMyWishes, getJoinedGroups } from '../store';
import { matchWish } from '../lib/community';
import { rankBooks } from '../lib/swipe';
import { recordListingSelected } from '../lib/trackedActions';

const NeighborhoodMap = lazy(() => import('../components/NeighborhoodMap'));
const DEFAULT_FILTERS = { genre: 'all', radius: 5, condition: 'any', mode: 'any', groupId: '', samples: false };
const FILTER_KEY = 'ctrl-us-discover';

function loadPrefs() {
  try { return { view: 'swipe', ...JSON.parse(localStorage.getItem(FILTER_KEY) || '{}') }; } catch { return { view: 'swipe' }; }
}

export default function Discover({ user }) {
  const dataVersion = useStoreVersion();
  const viewer = useViewer();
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
  const lastTop = useRef(null);
  const previewOnly = viewer.isGuest; // guests only ever see sample books

  useEffect(() => { try { localStorage.setItem(FILTER_KEY, JSON.stringify(prefs)); } catch { /* ignore */ } }, [prefs]);
  useEffect(() => { if (viewer.isGuest) seedDemoData(user.lat, user.lng); }, [viewer.isGuest, user.lat, user.lng]);
  const setFilters = changes => setPrefs(current => ({ ...current, filters: { ...DEFAULT_FILTERS, ...current.filters, ...changes } }));
  const setView = value => setPrefs(current => ({ ...current, view: value }));

  // Everything nearby that this reader may see (visibility, blocking, groups and
  // availability are enforced by getNearbyBooks and the database policies).
  const nearby = useMemo(() => getNearbyBooks(user.lat, user.lng, filters.radius).filter(book => book.ownerId !== user.id), [user, filters.radius, dataVersion]); // eslint-disable-line react-hooks/exhaustive-deps
  const samplesAvailable = !previewOnly && nearby.some(book => book.isDemo);
  const showSamples = previewOnly || filters.samples;
  const distances = useMemo(() => new Map(nearby.map(book => [book.id, distanceKm(user.lat, user.lng, book.lat, book.lng)])), [nearby, user.lat, user.lng]);
  const pool = nearby.filter(book => (showSamples ? (previewOnly ? book.isDemo : true) : !book.isDemo)
    && (filters.genre === 'all' || book.genre === filters.genre)
    && (filters.condition === 'any' || book.condition === filters.condition)
    && (filters.mode === 'any' || book.exchangeMode === filters.mode)
    && (!filters.groupId || book.groupId === filters.groupId));
  const decisions = getDecisions();
  const decided = new Map(decisions.map(item => [item.bookId, item.decision]));
  const wishes = getMyWishes(user.id);
  const wishlistIds = new Set(pool.filter(book => wishes.some(wish => matchWish(wish, book))).map(book => book.id));
  const passedCount = decisions.filter(item => item.decision === 'passed').length;

  // Stable deck order: rank books when first seen so refreshes don't reshuffle the deck.
  const undecided = pool.filter(book => !decided.has(book.id) && !pending.has(book.id));
  const unseen = undecided.filter(book => !ranks.current.has(book.id));
  if (unseen.length) {
    const affinity = new Map();
    decisions.filter(item => item.decision === 'saved').forEach(item => { const genre = item.snapshot?.genre; if (genre) affinity.set(genre, (affinity.get(genre) || 0) + 1); });
    let next = ranks.current.size;
    rankBooks(unseen, { wishlistIds, genreAffinity: affinity, distances }).forEach(book => ranks.current.set(book.id, next++));
  }
  const deck = undecided.sort((a, b) => (a.id === front ? -1 : b.id === front ? 1 : ranks.current.get(a.id) - ranks.current.get(b.id)));
  const top = deck[0];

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
  const groups = viewer.isGuest ? [] : getJoinedGroups();

  return <div className="flex-1 min-h-0 flex flex-col">
    {/* Toolbar */}
    <div className="shrink-0 px-4 md:px-8 pt-3 md:pt-6 pb-2 flex items-center gap-2 flex-wrap">
      <div className="mr-auto min-w-0">
        <h1 className="display text-2xl md:text-3xl font-semibold text-ink-900 leading-tight">Discover</h1>
        <p className="text-sm text-paper-600 truncate">{pool.length} {previewOnly ? 'sample ' : ''}book{pool.length === 1 ? '' : 's'} within {filters.radius} km{user.neighborhood ? ` of ${user.neighborhood}` : ''}</p>
      </div>
      <div className="segmented" role="group" aria-label="Discover view">
        {[['swipe', 'Swipe', Layers], ['grid', 'Grid', LayoutGrid], ['map', 'Map', MapIcon]].map(([value, label, Icon]) => <button key={value} aria-pressed={view === value} onClick={() => setView(value)} className="inline-flex items-center gap-1.5"><Icon className="w-4 h-4" /><span className="hidden sm:inline">{label}</span><span className="sr-only sm:hidden">{label}</span></button>)}
      </div>
      <button className="chip relative" onClick={() => setShowFilters(true)} aria-label={`Filters${activeFilters ? `, ${activeFilters} active` : ''}`}><SlidersHorizontal className="w-4 h-4" /><span className="hidden sm:inline">Filters</span>{activeFilters > 0 && <span className="absolute -top-1 -right-1 w-5 h-5 rounded-full bg-forest-700 text-ivory text-[11px] grid place-items-center">{activeFilters}</span>}</button>
    </div>

    {previewOnly && <div className="shrink-0 mx-4 md:mx-8 mb-2 alert-preview flex flex-wrap items-center gap-x-3 gap-y-1">
      <span className="flex-1 min-w-[12rem]"><strong>Preview with sample books.</strong> These listings are fictional{viewer.cloud ? '. Sign up to see real books from neighbors.' : ' and stay in this browser.'}</span>
      {viewer.cloud && <Link to="/auth?mode=signup&next=%2F" className="btn-primary text-sm px-4 py-1.5">Sign up</Link>}
    </div>}
    {notice && <p role="status" className="shrink-0 mx-4 md:mx-8 mb-2 alert-info flex items-center gap-2"><span className="flex-1">{notice}</span><button aria-label="Dismiss" onClick={() => setNotice('')}><X className="w-4 h-4" /></button></p>}

    {view === 'swipe' && <section className="flex-1 min-h-0 flex flex-col items-center px-4 pb-3 md:pb-6" aria-label="Book discovery deck" aria-describedby="deck-help">
      <p id="deck-help" className="sr-only">Swipe right or press the right arrow key to save a book. Swipe left or press the left arrow key to pass. Press the up arrow to open details, and U to undo.</p>
      {top ? <>
        <div className="relative w-full max-w-[26rem] flex-1 min-h-[22rem] max-h-[40rem]">
          {deck[1] && <div className="deck-under absolute inset-0 rounded-[1.75rem] overflow-hidden scale-[0.95] translate-y-3 opacity-80 bg-ink-800 shadow-soft" aria-hidden="true" />}
          <SwipeCard key={top.id} ref={topCard} book={top} distance={distances.get(top.id)} wishlistMatch={wishlistIds.has(top.id)} onOpen={openDetails} onDecide={decision => decide(top, decision)} />
        </div>
        <div className="shrink-0 w-full max-w-[26rem] grid grid-cols-4 items-end gap-2 pt-4" role="group" aria-label="Decide on this book">
          <DeckButton label="Undo" onClick={() => undoLast()} disabled={!history.length} small><Undo2 className="w-5 h-5" /></DeckButton>
          <DeckButton label="Pass" onClick={() => topCard.current?.swipe('passed')}><X className="w-8 h-8" /></DeckButton>
          <DeckButton label="Save" tone="save" onClick={() => topCard.current?.swipe('saved')}><Heart className="w-7 h-7" /></DeckButton>
          <DeckButton label="Details" onClick={() => openDetails(top)} small><Info className="w-5 h-5" /></DeckButton>
        </div>
        <p className="hidden md:block text-xs text-paper-500 mt-3">Tip: use ← and → to decide, ↑ for details, U to undo.</p>
      </> : <DeckEmpty nearby={nearby.length} pool={pool.length} filtered={activeFilters > 0} passedCount={passedCount} radius={filters.radius} canUndo={history.length > 0}
        onUndo={() => undoLast()} onRevisit={revisitPassed} onWiden={() => setFilters({ radius: Math.min(25, filters.radius + 10) })} onClear={() => setPrefs(current => ({ ...current, filters: { ...DEFAULT_FILTERS, samples: current.filters?.samples } }))} onGrid={() => setView('grid')} />}
    </section>}

    {view === 'grid' && <div className="flex-1 min-h-0 overflow-y-auto px-4 md:px-8 pb-8">
      {pool.length ? <ul className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-x-4 gap-y-6 pt-2">
        {[...pool].sort((a, b) => (distances.get(a.id) ?? 0) - (distances.get(b.id) ?? 0)).map(book => <li key={book.id}><BookTile book={book} distance={distances.get(book.id)} saved={decided.get(book.id) === 'saved'} onOpen={item => recordListingSelected(item, { groupId: filters.groupId })} /></li>)}
      </ul> : <DeckEmpty nearby={nearby.length} pool={0} filtered={activeFilters > 0} passedCount={0} radius={filters.radius} onWiden={() => setFilters({ radius: Math.min(25, filters.radius + 10) })} onClear={() => setPrefs(current => ({ ...current, filters: { ...DEFAULT_FILTERS, samples: current.filters?.samples } }))} />}
    </div>}

    {view === 'map' && <div className="flex-1 min-h-0 overflow-y-auto px-4 md:px-8 pb-8">
      <Suspense fallback={<div className="neighborhood-map skeleton" role="status" aria-label="Loading map" />}>
        <NeighborhoodMap user={user} books={pool} radius={filters.radius} onOpen={book => recordListingSelected(book, { groupId: filters.groupId })} />
      </Suspense>
    </div>}

    {showFilters && <Sheet title="Filters" onClose={() => setShowFilters(false)} footer={<div className="flex gap-2"><button className="btn-ghost flex-1" onClick={() => setPrefs(current => ({ ...current, filters: { ...DEFAULT_FILTERS, samples: current.filters?.samples } }))}>Reset</button><button className="btn-primary flex-1" onClick={() => setShowFilters(false)}>Show {pool.length} book{pool.length === 1 ? '' : 's'}</button></div>}>
      <div className="space-y-6">
        <fieldset><legend className="label">Distance · within {filters.radius} km</legend><input type="range" min="1" max="25" value={filters.radius} onChange={e => setFilters({ radius: Number(e.target.value) })} className="w-full accent-forest-700" aria-label="Maximum distance in kilometers" /></fieldset>
        <fieldset><legend className="label">Offer</legend><div className="flex flex-wrap gap-2">{[['any', 'Any'], ['sale', 'For sale'], ['exchange', 'Swap']].map(([value, label]) => <button key={value} className="chip" aria-pressed={filters.mode === value} onClick={() => setFilters({ mode: value })}>{label}</button>)}</div></fieldset>
        <fieldset><legend className="label">Genre</legend><div className="flex flex-wrap gap-2"><button className="chip" aria-pressed={filters.genre === 'all'} onClick={() => setFilters({ genre: 'all' })}>All</button>{GENRES.map(genre => <button key={genre.id} className="chip" aria-pressed={filters.genre === genre.id} onClick={() => setFilters({ genre: genre.id })}>{genre.label}</button>)}</div></fieldset>
        <fieldset><legend className="label">Condition</legend><div className="flex flex-wrap gap-2">{['any', 'Like new', 'Good', 'Worn'].map(value => <button key={value} className="chip" aria-pressed={filters.condition === value} onClick={() => setFilters({ condition: value })}>{value === 'any' ? 'Any' : value}</button>)}</div></fieldset>
        {groups.length > 0 && <label className="block"><span className="label">Group</span><select className="input" value={filters.groupId} onChange={e => setFilters({ groupId: e.target.value })}><option value="">Everyone nearby</option>{groups.map(group => <option key={group.id} value={group.id}>{group.name}</option>)}</select></label>}
        {samplesAvailable && <label className="flex items-start gap-3 rounded-xl border border-paper-200 p-3.5"><input type="checkbox" className="mt-1 accent-forest-700" checked={filters.samples} onChange={e => setFilters({ samples: e.target.checked })} /><span className="text-sm"><span className="font-medium text-ink-800">Include sample listings</span><span className="block text-paper-600">Fictional books from the school preview, clearly labeled. They can’t be requested.</span></span></label>}
      </div>
    </Sheet>}
  </div>;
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
    <div className="max-w-sm text-center space-y-4 py-10">
      <span className="inline-grid place-items-center w-16 h-16 rounded-full bg-paper-100 text-forest-700"><BookHeart className="w-8 h-8" /></span>
      <h2 className="display text-2xl font-semibold text-ink-900">{caughtUp ? 'You’re all caught up' : filtered ? 'No books match these filters' : nearby ? 'Nothing new nearby' : 'No books listed nearby yet'}</h2>
      <p className="text-ink-600">{caughtUp ? 'You’ve seen every book that matches. New listings will appear here as neighbors post them.' : filtered ? 'Try fewer filters or a wider distance.' : `Be the first to list a book within ${radius} km, or add titles to your wishlist.`}</p>
      <div className="flex flex-col gap-2">
        {passedCount > 0 && onRevisit && <button className="btn-primary" onClick={onRevisit}><RotateCcw className="w-4 h-4" />Revisit {passedCount} passed book{passedCount === 1 ? '' : 's'}</button>}
        {canUndo && <button className="btn-secondary" onClick={onUndo}><Undo2 className="w-4 h-4" />Undo last decision</button>}
        {filtered && <button className="btn-secondary" onClick={onClear}>Clear filters</button>}
        {radius < 25 && <button className="btn-secondary" onClick={onWiden}>Look further away</button>}
        {caughtUp && onGrid && <button className="btn-ghost" onClick={onGrid}>Browse everything as a grid</button>}
        <div className="flex gap-2 justify-center pt-1"><Link className="btn-ghost text-sm" to="/post"><Plus className="w-4 h-4" />List a book</Link><Link className="btn-ghost text-sm" to="/shelves?tab=wishlist">Add to wishlist</Link></div>
      </div>
    </div>
  </div>;
}
