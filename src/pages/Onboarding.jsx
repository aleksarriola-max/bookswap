import { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { ArrowLeft, Check, Compass, Plus, Repeat2, Shuffle, Sparkles, Tag, X } from 'lucide-react';
import Brand from '../components/Brand';
import { GENRES, getPreferences, normalizePreferences, savePreferences, saveOnboarding } from '../store';
import { friendlyError } from '../lib/cloud';
import { useTour } from '../lib/tour';

// Three quick questions after profile setup. Answers are saved to the account and only
// change the order of books in Discover (see src/lib/interests.js). Also opened from
// Settings with ?edit=1 to update them.
const QUESTIONS = ['Genres', 'Favorites', 'Buy or Swap'];
const MODES = [
  ['buy', 'Buy Books', 'Pay a neighbor’s asking price.', Tag],
  ['exchange', 'Exchange Books', 'Trade one of yours for one of theirs.', Repeat2],
  ['both', 'Both', 'Show me everything.', Shuffle],
];

export default function Onboarding() {
  const navigate = useNavigate();
  const tour = useTour();
  const [params] = useSearchParams();
  const editing = Boolean(params.get('edit'));
  const next = (params.get('next') || '/').startsWith('/') ? params.get('next') || '/' : '/';
  const [answers, setAnswers] = useState(() => {
    const saved = getPreferences();
    return { genres: [], openToAnything: false, favorites: [], mode: null, ...(saved ? normalizePreferences(saved) : {}) };
  });
  const [step, setStep] = useState(0); // 0–2 questions, 3 = offer the tour
  const [favorite, setFavorite] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const update = changes => setAnswers(current => ({ ...current, ...changes }));

  const toggleGenre = id => update({ openToAnything: false, genres: answers.genres.includes(id) ? answers.genres.filter(value => value !== id) : [...answers.genres, id] });
  const addFavorite = () => {
    const value = favorite.trim();
    if (!value) return;
    if (answers.favorites.length >= 10) return setError('You can add up to 10 favorites.');
    setError('');
    if (!answers.favorites.some(item => item.toLowerCase() === value.toLowerCase())) update({ favorites: [...answers.favorites, value.slice(0, 100)] });
    setFavorite('');
  };

  async function save(changes = {}) {
    const final = { ...answers, ...changes, favorites: favorite.trim() ? [...answers.favorites, favorite.trim()] : answers.favorites };
    setBusy(true); setError('');
    try {
      const answered = final.genres.length || final.openToAnything || final.favorites.length || final.mode;
      if (answered) await savePreferences(final);
      else if (!editing) await saveOnboarding({ questionnaire: 'skipped' });
      setFavorite('');
      if (editing) { navigate(next, { replace: true, state: { toast: 'Your interests are updated.' } }); return; }
      setBusy(false); setStep(3);
    } catch (failure) { setError(friendlyError(failure)); setBusy(false); }
  }
  // Skip leaves the current question unanswered and moves on.
  const skip = () => {
    if (step === 0) update({ genres: [], openToAnything: false });
    if (step === 1) { update({ favorites: [] }); setFavorite(''); }
    if (step === 2) return save({ mode: null });
    setStep(step + 1);
  };
  const advance = () => (step === 2 ? save() : (step === 1 && favorite.trim() ? (addFavorite(), setStep(2)) : setStep(step + 1)));
  const leave = async () => {
    if (editing) return navigate(next, { replace: true });
    setBusy(true);
    try { await saveOnboarding({ questionnaire: 'skipped' }); setStep(3); }
    catch (failure) { setError(friendlyError(failure)); }
    setBusy(false);
  };
  const startTour = () => { navigate(next, { replace: true }); tour.start({ returnTo: next }); };
  const skipTour = async () => {
    setBusy(true);
    try { await saveOnboarding({ tour: 'dismissed' }); navigate(next, { replace: true }); }
    catch (failure) { setError(friendlyError(failure)); setBusy(false); }
  };

  const picked = GENRES.filter(genre => answers.genres.includes(genre.id)).map(genre => genre.label);
  return <main className="min-h-[100dvh] bg-ivory">
    <div className="max-w-xl mx-auto px-5 py-6 space-y-6">
      <div className="flex items-center justify-between gap-3">
        <Brand />
        {step < 3 && <button type="button" className="btn-ghost text-sm" onClick={leave} disabled={busy}>{editing ? 'Cancel' : 'Skip Questions'}</button>}
      </div>

      {step < 3 ? <section className="card p-6 sm:p-8 space-y-6" aria-labelledby="question-title">
        <div className="space-y-3">
          <p className="eyebrow">{editing ? 'Your Reading Interests' : 'Personalize BookSwap'} · Question {step + 1} of {QUESTIONS.length}</p>
          <ol className="grid grid-cols-3 gap-2" aria-label="Progress">
            {QUESTIONS.map((label, i) => <li key={label} aria-current={i === step ? 'step' : undefined}>
              <span className={`block h-1 rounded-full ${i <= step ? 'bg-forest-700' : 'bg-paper-200'}`} />
              <span className={`block mt-1.5 text-xs font-medium ${i === step ? 'text-ink-900' : 'text-paper-600'}`}>{label}</span>
            </li>)}
          </ol>
        </div>

        {step === 0 && <fieldset className="space-y-4">
          <legend id="question-title" className="display text-2xl sm:text-3xl font-semibold text-ink-900">What Do You Like to Read?</legend>
          <p className="text-sm text-ink-600 -mt-2">Pick as many as you like. We’ll show these first and still mix in other genres.</p>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
            {GENRES.map(genre => <button key={genre.id} type="button" aria-pressed={answers.genres.includes(genre.id)} onClick={() => toggleGenre(genre.id)}
              className={`relative text-left rounded-xl border p-3.5 transition ${answers.genres.includes(genre.id) ? 'border-forest-700 bg-forest-50 ring-1 ring-forest-700' : 'border-paper-200 bg-white hover:border-paper-300'}`}>
              <span className="block text-2xl" aria-hidden="true">{genre.emoji}</span>
              <span className="block mt-1 font-medium text-ink-900">{genre.label}</span>
              {answers.genres.includes(genre.id) && <Check className="absolute top-2.5 right-2.5 w-4 h-4 text-forest-700" aria-hidden="true" />}
            </button>)}
          </div>
          <button type="button" aria-pressed={answers.openToAnything} onClick={() => update({ openToAnything: !answers.openToAnything, genres: [] })}
            className={`w-full flex items-center gap-3 text-left rounded-xl border p-3.5 transition ${answers.openToAnything ? 'border-forest-700 bg-forest-50 ring-1 ring-forest-700' : 'border-paper-200 bg-white hover:border-paper-300'}`}>
            <Sparkles className="w-5 h-5 text-clay-500 shrink-0" aria-hidden="true" />
            <span className="flex-1"><span className="block font-medium text-ink-900">I’m Open to Anything</span><span className="block text-sm text-ink-600">Show a bit of everything nearby.</span></span>
            {answers.openToAnything && <Check className="w-4 h-4 text-forest-700" aria-hidden="true" />}
          </button>
        </fieldset>}

        {step === 1 && <div className="space-y-4">
          <h1 id="question-title" className="display text-2xl sm:text-3xl font-semibold text-ink-900">Any Favorite Books or Authors?</h1>
          <p className="text-sm text-ink-600 -mt-2">Optional. When a neighbor lists one of these, it goes to the front of your deck.</p>
          <form className="flex gap-2" onSubmit={event => { event.preventDefault(); addFavorite(); }}>
            <label className="flex-1"><span className="sr-only">Favorite Book or Author</span>
              <input className="input" maxLength={100} value={favorite} onChange={event => setFavorite(event.target.value)} placeholder="For example, Circe or Andy Weir" /></label>
            <button className="btn-secondary px-3.5" disabled={!favorite.trim()}><Plus className="w-4 h-4" />Add</button>
          </form>
          {answers.favorites.length > 0 && <ul className="flex flex-wrap gap-2" aria-label="Your favorites">
            {answers.favorites.map(item => <li key={item} className="chip pr-2">{item}
              <button type="button" className="rounded-full p-0.5 hover:bg-paper-100" aria-label={`Remove ${item}`} onClick={() => update({ favorites: answers.favorites.filter(value => value !== item) })}><X className="w-3.5 h-3.5" /></button></li>)}
          </ul>}
        </div>}

        {step === 2 && <fieldset className="space-y-4">
          <legend id="question-title" className="display text-2xl sm:text-3xl font-semibold text-ink-900">How Do You Want to Get Books?</legend>
          <div className="grid gap-2.5" role="radiogroup" aria-labelledby="question-title">
            {MODES.map(([value, label, help, Icon]) => <button key={value} type="button" role="radio" aria-checked={answers.mode === value} onClick={() => update({ mode: value })}
              className={`flex items-center gap-3 text-left rounded-xl border p-4 transition ${answers.mode === value ? 'border-forest-700 bg-forest-50 ring-1 ring-forest-700' : 'border-paper-200 bg-white hover:border-paper-300'}`}>
              <span className="w-10 h-10 rounded-full bg-paper-100 text-forest-700 grid place-items-center shrink-0"><Icon className="w-5 h-5" aria-hidden="true" /></span>
              <span className="flex-1"><span className="block font-medium text-ink-900">{label}</span><span className="block text-sm text-ink-600">{help}</span></span>
              {answers.mode === value && <Check className="w-4 h-4 text-forest-700" aria-hidden="true" />}
            </button>)}
          </div>
        </fieldset>}

        {error && <p role="alert" className="alert-error">{error}</p>}
        <div className="flex items-center gap-2 pt-2">
          {step > 0 && <button type="button" className="btn-ghost" onClick={() => setStep(step - 1)} disabled={busy}><ArrowLeft className="w-4 h-4" />Back</button>}
          <span className="flex-1" />
          <button type="button" className="btn-ghost" onClick={skip} disabled={busy}>Skip</button>
          <button type="button" className="btn-primary min-w-[8rem]" onClick={advance} disabled={busy}>{busy ? 'Saving…' : step < 2 ? 'Continue' : editing ? 'Save Interests' : 'Finish'}</button>
        </div>
      </section>

      : <section className="card p-6 sm:p-8 space-y-5 text-center" aria-labelledby="done-title">
        <span className="inline-grid place-items-center w-14 h-14 rounded-full bg-forest-50 text-forest-700 mx-auto"><Compass className="w-7 h-7" /></span>
        <div className="space-y-2">
          <h1 id="done-title" className="display text-3xl font-semibold text-ink-900">You’re All Set</h1>
          <p className="text-ink-600">{picked.length ? `We’ll show ${listJoin(picked)} first, and still mix in other books nearby.` : 'Discover will show a mix of everything nearby.'} You can change this anytime in Account under Settings.</p>
        </div>
        <div className="rounded-xl bg-paper-100/70 p-4 text-left text-sm text-ink-700">
          <p className="font-semibold text-ink-900">Take a 1-Minute Tour?</p>
          <p className="mt-1">We’ll point out how to browse, save, list a book and message a neighbor. The tour never saves, sends or posts anything for you.</p>
        </div>
        {error && <p role="alert" className="alert-error text-left">{error}</p>}
        <div className="flex flex-col sm:flex-row gap-2 justify-center">
          <button type="button" className="btn-primary px-6" onClick={startTour} disabled={busy}>Start the Tour</button>
          <button type="button" className="btn-secondary px-6" onClick={skipTour} disabled={busy}>Skip Tour</button>
        </div>
      </section>}
    </div>
  </main>;
}

const listJoin = items => (items.length <= 2 ? items.join(' and ') : `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`);
