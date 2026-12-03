import { useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { Search, Library, List as ListIcon, Plus, Heart, Trash2, Pencil, Sparkles, Undo2, X, BookOpen, MoreHorizontal, Eye } from 'lucide-react';
import { CoverImage } from '../components/BookCover';
import Sheet from '../components/Sheet';
import { listingImages } from '../lib/images';
import { useStoreVersion, runAction, notifyToast } from '../lib/cloud';
import { matchWish } from '../lib/community';
import { getBooks, canSeeBook, deleteBook, getRequests, getDecisions, clearDecision, clearPassed, getMyWishes, addWish, removeWish, getNearbyBooks, getReadingEntries, saveReadingEntry, removeReadingEntry, GENRES } from '../store';

const TABS = [['listings', 'My Listings'], ['saved', 'Saved'], ['wishlist', 'Wishlist'], ['reading', 'Reading']];
const READING = { want: 'Want to Read', reading: 'Reading', finished: 'Finished' };
const SORTS = [['recent', 'Recently Added'], ['title', 'Title A–Z'], ['author', 'Author A–Z']];
const VIEW_KEY = 'ctrl-us-shelf-view';

// Your own request comes first; "Requested by Others" only when someone else asked for it.
function requestBadge(book, live, mine) {
  if (!live) return ['No Longer Available', 'muted'];
  if (mine) return mine.status === 'accepted' ? ['Your Request Was Accepted', 'ok'] : ['You Requested This', 'accent'];
  return book.status === 'requested' ? ['Requested by Others', 'accent'] : null;
}

export default function Shelves({ user }) {
  useStoreVersion();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const tab = TABS.some(([id]) => id === params.get('tab')) ? params.get('tab') : 'listings';
  const [view, setViewState] = useState(() => localStorage.getItem(VIEW_KEY) || 'shelf');
  const setView = value => { setViewState(value); try { localStorage.setItem(VIEW_KEY, value); } catch { /* ignore */ } };
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState('recent');
  const [filter, setFilter] = useState('all');
  const [menu, setMenu] = useState(null);
  const [wishForm, setWishForm] = useState(false);
  const [readingForm, setReadingForm] = useState(null);
  const setTab = id => { setParams({ tab: id }, { replace: true }); setFilter('all'); setQuery(''); };

  const books = getBooks();
  const nearby = useMemo(() => getNearbyBooks(user.lat, user.lng, 10).filter(book => book.ownerId !== user.id), [user, books]); // eslint-disable-line react-hooks/exhaustive-deps
  const requests = getRequests();

  // Normalize every shelf into the same item shape.
  const items = useMemo(() => {
    if (tab === 'listings') return books.filter(book => book.ownerId === user.id).map(book => {
      const pending = requests.filter(request => request.bookId === book.id && request.status === 'pending').length;
      const state = book.status === 'gone' ? 'completed' : 'active';
      return { key: book.id, title: book.title, author: book.author, src: listingImages(book).lead?.src, added: book.createdAt, state,
        badge: book.status === 'gone' ? ['Handed Off', 'muted'] : pending ? [`${pending} Request${pending === 1 ? '' : 's'}`, 'accent'] : ['Available', 'ok'],
        open: () => navigate(`/book/${book.id}`),
        actions: [['View Listing', Eye, () => navigate(`/book/${book.id}`)], ...(pending ? [['Open Requests', BookOpen, () => navigate('/messages')]] : []),
          ['Remove Listing', Trash2, async () => { if (window.confirm(`Remove “${book.title}”? This can’t be undone.`) && await runAction(async () => { await deleteBook(book.id); return true; })) notifyToast({ message: 'Listing removed.' }); }, 'danger']] };
    });
    if (tab === 'saved') return getDecisions().map(decision => {
      const book = books.find(item => item.id === decision.bookId);
      const live = book && canSeeBook(book) && ['available', 'requested'].includes(book.status);
      const snap = decision.snapshot || {};
      const remove = async () => { if (await runAction(() => clearDecision(decision.bookId))) notifyToast({ message: decision.decision === 'saved' ? 'Removed from saved.' : 'Back in your discovery deck.' }); };
      return { key: decision.bookId, decision: decision.decision, title: book?.title || snap.title || 'Unknown book', author: book?.author || snap.author || '', src: book ? listingImages(book).lead?.src : snap.cover, added: decision.decidedAt,
        state: live ? 'available' : 'unavailable', badge: requestBadge(book, live, requests.find(request => request.bookId === decision.bookId && request.requesterId === user.id && ['pending', 'accepted'].includes(request.status))),
        dim: !live, open: () => navigate(`/book/${decision.bookId}`),
        actions: decision.decision === 'saved' ? [['View Listing', Eye, () => navigate(`/book/${decision.bookId}`)], ['Remove from Saved', Heart, remove, 'danger']] : [['Return to Deck', Undo2, remove]] };
    });
    if (tab === 'wishlist') return getMyWishes(user.id).map(wish => {
      const matches = nearby.filter(book => matchWish(wish, book));
      return { key: wish.id, title: wish.title, author: wish.author, src: null, added: wish.createdAt, state: matches.length ? 'matched' : 'waiting',
        badge: matches.length ? [`${matches.length} Nearby`, 'accent'] : null, matches,
        open: matches.length === 1 ? () => navigate(`/book/${matches[0].id}`) : () => setMenu({ key: wish.id }),
        actions: [...matches.map(book => [`See “${book.title}” · ${book.ownerName}`, Sparkles, () => navigate(`/book/${book.id}`)]),
          ['Remove from Wishlist', Trash2, () => runAction(() => removeWish(wish.id)), 'danger']] };
    });
    return getReadingEntries().map(entry => ({ key: entry.id, title: entry.title, author: entry.author, src: entry.cover || null, added: entry.updatedAt, state: entry.status,
      badge: [READING[entry.status], entry.status === 'reading' ? 'accent' : entry.status === 'finished' ? 'ok' : 'muted'], progress: entry.total ? entry.pages / entry.total : null, entry,
      open: () => setReadingForm(entry),
      actions: [['Edit Progress', Pencil, () => setReadingForm(entry)], ['Remove from Shelf', Trash2, () => { if (window.confirm(`Remove “${entry.title}” from your reading shelf?`)) runAction(() => removeReadingEntry(entry.id)); }, 'danger']] }));
  }, [tab, books, requests, nearby, user.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const passed = tab === 'saved' ? items.filter(item => item.decision === 'passed') : [];
  const filters = { listings: [['all', 'All'], ['active', 'Active'], ['completed', 'Handed Off']], saved: [['all', 'All'], ['available', 'Available'], ['unavailable', 'Unavailable']], wishlist: [['all', 'All'], ['matched', 'Nearby Matches']], reading: [['all', 'All'], ...Object.entries(READING)] }[tab];
  const q = query.trim().toLowerCase();
  const shown = items.filter(item => (tab !== 'saved' || item.decision === 'saved')
    && (filter === 'all' || item.state === filter)
    && (!q || `${item.title} ${item.author}`.toLowerCase().includes(q)))
    .sort((a, b) => (sort === 'title' ? a.title.localeCompare(b.title) : sort === 'author' ? (a.author || '').localeCompare(b.author || '') : (b.added || 0) - (a.added || 0)));
  const total = tab === 'saved' ? items.length - passed.length : items.length;
  const menuItem = menu && items.find(item => item.key === menu.key);

  return <div className="flex-1 min-h-0 overflow-y-auto">
    <div className="px-4 md:px-8 pt-3 md:pt-6 pb-10 max-w-6xl">
      <h1 className="display text-2xl md:text-3xl font-semibold text-ink-900">Your Shelves</h1>

      <div role="tablist" aria-label="Shelves" data-tour="shelf-tabs" className="mt-4 flex gap-1 overflow-x-auto scrollbar-hide border-b border-paper-200 -mx-4 px-4 md:mx-0 md:px-0">
        {TABS.map(([id, label]) => <button key={id} role="tab" aria-selected={tab === id} onClick={() => setTab(id)} className={`shrink-0 px-3.5 py-2.5 text-sm font-medium border-b-2 -mb-px transition ${tab === id ? 'border-forest-700 text-ink-900' : 'border-transparent text-paper-700 hover:text-ink-800'}`}>{label}</button>)}
      </div>

      <div className="mt-4 flex flex-wrap items-center gap-2">
        <div className="relative flex-1 min-w-[12rem] max-w-sm"><Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-paper-500" aria-hidden="true" /><input type="search" className="input pl-9 py-2" placeholder="Search this shelf" aria-label="Search this shelf" value={query} onChange={event => setQuery(event.target.value)} /></div>
        <select className="input w-auto py-2" aria-label="Sort" value={sort} onChange={event => setSort(event.target.value)}>{SORTS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select>
        <div className="segmented" role="group" aria-label="Layout">
          <button aria-pressed={view === 'shelf'} onClick={() => setView('shelf')}><Library className="w-4 h-4" /><span className="sr-only">Shelf View</span></button>
          <button aria-pressed={view === 'list'} onClick={() => setView('list')}><ListIcon className="w-4 h-4" /><span className="sr-only">List View</span></button>
        </div>
        {tab === 'listings' && <Link to="/post" className="btn-primary py-2 text-sm"><Plus className="w-4 h-4" />List a Book</Link>}
        {tab === 'wishlist' && <button className="btn-primary py-2 text-sm" onClick={() => setWishForm(true)}><Plus className="w-4 h-4" />Add Title</button>}
        {tab === 'reading' && <button className="btn-primary py-2 text-sm" onClick={() => setReadingForm({})}><Plus className="w-4 h-4" />Add Book</button>}
      </div>
      {total > 0 && <div className="mt-3 flex flex-wrap gap-1.5">{filters.map(([value, label]) => <button key={value} className="chip text-sm" aria-pressed={filter === value} onClick={() => setFilter(value)}>{label}</button>)}</div>}

      <div className="mt-6">
        {!total ? <EmptyShelf tab={tab} onAddWish={() => setWishForm(true)} onAddReading={() => setReadingForm({})} />
          : !shown.length ? <p className="text-ink-600 py-10 text-center">Nothing on this shelf matches. <button className="link" onClick={() => { setFilter('all'); setQuery(''); }}>Clear Search and Filters</button></p>
            : view === 'shelf' ? <ShelfView items={shown} onMenu={item => setMenu({ key: item.key })} /> : <ListView items={shown} onMenu={item => setMenu({ key: item.key })} />}
      </div>

      {tab === 'saved' && passed.length > 0 && <details className="mt-10 group">
        <summary className="cursor-pointer list-none flex items-center gap-2 text-ink-800 font-medium">Passed Books · {passed.length}<span className="hint font-normal">tap to review</span></summary>
        <div className="mt-3 space-y-3">
          <button className="btn-secondary text-sm" onClick={async () => { if (await runAction(clearPassed)) notifyToast({ message: 'All passed books are back in your deck.' }); }}><Undo2 className="w-4 h-4" />Return All to Deck</button>
          <ListView items={passed} onMenu={item => setMenu({ key: item.key })} />
        </div>
      </details>}
    </div>

    {menuItem && <Sheet title={menuItem.title} onClose={() => setMenu(null)}>
      <div className="flex gap-4 items-start mb-4">
        <CoverImage src={menuItem.src} title={menuItem.title} author={menuItem.author} compact className={`w-16 h-24 rounded shadow-book shrink-0 ${menuItem.dim ? 'grayscale opacity-70' : ''}`} />
        <div className="min-w-0"><p className="text-ink-700">{menuItem.author}</p>{menuItem.badge && <Badge badge={menuItem.badge} />}{menuItem.dim && <p className="hint mt-2">The owner removed it, it was handed off, or it’s no longer visible to you.</p>}</div>
      </div>
      <ul className="divide-y divide-paper-200">{menuItem.actions.map(([label, Icon, run, tone]) => <li key={label}><button className={`w-full flex items-center gap-3 py-3 text-left ${tone === 'danger' ? 'text-red-700' : 'text-ink-800'}`} onClick={() => { setMenu(null); run(); }}><Icon className="w-4 h-4" />{label}</button></li>)}</ul>
    </Sheet>}
    {wishForm && <WishForm user={user} onClose={() => setWishForm(false)} />}
    {readingForm && <ReadingForm entry={readingForm} onClose={() => setReadingForm(null)} />}
  </div>;
}

function Badge({ badge }) {
  const [label, tone] = badge;
  const styles = { ok: 'bg-forest-50 text-forest-800', accent: 'bg-clay-50 text-clay-800', muted: 'bg-paper-100 text-paper-700' };
  return <span className={`badge ${styles[tone] || styles.muted}`}>{label}</span>;
}

// Covers standing on wooden planks, titles always visible beneath. Each book carries its
// own slice of plank (overlapping the grid gap), so rows read as continuous shelves at
// any column count.
function ShelfView({ items, onMenu }) {
  return <ul className="shelf-wall rounded-2xl px-4 sm:px-6 pt-6 pb-4 grid grid-cols-3 sm:grid-cols-4 md:grid-cols-6 gap-x-4 sm:gap-x-6 gap-y-6 overflow-hidden">
    {items.map(item => <li key={item.key} className="min-w-0 flex flex-col">
      <div className="relative flex-1 flex items-end px-0.5">
        <button type="button" className="shelf-book block w-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-forest-700 rounded" onClick={item.open} aria-label={`${item.title}${item.author ? ` by ${item.author}` : ''}${item.badge ? `, ${item.badge[0]}` : ''}`}>
          <CoverImage src={item.src} title={item.title} author={item.author} compact className={`aspect-[2/3] w-full rounded-[3px] shadow-book ${item.dim ? 'grayscale opacity-60' : ''}`} alt="" />
          {item.progress !== null && item.progress !== undefined && <span className="absolute inset-x-2 bottom-1.5 h-1 rounded-full bg-white/60 overflow-hidden"><span className="block h-full bg-forest-600" style={{ width: `${Math.round(item.progress * 100)}%` }} /></span>}
        </button>
        <button type="button" onClick={() => onMenu(item)} className="absolute -top-2 -right-1 btn-icon w-8 h-8 bg-white shadow-soft text-ink-700" aria-label={`Options for ${item.title}`}><MoreHorizontal className="w-4 h-4" /></button>
      </div>
      <div className="plank -mx-2 sm:-mx-3" aria-hidden="true" />
      <p className="mt-2 text-[13px] font-medium text-ink-900 leading-snug line-clamp-2" aria-hidden="true">{item.title}</p>
      {item.badge && <p className="text-xs text-paper-700 truncate" aria-hidden="true">{item.badge[0]}</p>}
    </li>)}
  </ul>;
}

function ListView({ items, onMenu }) {
  return <ul className="divide-y divide-paper-200 panel overflow-hidden">
    {items.map(item => <li key={item.key} className="flex items-center gap-3.5 p-3">
      <button type="button" onClick={item.open} className="flex items-center gap-3.5 flex-1 min-w-0 text-left">
        <CoverImage src={item.src} title={item.title} author={item.author} compact className={`w-12 h-[4.5rem] rounded shadow-book shrink-0 ${item.dim ? 'grayscale opacity-60' : ''}`} alt="" />
        <span className="min-w-0 flex-1">
          <span className="block font-medium text-ink-900 truncate">{item.title}</span>
          <span className="block text-sm text-paper-700 truncate">{item.author}</span>
          {item.progress !== null && item.progress !== undefined && <span className="block mt-1.5 h-1.5 w-40 max-w-full rounded-full bg-paper-200 overflow-hidden"><span className="block h-full bg-forest-600" style={{ width: `${Math.round(item.progress * 100)}%` }} /></span>}
        </span>
        {item.badge && <span className="hidden sm:inline"><Badge badge={item.badge} /></span>}
      </button>
      <button type="button" onClick={() => onMenu(item)} className="btn-icon" aria-label={`Options for ${item.title}`}><MoreHorizontal className="w-5 h-5" /></button>
    </li>)}
  </ul>;
}

function EmptyShelf({ tab, onAddWish, onAddReading }) {
  const copy = {
    listings: ['No Listings Yet', 'List a book you’re ready to pass on. It takes about a minute.', <Link key="a" to="/post" className="btn-primary"><Plus className="w-4 h-4" />List a Book</Link>],
    saved: ['Nothing Saved Yet', 'Swipe right on a book in Discover, or tap Save on a listing, and it lands here.', <Link key="a" to="/" className="btn-primary"><Heart className="w-4 h-4" />Start Discovering</Link>],
    wishlist: ['Your Wishlist Is Empty', 'Add titles you’re hunting for — even ones nobody has listed yet. We’ll show matches nearby.', <button key="a" className="btn-primary" onClick={onAddWish}><Plus className="w-4 h-4" />Add a Title</button>],
    reading: ['Track What You Read', 'Add the book on your nightstand. Any book counts, listed here or not.', <button key="a" className="btn-primary" onClick={onAddReading}><Plus className="w-4 h-4" />Add a Book</button>],
  }[tab];
  return <div className="shelf-wall rounded-2xl text-center px-6 py-14 space-y-3">
    <h2 className="display text-xl font-semibold text-ink-900">{copy[0]}</h2>
    <p className="text-ink-600 max-w-sm mx-auto">{copy[1]}</p>
    <div className="pt-2">{copy[2]}</div>
  </div>;
}

function WishForm({ user, onClose }) {
  const [title, setTitle] = useState('');
  const [author, setAuthor] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async event => {
    event.preventDefault();
    if (!title.trim() || busy) return;
    setBusy(true);
    const ok = await runAction(async () => { await addWish({ title: title.trim(), author: author.trim(), genre: 'other', userId: user.id, userName: user.name }); return true; });
    setBusy(false);
    if (ok) { notifyToast({ message: `Added “${title.trim()}” to your wishlist.` }); onClose(); }
  };
  return <Sheet title="Add to Wishlist" onClose={onClose}>
    <form className="space-y-4" onSubmit={submit}>
      <label className="block"><span className="label">Title</span><input className="input" required maxLength={160} value={title} onChange={event => setTitle(event.target.value)} /></label>
      <label className="block"><span className="label">Author (optional)</span><input className="input" maxLength={100} value={author} onChange={event => setAuthor(event.target.value)} /></label>
      <p className="hint">We’ll highlight nearby listings with this title in Discover and here.</p>
      <div className="flex gap-2"><button type="button" className="btn-ghost" onClick={onClose}>Cancel</button><button className="btn-primary flex-1" disabled={busy || !title.trim()}>{busy ? 'Saving…' : 'Add to Wishlist'}</button></div>
    </form>
  </Sheet>;
}

function ReadingForm({ entry, onClose }) {
  const [form, setForm] = useState({ title: '', author: '', genre: 'other', status: 'reading', pages: 0, total: 0, note: '', ...entry });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const change = (key, value) => setForm(current => ({ ...current, [key]: value }));
  const submit = async event => {
    event.preventDefault();
    if (busy) return;
    setBusy(true); setError('');
    try { await saveReadingEntry(form); notifyToast({ message: 'Reading shelf updated.' }); onClose(); }
    catch (failure) { setError(failure.message || 'Couldn’t save. Try again.'); }
    finally { setBusy(false); }
  };
  return <Sheet title={entry.id ? 'Update Progress' : 'Add to Reading Shelf'} onClose={onClose}>
    <form className="space-y-4" onSubmit={submit}>
      <label className="block"><span className="label">Title</span><input className="input" required maxLength={160} value={form.title} onChange={event => change('title', event.target.value)} /></label>
      <label className="block"><span className="label">Author</span><input className="input" maxLength={100} value={form.author} onChange={event => change('author', event.target.value)} /></label>
      <fieldset><legend className="label">Status</legend><div className="flex flex-wrap gap-2">{Object.entries(READING).map(([value, label]) => <button type="button" key={value} className="chip" aria-pressed={form.status === value} onClick={() => change('status', value)}>{label}</button>)}</div></fieldset>
      <div className="grid grid-cols-2 gap-3">
        <label className="block"><span className="label">Pages Read</span><input className="input" type="number" min="0" max="100000" value={form.pages} onChange={event => change('pages', event.target.value)} /></label>
        <label className="block"><span className="label">Total Pages</span><input className="input" type="number" min="0" max="100000" value={form.total} onChange={event => change('total', event.target.value)} /></label>
      </div>
      <label className="block"><span className="label">Genre</span><select className="input" value={form.genre} onChange={event => change('genre', event.target.value)}>{GENRES.map(genre => <option key={genre.id} value={genre.id}>{genre.label}</option>)}</select></label>
      <label className="block"><span className="label">Private Note</span><textarea className="input" rows={3} maxLength={500} value={form.note} onChange={event => change('note', event.target.value)} /></label>
      {error && <p role="alert" className="alert-error">{error}</p>}
      <div className="flex gap-2"><button type="button" className="btn-ghost" onClick={onClose}><X className="w-4 h-4" />Cancel</button><button className="btn-primary flex-1" disabled={busy}>{busy ? 'Saving…' : 'Save'}</button></div>
    </form>
  </Sheet>;
}

