import { lazy, Suspense, useState } from 'react';
import { useParams, useNavigate, Link, useLocation } from 'react-router-dom';
import { ArrowLeft, MapPin, CheckCircle2, Trash2, Heart, StickyNote, ShieldAlert, ChevronDown, MessageCircle, BookOpen, Clock } from 'lucide-react';
import PhotoCarousel from '../components/PhotoCarousel';
import { CoverImage } from '../components/BookCover';
import JourneyTimeline from '../components/JourneyTimeline';
import ListingSafety from '../components/ListingSafety';
import { priceLabel, distanceLabel } from '../components/BookCard';
import { useStoreVersion, runAction, notifyToast } from '../lib/cloud';
import { useViewer } from '../lib/viewer';
import { submitRequest } from '../lib/trackedActions';
import { getBooks, distanceKm, getRequests, deleteBook, getUserStats, addStickyNote, communityAction, canSeeBook, GENRES, getDecisions, decideBook, clearDecision } from '../store';

const JourneyMap = lazy(() => import('../components/JourneyMap'));
const CHECK_LABELS = { writing: 'Writing or highlights', coverWear: 'Cover wear', spineWear: 'Creased spine', looseBinding: 'Loose binding', waterDamage: 'Water damage', missingPages: 'Missing pages', odor: 'Strong or musty odor' };
const SOURCE_LABELS = { openlibrary: 'Open Library', googlebooks: 'Google Books' };

export default function BookDetail({ user }) {
  useStoreVersion();
  const viewer = useViewer();
  const { id } = useParams();
  const navigate = useNavigate();
  const location = useLocation();
  const [requesting, setRequesting] = useState(false);
  const [offer, setOffer] = useState('');
  const [stickyText, setStickyText] = useState('');
  const [showSticky, setShowSticky] = useState(false);
  const [saving, setSaving] = useState(false);

  const found = getBooks().find(item => item.id === id);
  const book = found && canSeeBook(found) ? found : null;
  const decision = getDecisions().find(item => item.bookId === id);
  const back = () => (location.key !== 'default' ? navigate(-1) : navigate('/'));

  if (!book) {
    const snap = decision?.snapshot;
    return <div className="flex-1 overflow-y-auto"><div className="max-w-lg mx-auto px-5 py-10 text-center space-y-4">
      {snap?.cover && <CoverImage src={snap.cover} title={snap.title} author={snap.author} className="w-28 h-40 mx-auto rounded-lg shadow-book grayscale opacity-70" />}
      <h1 className="display text-2xl font-semibold text-ink-900">{snap ? `“${snap.title}” is no longer available` : 'This listing isn’t available'}</h1>
      <p className="text-ink-600">{snap ? 'The owner removed it, it was handed off, or it is no longer visible to you.' : 'It may have been removed, handed off, or shared only with a group you are not in.'}</p>
      <div className="flex flex-col sm:flex-row gap-2 justify-center">
        {decision && <button className="btn-secondary" onClick={async () => { if (await runAction(() => clearDecision(id))) navigate('/shelves?tab=saved'); }}>Remove from saved</button>}
        <Link to="/" className="btn-primary">Keep discovering</Link>
      </div>
    </div></div>;
  }

  const isOwner = book.ownerId === user.id;
  const distance = distanceKm(user.lat, user.lng, book.lat, book.lng);
  const requested = getRequests().some(request => request.bookId === book.id && request.requesterId === user.id && !['declined', 'cancelled'].includes(request.status));
  const myRequest = getRequests().find(request => request.bookId === book.id && request.requesterId === user.id);
  const isSaved = decision?.decision === 'saved';
  const genre = GENRES.find(item => item.id === book.genre);
  const checks = book.conditionChecks ? Object.entries(book.conditionChecks).filter(([, value]) => value).map(([key]) => CHECK_LABELS[key]).filter(Boolean) : null;
  const stats = getUserStats(book.ownerId);
  const canRelist = book.status === 'gone' && getRequests().some(r => r.bookId === book.id && r.requesterId === user.id && r.status === 'done' && r.completedAt === book.lastHandoffAt);
  const available = ['available', 'requested'].includes(book.status);

  const toggleSave = async () => {
    setSaving(true);
    const ok = await runAction(() => (isSaved ? clearDecision(book.id) : decideBook(book.id, 'saved')));
    setSaving(false);
    if (ok) notifyToast({ message: isSaved ? 'Removed from saved.' : `Saved “${book.title}” to your shelf.` });
  };
  const request = async () => {
    if (requesting) return;
    setRequesting(true);
    const created = await runAction(() => submitRequest({ bookId: book.id, bookTitle: book.title, requesterId: user.id, requesterName: user.name, ownerId: book.ownerId, requesterOffer: offer.trim() }));
    setRequesting(false);
    if (created) navigate(`/messages/${created.id}`);
  };
  const remove = async () => {
    if (!window.confirm(`Remove “${book.title}” from your listings? This can’t be undone.`)) return;
    if (await runAction(async () => { await deleteBook(book.id); return true; })) { notifyToast({ message: 'Listing removed.' }); navigate('/shelves?tab=listings'); }
  };

  let cta;
  if (book.isDemo) cta = <p className="text-sm text-paper-700 text-center">Sample listing · requests are available on real books{viewer.isGuest && viewer.cloud ? <> — <Link className="link" to={`/auth?mode=signup&next=${encodeURIComponent('/')}`}>sign up</Link></> : ''}.</p>;
  else if (isOwner) cta = <div className="flex gap-2"><Link to="/shelves?tab=listings" className="btn-secondary flex-1"><BookOpen className="w-4 h-4" />Manage listings</Link><button className="btn-ghost text-red-700" onClick={remove}><Trash2 className="w-4 h-4" />Remove</button></div>;
  else if (viewer.isGuest) cta = <Link to={`/auth?mode=signup&next=${encodeURIComponent(location.pathname)}`} className="btn-primary w-full">Sign up to contact the owner</Link>;
  else if (requested) cta = <Link to={myRequest ? `/messages/${myRequest.id}` : '/messages'} className="btn-secondary w-full"><CheckCircle2 className="w-4 h-4 text-forest-700" />Request sent · open conversation</Link>;
  else if (!available) cta = <p className="text-sm text-paper-700 text-center">This book has already been handed off.</p>;
  else cta = <div className="space-y-2.5">
    {book.exchangeMode !== 'sale' && <label className="block"><span className="label">What book can you offer {book.ownerName}?</span><textarea className="input" rows={2} maxLength={200} placeholder="Title and author, or a short offer" value={offer} onChange={event => setOffer(event.target.value)} /></label>}
    <button onClick={request} disabled={requesting || (book.exchangeMode !== 'sale' && !offer.trim())} className="btn-primary w-full py-3">
      <MessageCircle className="w-4 h-4" />{requesting ? 'Sending request…' : book.exchangeMode === 'sale' ? `Ask to buy · ${priceLabel(book)}` : 'Send swap request'}
    </button>
    <p className="hint text-center">Nothing is shared until you send. You’ll agree on a meetup in Messages.</p>
  </div>;

  return <div className="flex-1 min-h-0 flex flex-col">
    <div className="shrink-0 px-3 md:px-8 py-2 flex items-center gap-2 border-b border-paper-200/70 bg-ivory/90 backdrop-blur-sm md:border-none">
      <button onClick={back} className="btn-icon" aria-label="Back"><ArrowLeft className="w-5 h-5" /></button>
      <span className="font-medium text-ink-800 truncate text-sm md:hidden">{book.title}</span>
      {!isOwner && !book.isDemo && !viewer.isGuest && available && <button onClick={toggleSave} disabled={saving} aria-pressed={isSaved} className={`ml-auto btn-secondary text-sm px-3.5 py-1.5 ${isSaved ? 'border-clay-300 text-clay-700' : ''}`}><Heart className={`w-4 h-4 ${isSaved ? 'fill-clay-500 text-clay-500' : ''}`} />{isSaved ? 'Saved' : 'Save'}</button>}
    </div>

    <div className="flex-1 overflow-y-auto">
      <div className="max-w-5xl mx-auto px-4 md:px-8 pb-6 md:py-4 grid md:grid-cols-[minmax(0,26rem)_1fr] gap-6 md:gap-10">
        <div className="md:sticky md:top-4 self-start pt-3 md:pt-0">
          <PhotoCarousel book={book} variant="detail" />
        </div>

        <div className="space-y-6 min-w-0">
          {book.isDemo && <p className="alert-preview"><strong>Sample listing.</strong> This book and its owner are fictional, shown to preview Ctrl+Us. No physical book is offered.</p>}
          {!available && !isOwner && <p className="alert-info">This book has been handed off and is no longer available.</p>}
          <header>
            <div className="flex flex-wrap gap-1.5 mb-3">
              {genre && <span className="badge bg-paper-100 text-paper-800">{genre.label}</span>}
              {book.status === 'requested' && <span className="badge bg-clay-50 text-clay-800"><Clock className="w-3 h-3" />Requested by another reader</span>}
              {isOwner && <span className="badge bg-forest-50 text-forest-800">Your listing</span>}
            </div>
            <h1 className="display text-3xl md:text-[2.6rem] leading-[1.08] font-semibold text-ink-900">{book.title}</h1>
            <p className="text-lg text-ink-600 mt-1.5">{book.author}</p>
            <div className="mt-4 flex flex-wrap items-baseline gap-x-4 gap-y-1">
              <span className="text-2xl font-semibold text-ink-900">{book.exchangeMode === 'sale' ? priceLabel(book) : 'Swap'}</span>
              {book.condition && <span className="text-ink-700">{book.condition} condition</span>}
              <span className="text-paper-700 inline-flex items-center gap-1"><MapPin className="w-4 h-4" />{distanceLabel(distance)} away</span>
            </div>
            {book.exchangeMode === 'exchange' && <p className="mt-2 text-ink-700"><span className="text-paper-700">Looking for:</span> {book.exchangeWanted || 'Open to offers'}</p>}
          </header>

          <div className="panel p-4 md:p-5 md:hidden">{cta}</div>

          {book.description && <section>
            <h2 className="eyebrow mb-2">About the book</h2>
            <p className="text-ink-800 leading-relaxed whitespace-pre-line">{book.description}</p>
            {book.descriptionSource === 'catalog' && <p className="hint mt-2">Description from {SOURCE_LABELS[book.catalogSource] || 'a public book catalog'}.</p>}
          </section>}

          {(book.note || checks) && <section className="panel p-4 md:p-5 space-y-3">
            <h2 className="eyebrow">From {isOwner ? 'you' : book.ownerName}</h2>
            {book.note && <p className="text-ink-800 leading-relaxed whitespace-pre-line">“{book.note}”</p>}
            {checks && <p className="text-sm text-ink-700"><span className="font-medium">Condition check:</span> {checks.length ? checks.join(' · ') : 'No issues reported'}</p>}
          </section>}

          {(book.isbn || book.format || book.edition || book.bundleItems?.length > 0) && <section>
            <h2 className="eyebrow mb-2">Details</h2>
            <dl className="grid grid-cols-[auto_1fr] gap-x-5 gap-y-1.5 text-sm">
              {book.edition && <><dt className="text-paper-700">Edition</dt><dd className="text-ink-800">{book.edition}</dd></>}
              {book.format && <><dt className="text-paper-700">Format</dt><dd className="text-ink-800">{book.format}</dd></>}
              {book.isbn && <><dt className="text-paper-700">ISBN</dt><dd className="text-ink-800 tabular-nums">{book.isbn}</dd></>}
            </dl>
            {book.bundleItems?.length > 0 && <div className="mt-3"><p className="text-sm font-medium text-ink-800">Included in this bundle</p><ul className="text-sm text-ink-700 list-disc pl-5 mt-1">{book.bundleItems.map((title, i) => <li key={i}>{title}</li>)}</ul></div>}
          </section>}

          <section className="flex items-center gap-3">
            <span className="w-11 h-11 rounded-full bg-forest-100 text-forest-800 grid place-items-center font-semibold display text-lg shrink-0">{(book.ownerName || '?').slice(0, 1).toUpperCase()}</span>
            <div className="min-w-0">
              <p className="font-medium text-ink-900">{isOwner ? 'You' : book.ownerName}</p>
              <p className="text-sm text-paper-700">{stats.total ? `${stats.shared} shared · ${stats.received} received` : 'New to Ctrl+Us'}</p>
            </div>
          </section>

          <div className="hidden md:block panel p-5">{cta}</div>

          {canRelist && <button className="btn-secondary w-full" onClick={() => runAction(() => communityAction('relistBook', { bookId: book.id, lat: user.lat, lng: user.lng }))}>List this book again</button>}

          {book.journey?.length > 0 && <section className="space-y-3"><h2 className="eyebrow">This copy’s journey</h2><Suspense fallback={<div className="skeleton h-48 rounded-xl" />}><JourneyMap book={book} /></Suspense><JourneyTimeline book={book} /></section>}

          {book.stickyNotes?.length > 0 && <section className="space-y-2">
            <h2 className="eyebrow flex items-center gap-1.5"><StickyNote className="w-4 h-4" />Notes from earlier readers</h2>
            {book.stickyNotes.map(note => <blockquote key={note.id} className="rounded-xl bg-[#FBF3DC] border border-[#EFDFB0] p-3.5 text-[#5B4614]"><p className="italic">“{note.text}”</p><footer className="text-xs mt-1 opacity-75">— anonymous reader</footer></blockquote>)}
          </section>}
          {book.status !== 'available' && !book.isDemo && !viewer.isGuest && <section>
            {!showSticky ? <button className="btn-ghost text-sm" onClick={() => setShowSticky(true)}><StickyNote className="w-4 h-4" />Leave a note for the next reader</button>
              : <form className="space-y-2" onSubmit={async event => {
                event.preventDefault();
                if (await runAction(async () => { await addStickyNote(book.id, { userId: user.id, userName: user.name, text: stickyText.trim() }); return true; })) { setStickyText(''); setShowSticky(false); }
              }}>
                <label className="label" htmlFor="sticky">Anonymous note</label>
                <textarea id="sticky" className="input" rows={3} maxLength={200} placeholder="A thought, a favorite line…" value={stickyText} onChange={event => setStickyText(event.target.value)} />
                <div className="flex gap-2"><button type="button" className="btn-ghost" onClick={() => setShowSticky(false)}>Cancel</button><button className="btn-primary" disabled={!stickyText.trim()}>Post note</button></div>
              </form>}
          </section>}

          {!isOwner && !book.isDemo && !viewer.isGuest && <details className="group">
            <summary className="cursor-pointer list-none inline-flex items-center gap-1.5 text-sm text-paper-700 hover:text-ink-800"><ShieldAlert className="w-4 h-4" />Safety, report or block<ChevronDown className="w-4 h-4 transition group-open:rotate-180" /></summary>
            <div className="mt-3"><p className="hint mb-2">Meet in public places and inspect the book before paying. Report listings that look wrong.</p><ListingSafety book={book} /></div>
          </details>}
        </div>
      </div>
    </div>
  </div>;
}
