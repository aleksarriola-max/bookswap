import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowLeft, Camera, ChevronLeft, ChevronRight, Search, Loader2, Star, Trash2, X, Check, RotateCcw, ChevronDown, CloudOff, BookOpen, Sparkles } from 'lucide-react';
import { GENRES, getJoinedGroups, uploadListingPhoto } from '../store';
import { publishListing } from '../lib/trackedActions';
import { friendlyError, notifyToast } from '../lib/cloud';
import { useViewer } from '../lib/viewer';
import { searchCatalog, getCatalogDetails, normalizeIsbn } from '../lib/catalog';
import { draftKey, loadDraft, saveDraft, deleteDraft, hasContent } from '../lib/drafts';
import { conditionFromChecks, getPriceGuide } from '../lib/bookGuidance';
import { CoverImage } from '../components/BookCover';
import PhotoCarousel from '../components/PhotoCarousel';
import Sheet from '../components/Sheet';

const MAX_PHOTOS = 6;
const CONDITIONS = [
  ['Like new', 'Crisp pages, no marks, spine uncreased.'],
  ['Good', 'Read before. Light wear or a few marks.'],
  ['Worn', 'Well loved. Visible wear, still readable.'],
];
const CHECKS = [['writing', 'Writing or highlighting inside'], ['coverWear', 'Visible cover wear'], ['spineWear', 'Creased spine'], ['looseBinding', 'Loose or damaged binding'], ['waterDamage', 'Water damage or staining'], ['missingPages', 'Missing pages'], ['odor', 'Strong or musty odor']];
const STEPS = ['Book', 'Photos', 'Condition & offer'];
const PROVIDER_KEYS = { 'Open Library': 'openlibrary', 'Google Books': 'googlebooks' };
const newDraftId = () => (crypto.randomUUID?.() || `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`);
const blankDraft = () => ({
  draftId: newDraftId(), step: 0, title: '', author: '', isbn: '', format: '', edition: '', genre: '', description: '', descriptionSource: '', descriptionProvider: '',
  catalogCoverUrl: null, catalogSource: '', catalogId: '', photos: [], condition: '', conditionChecks: {}, exchangeMode: '', askPrice: '', exchangeWanted: '', bundle: '', groupId: '', note: '', touched: [],
});

// Resize to at most 1600px and re-encode as JPEG so uploads stay small.
function processPhoto(file) {
  return new Promise((resolve, reject) => {
    if (!file.type.startsWith('image/')) return reject(new Error(`“${file.name}” isn’t an image.`));
    if (file.size > 15 * 1024 * 1024) return reject(new Error(`“${file.name}” is larger than 15 MB.`));
    const url = URL.createObjectURL(file);
    const image = new Image();
    image.onload = () => {
      const scale = Math.min(1, 1600 / Math.max(image.width, image.height));
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(image.width * scale); canvas.height = Math.round(image.height * scale);
      canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height);
      URL.revokeObjectURL(url);
      resolve(canvas.toDataURL('image/jpeg', 0.82));
    };
    image.onerror = () => { URL.revokeObjectURL(url); reject(new Error(`Couldn’t read “${file.name}”. Try a JPG or PNG.`)); };
    image.src = url;
  });
}

export default function PostBook({ user }) {
  const viewer = useViewer();
  const navigate = useNavigate();
  const key = draftKey(viewer.isGuest ? null : user);
  const [draft, setDraft] = useState(null);
  const [restoredAt, setRestoredAt] = useState(null);
  const [errors, setErrors] = useState({});
  const [processing, setProcessing] = useState(null); // { done, total }
  const [publishing, setPublishing] = useState(null); // { label, progress }
  const [failure, setFailure] = useState('');
  const [preview, setPreview] = useState(false);
  const [published, setPublished] = useState(null);
  const busy = useRef(false);
  const top = useRef(null);
  const browserOnly = !viewer.cloud;

  // Restore this account's draft (or the guest draft) after refresh or sign-in.
  useEffect(() => {
    let live = true;
    loadDraft(key).then(saved => {
      if (!live) return;
      if (saved && hasContent(saved)) { setDraft({ ...blankDraft(), ...saved }); setRestoredAt(saved.savedAt); }
      else setDraft(blankDraft());
    });
    return () => { live = false; };
  }, [key]);
  // Autosave shortly after each change.
  useEffect(() => {
    if (!draft || published) return undefined;
    const timer = setTimeout(() => { if (hasContent(draft)) saveDraft(key, draft); }, 400);
    return () => clearTimeout(timer);
  }, [draft, key, published]);

  const update = (changes, { touch = true } = {}) => setDraft(current => ({ ...current, ...changes, touched: touch ? [...new Set([...current.touched, ...Object.keys(changes)])] : current.touched }));
  const priceGuide = useMemo(() => (draft ? getPriceGuide({ isbn: normalizeIsbn(draft.isbn), format: draft.format, condition: draft.condition }) : null), [draft]);

  if (!draft) return <div className="flex-1 grid place-items-center"><Loader2 className="w-6 h-6 animate-spin text-paper-500" aria-label="Loading your draft" /></div>;
  if (published) return <Published book={published} browserOnly={browserOnly || viewer.isGuest} onAnother={() => { setPublished(null); setDraft(blankDraft()); }} />;

  const goTo = step => { setDraft(current => ({ ...current, step })); top.current?.scrollTo?.({ top: 0 }); };
  const startOver = async () => {
    if (!window.confirm('Discard this draft and start over?')) return;
    await deleteDraft(key); setDraft(blankDraft()); setRestoredAt(null); setErrors({}); setFailure('');
  };

  // Photos
  const addPhotos = async files => {
    const list = Array.from(files || []).slice(0, MAX_PHOTOS - draft.photos.length);
    if (!list.length) { if (files?.length) setErrors(e => ({ ...e, photos: `You can add up to ${MAX_PHOTOS} photos.` })); return; }
    setErrors(e => ({ ...e, photos: '' }));
    setProcessing({ done: 0, total: list.length });
    const problems = [];
    for (const file of list) {
      try {
        const src = await processPhoto(file);
        setDraft(current => ({ ...current, photos: [...current.photos, { id: newDraftId(), src }].slice(0, MAX_PHOTOS) }));
      } catch (error) { problems.push(error.message); }
      setProcessing(state => ({ ...state, done: state.done + 1 }));
    }
    setProcessing(null);
    if (problems.length) setErrors(e => ({ ...e, photos: problems.join(' ') }));
  };
  const movePhoto = (index, to) => setDraft(current => {
    const photos = [...current.photos];
    const [item] = photos.splice(index, 1);
    photos.splice(Math.max(0, Math.min(photos.length, to)), 0, item);
    return { ...current, photos };
  });
  const removePhoto = index => setDraft(current => ({ ...current, photos: current.photos.filter((_, i) => i !== index) }));

  // Validation per step. Description, genre and edition are optional.
  const validate = (step = draft.step) => {
    const next = {};
    if (step >= 0) {
      if (!draft.title.trim()) next.title = 'Add the book’s title.';
      if (!draft.author.trim()) next.author = 'Add the author.';
    }
    if (step >= 1 && !draft.photos.length && !draft.catalogCoverUrl) next.photos = 'Add at least one photo of your copy.';
    if (step >= 2) {
      if (!draft.condition) next.condition = 'Choose the condition.';
      if (!draft.exchangeMode) next.exchangeMode = 'Choose sell or swap.';
      const price = Number(draft.askPrice);
      if (draft.exchangeMode === 'sale' && (!draft.askPrice || !Number.isFinite(price) || price <= 0 || price > 10000 || Math.round(price * 100) !== price * 100)) next.askPrice = 'Enter a price above $0 with up to two decimals.';
      if (draft.exchangeMode === 'exchange' && !draft.exchangeWanted.trim()) next.exchangeWanted = 'Say what you’d like in return, or “Open to offers”.';
      if (draft.bundle.split('\n').filter(line => line.trim()).length > 10) next.bundle = 'A bundle can include up to 10 books.';
    }
    setErrors(next);
    return next;
  };
  const next = () => {
    const problems = validate();
    if (Object.keys(problems).length) { document.querySelector('[data-error="true"]')?.focus?.(); return; }
    if (draft.step < STEPS.length - 1) goTo(draft.step + 1); else setPreview(true);
  };

  const listingArgs = (photos, jitter = [0, 0]) => ({
    title: draft.title.trim(), author: draft.author.trim(), isbn: normalizeIsbn(draft.isbn).slice(0, 13), format: draft.format, edition: draft.edition.trim(),
    genre: draft.genre || 'other', description: draft.description.trim(), descriptionSource: draft.description.trim() ? (draft.descriptionSource || 'seller') : '',
    catalogSource: draft.catalogSource, catalogId: draft.catalogId, catalogCoverUrl: draft.catalogCoverUrl,
    sellerPhotos: photos, condition: draft.condition, conditionChecks: draft.conditionChecks, note: draft.note.trim(),
    exchangeMode: draft.exchangeMode, askPrice: draft.exchangeMode === 'sale' ? Number(draft.askPrice) : null, exchangeWanted: draft.exchangeMode === 'exchange' ? draft.exchangeWanted.trim() : '',
    groupId: draft.groupId || null, bundleItems: draft.bundle.split('\n').map(line => line.trim()).filter(Boolean),
    ownerId: user.id, ownerName: user.name, draftId: draft.draftId,
    // Listings are placed near, not at, the owner's neighborhood point.
    lat: user.lat + jitter[0], lng: user.lng + jitter[1],
  });

  const publish = async () => {
    if (busy.current) return; // ignore double taps
    if (Object.keys(validate(2)).length) { setPreview(false); return; }
    if (viewer.isGuest && viewer.cloud) {
      // Keep the draft, sign up, then come straight back here.
      await saveDraft(key, draft);
      navigate(`/auth?mode=signup&next=${encodeURIComponent('/post')}&reason=publish`);
      return;
    }
    busy.current = true; setFailure('');
    try {
      let photos = draft.photos;
      const keep = viewer.migrationNeeded ? 4 : MAX_PHOTOS; // the pre-005 server stores four
      if (viewer.cloud) {
        // Upload photos one by one; uploaded URLs are written back into the draft so a
        // retry after a failure doesn't upload them again.
        for (let i = 0; i < Math.min(photos.length, keep); i++) {
          if (!photos[i].src.startsWith('data:')) continue;
          setPublishing({ label: `Uploading photo ${i + 1} of ${photos.length}`, progress: i / (photos.length + 1) });
          const url = await uploadListingPhoto(photos[i].src);
          photos = photos.map((photo, index) => (index === i ? { ...photo, src: url } : photo));
          const snapshot = { ...draft, photos };
          setDraft(snapshot); await saveDraft(key, snapshot);
        }
      }
      setPublishing({ label: 'Publishing your listing', progress: photos.length / (photos.length + 1) });
      const book = await publishListing(listingArgs(photos.slice(0, keep).map(photo => photo.src), [(Math.random() - 0.5) * 0.002, (Math.random() - 0.5) * 0.002]));
      if (!book?.id) throw new Error('The listing wasn’t confirmed. Please try again.');
      await deleteDraft(key);
      setPreview(false); setPublished(book);
      notifyToast({ message: browserOnly ? 'Saved in this browser.' : 'Your book is live for neighbors.' });
    } catch (error) {
      setFailure(friendlyError(error));
    } finally { busy.current = false; setPublishing(null); }
  };

  const step = draft.step;
  const previewBook = { id: 'preview', ...listingArgs(draft.photos.map(photo => photo.src)), lat: user.lat, lng: user.lng, status: 'available' };

  return <div className="flex-1 min-h-0 flex flex-col">
    <header className="shrink-0 px-3 md:px-8 pt-2 md:pt-6 pb-3 border-b border-paper-200/70 md:border-none">
      <div className="flex items-center gap-2">
        <button className="btn-icon" aria-label={step ? 'Previous step' : 'Leave'} onClick={() => (step ? goTo(step - 1) : navigate(-1))}><ArrowLeft className="w-5 h-5" /></button>
        <h1 className="display text-xl md:text-3xl font-semibold text-ink-900 mr-auto">List a book</h1>
        {hasContent(draft) && <button className="btn-ghost text-sm" onClick={startOver}><RotateCcw className="w-4 h-4" />Start over</button>}
      </div>
      <ol className="mt-3 grid grid-cols-3 gap-2 max-w-2xl" aria-label="Steps">
        {STEPS.map((label, i) => <li key={label}>
          <button type="button" disabled={i > step} onClick={() => goTo(i)} className="w-full text-left disabled:cursor-default" aria-current={i === step ? 'step' : undefined}>
            <span className={`block h-1 rounded-full ${i <= step ? 'bg-forest-700' : 'bg-paper-200'}`} />
            <span className={`block mt-1.5 text-xs font-medium ${i === step ? 'text-ink-900' : 'text-paper-600'}`}>{i + 1}. {label}</span>
          </button>
        </li>)}
      </ol>
    </header>

    <div ref={top} className="flex-1 overflow-y-auto">
      <div className="max-w-2xl px-4 md:px-8 py-5 space-y-5">
        {restoredAt && <p className="alert-info flex items-center gap-2" role="status"><span className="flex-1">Restored your draft from {new Date(restoredAt).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}.</span><button aria-label="Dismiss" onClick={() => setRestoredAt(null)}><X className="w-4 h-4" /></button></p>}
        {browserOnly && <p className="alert-preview"><CloudOff className="w-4 h-4 inline -mt-0.5 mr-1" /><strong>Browser-only preview.</strong> This copy of Ctrl+Us isn’t connected to the shared database, so your listing stays in this browser and no one else will see it.</p>}
        {viewer.migrationNeeded && <p className="alert-info">The database update for this version hasn’t been applied yet, so only your first four photos are kept and the description and edition notes aren’t saved.</p>}
        {viewer.isGuest && viewer.cloud && <p className="alert-preview">You’re browsing as a guest. Fill in your listing and we’ll ask you to sign up before publishing. Your draft is kept.</p>}

        {step === 0 && <BookStep draft={draft} setDraft={setDraft} update={update} errors={errors} />}
        {step === 1 && <PhotoStep draft={draft} errors={errors} processing={processing} onAdd={addPhotos} onMove={movePhoto} onRemove={removePhoto} onClearCover={() => update({ catalogCoverUrl: null })} />}
        {step === 2 && <OfferStep draft={draft} update={update} errors={errors} priceGuide={priceGuide} groups={viewer.isGuest ? [] : getJoinedGroups()} />}
      </div>
    </div>

    <footer className="shrink-0 border-t border-paper-200 bg-ivory/95 backdrop-blur px-4 md:px-8 py-3">
      <div className="max-w-2xl flex items-center gap-3">
        <p className="hint mr-auto hidden sm:block">{hasContent(draft) ? 'Draft saved automatically.' : ' '}</p>
        {step > 0 && <button className="btn-ghost" onClick={() => goTo(step - 1)}>Back</button>}
        <button className="btn-primary flex-1 sm:flex-none sm:min-w-[10rem]" disabled={!!processing} onClick={next}>{step < STEPS.length - 1 ? 'Continue' : 'Preview listing'}</button>
      </div>
    </footer>

    {preview && <Sheet title="Preview" wide onClose={() => !publishing && setPreview(false)} footer={<div className="space-y-2">
      {failure && <div role="alert" className="alert-error"><p className="font-medium">Not published yet.</p><p>{failure}</p><p className="mt-1">Your draft is safe. Try again when you’re ready.</p></div>}
      {publishing && <div role="status" aria-live="polite"><div className="progress"><span style={{ width: `${Math.round(publishing.progress * 100)}%` }} /></div><p className="hint mt-1">{publishing.label}…</p></div>}
      <div className="flex gap-2"><button className="btn-ghost" disabled={!!publishing} onClick={() => setPreview(false)}>Edit</button>
        <button className="btn-primary flex-1" disabled={!!publishing} onClick={publish}>{publishing ? <><Loader2 className="w-4 h-4 animate-spin" />Publishing…</> : failure ? 'Try again' : viewer.isGuest && viewer.cloud ? 'Sign up to publish' : browserOnly ? 'Save preview listing' : 'Publish listing'}</button></div>
    </div>}>
      <div className="grid sm:grid-cols-[14rem_1fr] gap-5">
        <PhotoCarousel book={previewBook} variant="detail" />
        <div className="space-y-2 min-w-0">
          <h2 className="display text-2xl font-semibold text-ink-900 leading-tight">{previewBook.title}</h2>
          <p className="text-ink-600">{previewBook.author}</p>
          <p className="text-lg font-semibold text-ink-900">{previewBook.exchangeMode === 'sale' ? `$${Number(previewBook.askPrice).toFixed(2)}` : 'Swap'} <span className="text-base font-normal text-ink-700">· {previewBook.condition}</span></p>
          {previewBook.exchangeMode === 'exchange' && <p className="text-sm text-ink-700">Looking for: {previewBook.exchangeWanted}</p>}
          {previewBook.description ? <p className="text-sm text-ink-700 line-clamp-6 whitespace-pre-line">{previewBook.description}</p> : <p className="hint">No description — that’s fine. Readers will see your photos and notes.</p>}
          {previewBook.note && <p className="text-sm text-ink-700 italic">“{previewBook.note}”</p>}
          <p className="hint">{draft.photos.length ? `${draft.photos.length} photo${draft.photos.length === 1 ? '' : 's'} of your copy` : 'No photos of your copy yet — catalog cover only'}{draft.catalogCoverUrl ? ' · catalog cover shown last' : ''}.</p>
          <p className="hint">Shown to {draft.groupId ? 'one of your groups' : 'readers'} near {user.neighborhood || 'your neighborhood'}. Your exact location is never shared.</p>
        </div>
      </div>
    </Sheet>}
  </div>;
}

function Field({ label, error, hint, children, id }) {
  return <div>
    <label className="label" htmlFor={id}>{label}</label>
    {children}
    {error ? <p className="text-sm text-red-700 mt-1" id={`${id}-error`}>{error}</p> : hint ? <p className="hint mt-1">{hint}</p> : null}
  </div>;
}

// Step 1: search the catalog (debounced and cancellable) or type the details.
function BookStep({ draft, setDraft, update, errors }) {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState([]);
  const [state, setState] = useState('idle'); // idle | searching | done | error
  const [detailState, setDetailState] = useState('idle'); // idle | loading | done | error
  const [attempt, setAttempt] = useState(0);
  const [lastPick, setLastPick] = useState(null);
  const selection = useRef(0);
  const detailAbort = useRef(null);

  useEffect(() => {
    const q = query.trim();
    if (q.length < 3) { setResults([]); setState('idle'); return undefined; }
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      setState('searching');
      try { const found = await searchCatalog(q, controller.signal); if (!controller.signal.aborted) { setResults(found); setState('done'); } }
      catch (error) { if (!controller.signal.aborted && error.name !== 'AbortError') setState('error'); }
    }, 350);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [query, attempt]);
  useEffect(() => () => detailAbort.current?.abort(), []);

  const pick = async result => {
    // A newer pick or the reader's own edits always win over a late catalog response.
    const token = ++selection.current;
    detailAbort.current?.abort();
    const controller = new AbortController();
    detailAbort.current = controller;
    setLastPick(result); setResults([]); setQuery('');
    setDraft(current => ({ ...current, title: result.title, author: result.author, isbn: result.isbn || '', catalogCoverUrl: result.cover || null, catalogSource: result.provider, catalogId: result.catalogId,
      description: '', descriptionSource: '', descriptionProvider: '', format: '', edition: '', genre: '', touched: [] }));
    setDetailState('loading');
    try {
      const details = await getCatalogDetails(result, controller.signal);
      if (token !== selection.current) return;
      setDraft(current => {
        const fill = {};
        const set = (field, value) => { if (value && !current.touched.includes(field)) fill[field] = value; };
        set('isbn', details.isbn); set('format', details.format); set('edition', details.edition); set('genre', details.genre);
        if (!current.touched.includes('catalogCoverUrl') && details.cover) fill.catalogCoverUrl = details.cover;
        if (details.description && !current.touched.includes('description')) Object.assign(fill, { description: details.description, descriptionSource: 'catalog', descriptionProvider: details.descriptionProvider, catalogSource: PROVIDER_KEYS[details.descriptionProvider] || current.catalogSource });
        return { ...current, ...fill };
      });
      setDetailState('done');
    } catch (error) { if (token === selection.current && error.name !== 'AbortError') setDetailState('error'); }
  };

  return <div className="space-y-5">
    <section className="space-y-2">
      <h2 className="display text-xl font-semibold text-ink-900">Which book is it?</h2>
      <p className="text-ink-600 text-sm">Search by title, author or ISBN to fill in the details. You can edit everything.</p>
      <div className="relative">
        <Search className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-paper-500" aria-hidden="true" />
        <input className="input pl-10" type="search" placeholder="e.g. Piranesi, or 9781635575637" value={query} onChange={event => setQuery(event.target.value)} aria-label="Search the book catalog" aria-autocomplete="list" aria-controls="catalog-results" autoComplete="off" />
        {state === 'searching' && <Loader2 className="w-4 h-4 absolute right-3.5 top-1/2 -translate-y-1/2 animate-spin text-paper-500" aria-label="Searching" />}
      </div>
      <div id="catalog-results" aria-live="polite">
        {state === 'error' && <p className="alert-error flex items-center gap-2">Catalog search isn’t responding. <button className="link" onClick={() => setAttempt(n => n + 1)}>Try again</button> or type the details below.</p>}
        {state === 'done' && !results.length && <p className="hint">No matches. Check the spelling or type the details below.</p>}
        {results.length > 0 && <ul className="panel divide-y divide-paper-200 overflow-hidden" role="listbox" aria-label="Catalog matches">
          {results.map(result => <li key={result.id} role="option" aria-selected="false">
            <button type="button" className="w-full flex items-center gap-3 p-2.5 text-left hover:bg-paper-50 focus-visible:bg-paper-50" onClick={() => pick(result)}>
              <CoverImage src={result.cover} title={result.title} author={result.author} className="w-10 h-14 rounded shrink-0" />
              <span className="min-w-0"><span className="block font-medium text-ink-900 truncate">{result.title}</span><span className="block text-sm text-paper-700 truncate">{result.author || 'Unknown author'}{result.year ? ` · ${result.year}` : ''}</span></span>
            </button>
          </li>)}
        </ul>}
        {detailState === 'loading' && <p className="hint flex items-center gap-1.5" role="status"><Loader2 className="w-3.5 h-3.5 animate-spin" />Looking up description and edition…</p>}
        {detailState === 'error' && <p className="hint">Couldn’t load extra details. <button className="link" onClick={() => lastPick && pick(lastPick)}>Retry</button> — or carry on, they’re optional.</p>}
        {detailState === 'done' && <p className="hint flex items-center gap-1.5"><Sparkles className="w-3.5 h-3.5 text-forest-700" />Filled from {draft.descriptionProvider || (draft.catalogSource === 'googlebooks' ? 'Google Books' : 'Open Library')}. Check everything matches your copy.</p>}
      </div>
    </section>

    <section className="panel p-4 md:p-5 space-y-4">
      <div className="flex gap-4">
        {draft.catalogCoverUrl && <div className="shrink-0 text-center"><CoverImage src={draft.catalogCoverUrl} title={draft.title} author={draft.author} className="w-20 h-28 rounded shadow-book" /><button type="button" className="text-xs link mt-1" onClick={() => update({ catalogCoverUrl: null })}>Remove</button></div>}
        <div className="flex-1 space-y-4 min-w-0">
          <Field id="title" label="Title" error={errors.title}><input id="title" data-error={!!errors.title} aria-invalid={!!errors.title} className="input" value={draft.title} maxLength={200} onChange={event => update({ title: event.target.value })} /></Field>
          <Field id="author" label="Author" error={errors.author}><input id="author" data-error={!!errors.author} aria-invalid={!!errors.author} className="input" value={draft.author} maxLength={200} onChange={event => update({ author: event.target.value })} /></Field>
        </div>
      </div>
      <Field id="genre" label="Genre" hint={draft.genre && !draft.touched.includes('genre') && draft.catalogSource ? 'Suggested from catalog subjects. Change it if it’s off.' : 'Optional — helps readers filter.'}>
        <select id="genre" className="input" value={draft.genre} onChange={event => update({ genre: event.target.value })}><option value="">Choose a genre</option>{GENRES.map(genre => <option key={genre.id} value={genre.id}>{genre.label}</option>)}</select>
      </Field>
      <Field id="description" label="Description (optional)" hint={draft.descriptionSource === 'catalog' && !draft.touched.includes('description') ? `From ${draft.descriptionProvider || 'the catalog'}. Edit or clear it if you like.` : 'Leave blank if you’re not sure — you can still publish.'}>
        <textarea id="description" className="input" rows={5} maxLength={5000} value={draft.description} onChange={event => update({ description: event.target.value, descriptionSource: event.target.value.trim() ? 'seller' : '' })} />
      </Field>
      <details className="group">
        <summary className="cursor-pointer list-none inline-flex items-center gap-1 text-sm font-medium text-forest-800">Edition and ISBN<ChevronDown className="w-4 h-4 transition group-open:rotate-180" /></summary>
        <div className="grid sm:grid-cols-2 gap-4 mt-3">
          <Field id="isbn" label="ISBN"><input id="isbn" className="input" inputMode="numeric" maxLength={17} value={draft.isbn} onChange={event => update({ isbn: event.target.value })} /></Field>
          <Field id="format" label="Format"><select id="format" className="input" value={draft.format} onChange={event => update({ format: event.target.value })}><option value="">Not sure</option><option value="hardcover">Hardcover</option><option value="softcover">Paperback</option><option value="other">Other</option></select></Field>
          <div className="sm:col-span-2"><Field id="edition" label="Edition notes"><input id="edition" className="input" maxLength={160} placeholder="e.g. First edition, Penguin 2015" value={draft.edition} onChange={event => update({ edition: event.target.value })} /></Field></div>
        </div>
      </details>
    </section>
  </div>;
}

function PhotoStep({ draft, errors, processing, onAdd, onMove, onRemove, onClearCover }) {
  const input = useRef(null);
  return <div className="space-y-5">
    <div>
      <h2 className="display text-xl font-semibold text-ink-900">Photos of your copy</h2>
      <p className="text-ink-600 text-sm mt-1">Show the cover, the spine and any marks. Up to {MAX_PHOTOS}. The first photo leads your listing.</p>
    </div>
    <ul className="grid grid-cols-2 sm:grid-cols-3 gap-3" aria-label="Your photos">
      {draft.photos.map((photo, index) => <li key={photo.id} className="relative rounded-xl overflow-hidden bg-paper-100 aspect-[3/4] shadow-soft">
        <img src={photo.src} alt={`Photo ${index + 1} of your copy`} className="absolute inset-0 w-full h-full object-cover" />
        {index === 0 && <span className="absolute top-2 left-2 badge bg-forest-700 text-ivory"><Star className="w-3 h-3" />Cover</span>}
        {!photo.src.startsWith('data:') && <span className="absolute top-2 right-2 badge bg-white/90 text-forest-800"><Check className="w-3 h-3" />Uploaded</span>}
        <div className="absolute inset-x-0 bottom-0 p-1.5 flex gap-1 justify-between bg-gradient-to-t from-ink-900/70 to-transparent">
          <button type="button" className="btn-icon w-9 h-9 bg-white/90 text-ink-800" disabled={index === 0} onClick={() => onMove(index, index - 1)} aria-label={`Move photo ${index + 1} earlier`}><ChevronLeft className="w-4 h-4" /></button>
          {index > 0 && <button type="button" className="btn-icon w-9 h-9 bg-white/90 text-ink-800" onClick={() => onMove(index, 0)} aria-label={`Make photo ${index + 1} the cover`}><Star className="w-4 h-4" /></button>}
          <button type="button" className="btn-icon w-9 h-9 bg-white/90 text-red-700" onClick={() => onRemove(index)} aria-label={`Remove photo ${index + 1}`}><Trash2 className="w-4 h-4" /></button>
          <button type="button" className="btn-icon w-9 h-9 bg-white/90 text-ink-800" disabled={index === draft.photos.length - 1} onClick={() => onMove(index, index + 1)} aria-label={`Move photo ${index + 1} later`}><ChevronRight className="w-4 h-4" /></button>
        </div>
      </li>)}
      {draft.photos.length < MAX_PHOTOS && <li>
        <button type="button" data-error={!!errors.photos} onClick={() => input.current?.click()} disabled={!!processing} className="w-full aspect-[3/4] rounded-xl border-2 border-dashed border-paper-300 hover:border-forest-600 hover:bg-forest-50/40 text-paper-700 flex flex-col items-center justify-center gap-2 transition">
          {processing ? <><Loader2 className="w-6 h-6 animate-spin" /><span className="text-sm">Preparing {Math.min(processing.done + 1, processing.total)} of {processing.total}…</span></> : <><Camera className="w-7 h-7" /><span className="text-sm font-medium">Add photos</span><span className="text-xs">{MAX_PHOTOS - draft.photos.length} left</span></>}
        </button>
        <input ref={input} type="file" accept="image/*" multiple className="sr-only" tabIndex={-1} aria-hidden="true" onChange={event => { onAdd(event.target.files); event.target.value = ''; }} />
      </li>}
    </ul>
    {errors.photos && <p role="alert" className="text-sm text-red-700">{errors.photos}</p>}
    {draft.catalogCoverUrl && <div className="panel p-3 flex items-center gap-3">
      <CoverImage src={draft.catalogCoverUrl} title={draft.title} author={draft.author} className="w-12 h-16 rounded shrink-0" />
      <p className="text-sm text-ink-700 flex-1">The catalog cover is shown after your photos and labeled as catalog art.{!draft.photos.length && ' Add a photo so readers can see your actual copy.'}</p>
      <button type="button" className="btn-ghost text-sm" onClick={onClearCover}>Remove</button>
    </div>}
  </div>;
}

function OfferStep({ draft, update, errors, priceGuide, groups }) {
  const suggested = conditionFromChecks(draft.conditionChecks);
  const anyChecked = Object.values(draft.conditionChecks).some(Boolean);
  return <div className="space-y-6">
    <fieldset>
      <legend className="display text-xl font-semibold text-ink-900">Condition</legend>
      <div className="grid sm:grid-cols-3 gap-2 mt-3" role="radiogroup" aria-label="Condition">
        {CONDITIONS.map(([value, help]) => <button key={value} type="button" role="radio" aria-checked={draft.condition === value} data-error={!!errors.condition && value === 'Like new'} onClick={() => update({ condition: value })}
          className={`text-left rounded-xl border p-3.5 transition ${draft.condition === value ? 'border-forest-700 bg-forest-50 ring-1 ring-forest-700' : 'border-paper-200 bg-white hover:border-paper-300'}`}>
          <span className="font-medium text-ink-900">{value}</span><span className="block text-sm text-paper-700 mt-0.5">{help}</span>
        </button>)}
      </div>
      {errors.condition && <p className="text-sm text-red-700 mt-1">{errors.condition}</p>}
      <details className="group mt-3">
        <summary className="cursor-pointer list-none inline-flex items-center gap-1 text-sm font-medium text-forest-800">Condition checklist (optional)<ChevronDown className="w-4 h-4 transition group-open:rotate-180" /></summary>
        <div className="mt-2 grid sm:grid-cols-2 gap-1.5">{CHECKS.map(([key, label]) => <label key={key} className="flex items-center gap-2 text-sm text-ink-700"><input type="checkbox" className="accent-forest-700 w-4 h-4" checked={!!draft.conditionChecks[key]} onChange={event => update({ conditionChecks: { ...draft.conditionChecks, [key]: event.target.checked } })} />{label}</label>)}</div>
        {anyChecked && <p className="hint mt-2">Your answers suggest <strong>{suggested}</strong>. You choose what readers see.</p>}
      </details>
    </fieldset>

    <fieldset>
      <legend className="display text-xl font-semibold text-ink-900">Sell or swap?</legend>
      <div className="grid grid-cols-2 gap-2 mt-3" role="radiogroup" aria-label="Offer type">
        {[['sale', 'Sell', 'Set a price'], ['exchange', 'Swap', 'Trade for another book']].map(([value, label, help]) => <button key={value} type="button" role="radio" aria-checked={draft.exchangeMode === value} data-error={!!errors.exchangeMode && value === 'sale'} onClick={() => update({ exchangeMode: value })}
          className={`text-left rounded-xl border p-3.5 transition ${draft.exchangeMode === value ? 'border-forest-700 bg-forest-50 ring-1 ring-forest-700' : 'border-paper-200 bg-white hover:border-paper-300'}`}>
          <span className="font-medium text-ink-900">{label}</span><span className="block text-sm text-paper-700">{help}</span>
        </button>)}
      </div>
      {errors.exchangeMode && <p className="text-sm text-red-700 mt-1">{errors.exchangeMode}</p>}
      {draft.exchangeMode === 'sale' && <div className="mt-4 space-y-3">
        <Field id="price" label="Asking price (USD)" error={errors.askPrice} hint="You’ll arrange payment and the meetup in Messages.">
          <div className="relative max-w-[12rem]"><span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-paper-600">$</span><input id="price" data-error={!!errors.askPrice} aria-invalid={!!errors.askPrice} className="input pl-7" type="number" min="0.01" step="0.01" inputMode="decimal" value={draft.askPrice} onChange={event => update({ askPrice: event.target.value })} /></div>
        </Field>
        {priceGuide?.status === 'sample' && <p className="alert-info text-sm">Research guide for this edition: <strong>${priceGuide.low.toFixed(2)}–${priceGuide.high.toFixed(2)}</strong>, the middle half of {priceGuide.sellerCount} active {priceGuide.formatLabel} offers in {draft.condition} condition (asking prices, {priceGuide.retrievedAt}). <a className="link" href={priceGuide.sourceUrl} target="_blank" rel="noreferrer">Source</a></p>}
      </div>}
      {draft.exchangeMode === 'exchange' && <div className="mt-4"><Field id="wanted" label="What would you like in return?" error={errors.exchangeWanted}><textarea id="wanted" data-error={!!errors.exchangeWanted} className="input" rows={2} maxLength={200} placeholder="A mystery novel, or open to offers" value={draft.exchangeWanted} onChange={event => update({ exchangeWanted: event.target.value })} /></Field></div>}
    </fieldset>

    <details className="group panel p-4" open={Boolean(errors.bundle) || undefined}>
      <summary className="cursor-pointer list-none flex items-center gap-1 font-medium text-ink-900">More options<span className="hint ml-2 font-normal">notes, bundle, group</span><ChevronDown className="w-4 h-4 ml-auto transition group-open:rotate-180" /></summary>
      <div className="space-y-4 mt-4">
        <Field id="note" label="Note to readers" hint={`${draft.note.length}/200 · anything the photos don’t show`}><textarea id="note" className="input" rows={2} maxLength={200} value={draft.note} onChange={event => update({ note: event.target.value })} /></Field>
        <Field id="bundle" label="Bundle (one title per line)" error={errors.bundle} hint="Only if you’re offering several books together."><textarea id="bundle" className="input" rows={3} value={draft.bundle} onChange={event => update({ bundle: event.target.value })} /></Field>
        {groups.length > 0 && <Field id="group" label="Share with"><select id="group" className="input" value={draft.groupId} onChange={event => update({ groupId: event.target.value })}><option value="">Everyone nearby</option>{groups.map(group => <option key={group.id} value={group.id}>{group.name}</option>)}</select></Field>}
      </div>
    </details>
  </div>;
}

function Published({ book, browserOnly, onAnother }) {
  return <div className="flex-1 overflow-y-auto"><div className="max-w-md mx-auto px-5 py-12 text-center space-y-5">
    <span className="inline-grid place-items-center w-16 h-16 rounded-full bg-forest-100 text-forest-800"><Check className="w-8 h-8" /></span>
    <h1 className="display text-3xl font-semibold text-ink-900">{browserOnly ? 'Saved in this browser' : 'Your book is listed'}</h1>
    <p className="text-ink-600">{browserOnly ? `“${book.title}” is saved as a preview listing on this device only.` : `“${book.title}” is now visible to readers nearby. We’ll let you know in Messages when someone asks for it.`}</p>
    <div className="flex flex-col gap-2">
      <Link className="btn-primary" to={`/book/${book.id}`}><BookOpen className="w-4 h-4" />View listing</Link>
      <button className="btn-secondary" onClick={onAnother}>List another book</button>
      <Link className="btn-ghost" to="/shelves?tab=listings">Go to my shelves</Link>
    </div>
  </div></div>;
}
