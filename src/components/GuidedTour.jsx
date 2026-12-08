import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowLeft, ArrowRight, Camera, Heart, MessageCircle, Search, X } from 'lucide-react';
import { useViewer } from '../lib/viewer';
import { getNearbyBooks, saveOnboarding } from '../store';
import { reportError } from '../lib/cloud';

// A short tour over the real interface. Each step opens its page, finds the control marked
// with data-tour="…", and highlights it. A transparent layer covers the page while the tour
// runs, so nothing underneath can be clicked: the tour never saves, sends or publishes.
// When there is nothing to point at (for example, no listings nearby yet), the step shows
// a clearly labeled illustration instead.

const reducedMotion = () => typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches;
const MARGIN = 12;
const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

function buildSteps(user) {
  // A real listing to show the contact button on, if this reader can see one.
  const sample = user ? getNearbyBooks(user.lat, user.lng, 25).find(book => book.ownerId !== user.id) : null;
  return [
    { id: 'discover', path: '/', targets: ['deck-card', 'deck-empty'], visual: 'card', title: 'Discover Books Nearby',
      body: 'Each card is a neighbor’s listing. Tap the left or right edge of the photo to browse the seller’s photos, or tap the title for details.' },
    { id: 'decide', path: '/', targets: ['deck-actions', 'deck-empty'], visual: 'decide', title: 'Save or Pass',
      body: 'Swipe Right or select Save when a book interests you. Swipe Left or select Pass to see the next one. Undo brings a book back.' },
    { id: 'shelves', path: '/shelves?tab=saved', targets: ['shelf-tabs'], title: 'Everything in Shelves',
      body: 'Books you save, your wishlist, your reading shelf and your own listings live here, on every device.' },
    { id: 'post', path: '/post', targets: ['post-lookup', 'post-steps'], visual: 'post', title: 'List a Book in a Minute',
      body: 'Look up your book by title, author or ISBN to fill in the details, add photos of your copy, then choose to sell or swap.' },
    { id: 'contact', path: sample ? `/book/${sample.id}` : '/', targets: sample ? ['contact'] : [], visual: 'contact', title: 'Contact the Owner',
      body: 'Open any listing to ask to buy it or offer a swap. Nothing is sent until you select the button yourself.' },
    { id: 'messages', path: '/messages', targets: ['nav-messages'], title: 'Continue in Messages',
      body: 'Each request becomes a conversation where you agree on a time and a public place to meet.' },
  ];
}

// The first matching control that is actually on screen (mobile and desktop layouts each
// have their own navigation, and only one is visible).
function findTarget(names) {
  for (const name of names) {
    const found = [...document.querySelectorAll(`[data-tour~="${name}"]`)].find(el => {
      const box = el.getBoundingClientRect();
      return box.width > 0 && box.height > 0 && getComputedStyle(el).visibility !== 'hidden';
    });
    if (found) return found;
  }
  return null;
}

export default function GuidedTour({ returnTo, onStep, onEnd }) {
  const viewer = useViewer();
  const navigate = useNavigate();
  const [steps] = useState(() => buildSteps(viewer.user));
  const [index, setIndex] = useState(0);
  const [target, setTarget] = useState(null); // Element, 'none', or null while looking
  const [rect, setRect] = useState(null);
  const [viewport, setViewport] = useState(() => ({ w: window.innerWidth, h: window.innerHeight }));
  const [cardHeight, setCardHeight] = useState(0);
  const card = useRef(null);
  const heading = useRef(null);
  const returnFocus = useRef(document.activeElement);
  const step = steps[index];
  const last = index === steps.length - 1;

  const finish = useCallback(status => {
    saveOnboarding({ tour: status }).catch(reportError);
    onEnd();
    navigate(returnTo);
    setTimeout(() => returnFocus.current?.isConnected && returnFocus.current.focus?.(), 0);
  }, [navigate, onEnd, returnTo]);
  const go = useCallback(delta => setIndex(current => clamp(current + delta, 0, steps.length - 1)), [steps.length]);

  // Signing out ends the tour.
  useEffect(() => { if (!viewer.user) onEnd(); }, [viewer.user, onEnd]);
  useEffect(() => { onStep(step.id); }, [step.id, onStep]);

  // Open the step's page, then wait briefly for its control to appear.
  useEffect(() => {
    setTarget(null); setRect(null); setCardHeight(0);
    if (`${window.location.pathname}${window.location.search}` !== step.path) navigate(step.path);
    if (!step.targets.length) { setTarget('none'); return undefined; }
    let tries = 0;
    const timer = setInterval(() => {
      const element = findTarget(step.targets);
      if (element) {
        clearInterval(timer);
        const box = element.getBoundingClientRect();
        if (box.top < 0 || box.bottom > window.innerHeight) element.scrollIntoView({ block: 'center', behavior: reducedMotion() ? 'auto' : 'smooth' });
        setTarget(element);
      } else if (++tries >= 20) { clearInterval(timer); setTarget('none'); }
    }, 80);
    return () => clearInterval(timer);
  }, [index]); // eslint-disable-line react-hooks/exhaustive-deps

  // Follow the control as the page scrolls, resizes or finishes loading.
  useLayoutEffect(() => {
    const measure = () => {
      setViewport(current => (current.w === window.innerWidth && current.h === window.innerHeight ? current : { w: window.innerWidth, h: window.innerHeight }));
      if (!(target instanceof Element)) return;
      let element = target;
      if (!element.isConnected) { element = findTarget(step.targets); if (element) setTarget(element); else return; }
      const box = element.getBoundingClientRect();
      setRect(current => (current && current.top === box.top && current.left === box.left && current.width === box.width && current.height === box.height
        ? current : { top: box.top, left: box.left, width: box.width, height: box.height }));
    };
    measure();
    const timer = setInterval(measure, 250);
    window.addEventListener('resize', measure);
    window.addEventListener('scroll', measure, true);
    return () => { clearInterval(timer); window.removeEventListener('resize', measure); window.removeEventListener('scroll', measure, true); };
  }, [target, step.targets]);

  useLayoutEffect(() => {
    const height = card.current?.offsetHeight || 0;
    if (height && height !== cardHeight) setCardHeight(height);
  });
  // Move focus into the tour on every step so keyboard and screen-reader users follow it.
  // (The card is measured hidden first; focus it once it's visible.)
  const ready = target !== null;
  const shown = ready && cardHeight > 0;
  useEffect(() => { if (shown) heading.current?.focus({ preventScroll: true }); }, [shown, index]);
  // If the page underneath removes the element that had focus (for example, the button
  // that started the tour), bring focus back so it never drops out of the tour.
  useEffect(() => {
    if (!shown) return undefined;
    const timer = setInterval(() => { if (card.current && !card.current.contains(document.activeElement)) heading.current?.focus({ preventScroll: true }); }, 200);
    return () => clearInterval(timer);
  }, [shown]);

  // Keyboard: ← and → move between steps, Escape skips, Tab stays inside the tour.
  useEffect(() => {
    const onKey = event => {
      if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); finish('dismissed'); return; }
      if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
        event.preventDefault(); event.stopPropagation();
        if (event.key === 'ArrowLeft') go(-1); else if (last) finish('completed'); else go(1);
        return;
      }
      if (event.key === 'Tab' && card.current) {
        const items = [...card.current.querySelectorAll('button:not([disabled])')];
        if (!items.length) return;
        const first = items[0], end = items[items.length - 1];
        if (!card.current.contains(document.activeElement)) { event.preventDefault(); first.focus(); }
        else if (event.shiftKey && (document.activeElement === first || document.activeElement === heading.current)) { event.preventDefault(); end.focus(); }
        else if (!event.shiftKey && document.activeElement === end) { event.preventDefault(); first.focus(); }
        return;
      }
      // Keys pressed outside the tour (focus can't normally get there) are ignored.
      if (card.current && !card.current.contains(event.target)) { event.preventDefault(); event.stopPropagation(); }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [finish, go, last]);

  const { w: vw, h: vh } = viewport;
  const placeholder = target instanceof Element && target.matches('[data-tour~="deck-empty"]');
  const showVisual = ready && step.visual && (target === 'none' || placeholder);
  // Highlight box, kept inside the screen so it stays visible.
  let spot = null;
  if (rect && target instanceof Element) {
    const top = clamp(rect.top - 6, 4, vh - 4), bottom = clamp(rect.top + rect.height + 6, 4, vh - 4);
    const left = clamp(rect.left - 6, 4, vw - 4), right = clamp(rect.left + rect.width + 6, 4, vw - 4);
    if (bottom - top > 8 && right - left > 8) spot = { top, left, width: right - left, height: bottom - top };
  }
  // Tooltip placement: below or above the highlight, then beside it; on small screens a
  // full-width card at the top or bottom, whichever side the highlight isn't on.
  const mobile = vw < 640;
  const width = mobile ? vw - MARGIN * 2 : Math.min(368, vw - MARGIN * 2);
  const height = Math.min(cardHeight || 240, vh - MARGIN * 2);
  let top = (vh - height) / 2, left = (vw - width) / 2;
  if (spot) {
    const centerY = spot.top + spot.height / 2;
    if (mobile) { left = MARGIN; top = centerY > vh / 2 ? MARGIN : vh - height - MARGIN; }
    else {
      left = clamp(spot.left + spot.width / 2 - width / 2, MARGIN, vw - width - MARGIN);
      if (spot.top + spot.height + 14 + height <= vh - MARGIN) top = spot.top + spot.height + 14;
      else if (spot.top - 14 - height >= MARGIN) top = spot.top - 14 - height;
      else if (spot.left + spot.width + 14 + width <= vw - MARGIN) { left = spot.left + spot.width + 14; top = clamp(spot.top, MARGIN, vh - height - MARGIN); }
      else if (spot.left - 14 - width >= MARGIN) { left = spot.left - 14 - width; top = clamp(spot.top, MARGIN, vh - height - MARGIN); }
      else top = vh - height - MARGIN;
    }
  }
  const motion = reducedMotion() ? '' : 'transition-all duration-200 ease-out';

  return <div className="fixed inset-0 z-[70]" data-guided-tour="">
    {/* Covers the page so nothing underneath can be clicked during the tour. */}
    <div className={`absolute inset-0 ${spot ? '' : 'bg-ink-900/55'}`} aria-hidden="true" />
    {spot && <div aria-hidden="true" data-tour-highlight="" className={`pointer-events-none fixed rounded-2xl ring-[3px] ring-clay-400 ${motion}`}
      style={{ ...spot, boxShadow: '0 0 0 4px rgba(255,255,255,0.9), 0 0 0 9999px rgba(30,36,49,0.55)' }} />}
    {/* While a step is still loading, keep a way out of the tour. */}
    {!shown && <button type="button" className="btn-secondary text-sm fixed bottom-4 right-4 shadow-lift" onClick={() => finish('dismissed')}>Skip Tour</button>}
    {ready && <div ref={card} role="dialog" aria-modal="true" aria-labelledby="tour-title" aria-describedby="tour-body"
      className={`fixed card p-5 overflow-y-auto shadow-lift ${motion}`}
      style={{ top, left, width, maxHeight: vh - MARGIN * 2, visibility: cardHeight ? 'visible' : 'hidden' }}>
      <div className="flex items-center gap-3 mb-2">
        <p className="eyebrow flex-1">Tour · Step {index + 1} of {steps.length}</p>
        <button type="button" className="btn-icon -mr-2 -mt-1" aria-label="Skip Tour" onClick={() => finish('dismissed')}><X className="w-4 h-4" /></button>
      </div>
      <div className="flex gap-1 mb-3" aria-hidden="true">{steps.map((item, i) => <span key={item.id} className={`h-1 flex-1 rounded-full ${i <= index ? 'bg-forest-700' : 'bg-paper-200'}`} />)}</div>
      <h2 id="tour-title" ref={heading} tabIndex={-1} className="display text-xl font-semibold text-ink-900 outline-none">{step.title}</h2>
      <div id="tour-body" className="mt-1.5 space-y-3">
        <p className="text-sm text-ink-700">{step.body}</p>
        {showVisual && <TourVisual kind={step.visual} />}
      </div>
      <div className="mt-4 flex items-center gap-2">
        <button type="button" className="btn-ghost text-sm px-2.5" onClick={() => finish('dismissed')}>Skip Tour</button>
        <span className="flex-1" />
        {index > 0 && <button type="button" className="btn-secondary text-sm px-3 py-1.5" onClick={() => go(-1)}><ArrowLeft className="w-4 h-4" />Back</button>}
        {last
          ? <button type="button" className="btn-primary text-sm px-4 py-1.5" onClick={() => finish('completed')}>Finish</button>
          : <button type="button" className="btn-primary text-sm px-4 py-1.5" onClick={() => go(1)}>Next<ArrowRight className="w-4 h-4" /></button>}
      </div>
    </div>}
  </div>;
}

// Illustrations for steps with nothing real to point at. Always labeled as examples.
function TourVisual({ kind }) {
  return <figure data-tour-visual="" className="rounded-xl border border-dashed border-paper-300 bg-paper-50 p-3">
    <figcaption className="eyebrow mb-2">Tour Illustration · Not a Real Listing</figcaption>
    {kind === 'card' && <div className="relative mx-auto w-40 h-52 rounded-2xl overflow-hidden bg-gradient-to-br from-forest-700 to-ink-800 text-ivory shadow-soft" aria-hidden="true">
      <div className="absolute top-2 inset-x-2 flex gap-1"><span className="h-1 flex-1 rounded-full bg-white" /><span className="h-1 flex-1 rounded-full bg-white/40" /><span className="h-1 flex-1 rounded-full bg-white/40" /></div>
      <span className="absolute inset-y-0 left-0 w-1/4 grid place-items-center text-white/70 text-xs">‹</span>
      <span className="absolute inset-y-0 right-0 w-1/4 grid place-items-center text-white/70 text-xs">›</span>
      <div className="absolute inset-x-0 bottom-0 p-3"><p className="display font-semibold leading-tight">Example Title</p><p className="text-xs text-ivory/80">Example Author · $8</p></div>
    </div>}
    {kind === 'card' && <p className="text-xs text-paper-600 mt-2 text-center">No books are listed near you yet. When neighbors list some, they appear as cards like this.</p>}
    {kind === 'decide' && <div className="flex items-center justify-center gap-6 py-1" aria-hidden="true">
      <div className="text-center"><span className="w-12 h-12 rounded-full bg-white border border-paper-200 grid place-items-center mx-auto"><X className="w-6 h-6 text-ink-700" /></span><span className="block text-xs mt-1 text-paper-700">← Pass</span></div>
      <div className="text-center"><span className="w-12 h-12 rounded-full bg-clay-500 grid place-items-center mx-auto"><Heart className="w-6 h-6 text-white" /></span><span className="block text-xs mt-1 text-paper-700">Save →</span></div>
    </div>}
    {kind === 'post' && <div className="space-y-2" aria-hidden="true">
      <div className="input flex items-center gap-2 text-paper-500 text-sm"><Search className="w-4 h-4" />Title, Author or ISBN</div>
      <div className="flex gap-2 text-xs"><span className="chip py-1"><Camera className="w-3.5 h-3.5" />Photos</span><span className="chip py-1">Sell</span><span className="chip py-1">Swap</span></div>
    </div>}
    {kind === 'contact' && <div className="space-y-2" aria-hidden="true">
      <div className="btn-primary w-full text-sm pointer-events-none"><MessageCircle className="w-4 h-4" />Ask to Buy · $8</div>
      <p className="text-xs text-paper-600 text-center">There are no listings near you yet. On a real listing, this button sends your request to the owner.</p>
    </div>}
  </figure>;
}
