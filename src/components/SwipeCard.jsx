import { conditionLabel } from '../store';
import { useImperativeHandle, useRef, useState } from 'react';
import { Heart, X, MapPin, Sparkles } from 'lucide-react';
import PhotoCarousel from './PhotoCarousel';
import { distanceLabel, priceLabel } from './BookCard';
import { dragFeedback, lockAxis, swipeOutcome } from '../lib/swipe';

const reducedMotion = () => typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches;

// One listing in the deck. Drag with touch or mouse; release past the threshold to decide.
// A drag can start anywhere on the card (including the photo tap zones); the click that
// follows a drag is swallowed so it never changes the photo or opens details. The expand
// button is marked data-no-swipe, and vertical movement is left to page scrolling.
export default function SwipeCard({ book, distance, wishlistMatch, reason, onDecide, onOpen, ref }) {
  const card = useRef(null);
  const drag = useRef(null);
  const suppressClick = useRef(false);
  const [offset, setOffset] = useState(0);
  const [animating, setAnimating] = useState(false);
  const [leaving, setLeaving] = useState(null);

  const fly = decision => {
    if (leaving) return;
    setLeaving(decision);
    if (reducedMotion()) { onDecide(decision); return; }
    const width = card.current?.offsetWidth || 360;
    setAnimating(true);
    setOffset((decision === 'saved' ? 1 : -1) * (width * 1.5 + 80));
    setTimeout(() => onDecide(decision), 240);
  };
  useImperativeHandle(ref, () => ({ swipe: fly }));

  const onPointerDown = event => {
    if (leaving || (event.pointerType === 'mouse' && event.button !== 0)) return;
    if (event.target.closest('[data-no-swipe], input, textarea, select')) return;
    drag.current = { x: event.clientX, y: event.clientY, t: performance.now(), axis: null, id: event.pointerId };
    setAnimating(false);
  };
  const onPointerMove = event => {
    const state = drag.current;
    if (!state || state.id !== event.pointerId) return;
    const dx = event.clientX - state.x;
    const dy = event.clientY - state.y;
    if (!state.axis) {
      state.axis = lockAxis(dx, dy);
      if (state.axis === 'x') card.current?.setPointerCapture?.(event.pointerId);
      if (state.axis === 'y') { drag.current = null; return; }
    }
    if (state.axis === 'x') { event.preventDefault(); setOffset(dx); }
  };
  const onPointerEnd = event => {
    const state = drag.current;
    drag.current = null;
    if (!state || state.axis !== 'x') return;
    suppressClick.current = true;
    setTimeout(() => { suppressClick.current = false; }, 0);
    const dx = event.clientX - state.x;
    const outcome = event.type === 'pointercancel' ? null : swipeOutcome({ dx, elapsed: performance.now() - state.t, width: card.current?.offsetWidth || 360 });
    if (outcome) fly(outcome);
    else { setAnimating(true); setOffset(0); }
  };

  const feedback = dragFeedback(offset, card.current?.offsetWidth || 360);
  const style = { transform: `translate3d(${offset}px,0,0) rotate(${feedback.rotate}deg)`, opacity: leaving && reducedMotion() ? 0 : 1 };
  return <article ref={card} aria-roledescription="book card" aria-label={`${book.title} by ${book.author}`}
    className={`deck-card absolute inset-0 rounded-[1.75rem] overflow-hidden bg-ink-900 shadow-lift ${animating ? 'is-animating' : ''}`} style={style}
    onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerEnd} onPointerCancel={onPointerEnd}
    onClickCapture={event => { if (suppressClick.current) { event.preventDefault(); event.stopPropagation(); suppressClick.current = false; } }}
    onDragStart={event => event.preventDefault()}
    onTransitionEnd={() => setAnimating(false)}>
    <PhotoCarousel book={book} variant="deck" className="absolute inset-0" />
    <div className="pointer-events-none absolute inset-x-0 bottom-0 h-3/5 bg-gradient-to-t from-ink-900/95 via-ink-900/55 to-transparent" />
    {/* Drag feedback */}
    <div className="deck-stamp pointer-events-none absolute top-16 left-5 -rotate-12 rounded-xl border-[3px] border-forest-300 text-forest-200 bg-forest-900/30 px-3 py-1 text-2xl font-black tracking-wider" style={{ opacity: feedback.direction === 'saved' ? feedback.strength : 0 }} aria-hidden="true">SAVE</div>
    <div className="deck-stamp pointer-events-none absolute top-16 right-5 rotate-12 rounded-xl border-[3px] border-white/80 text-white bg-ink-900/30 px-3 py-1 text-2xl font-black tracking-wider" style={{ opacity: feedback.direction === 'passed' ? feedback.strength : 0 }} aria-hidden="true">PASS</div>
    <div className="absolute inset-x-0 bottom-0 p-5 pt-10 text-ivory">
      <div className="flex flex-wrap gap-1.5 mb-2.5">
        {wishlistMatch && <span className="badge bg-clay-500 text-white"><Sparkles className="w-3 h-3" />On Your Wishlist</span>}
        {reason === 'interest' && <span className="badge bg-forest-700 text-ivory"><Sparkles className="w-3 h-3" />Matches Your Interests</span>}
        {reason === 'explore' && <span className="badge bg-white/20 text-white">Something Different</span>}
        {book.status === 'requested' && <span className="badge bg-white/20 text-white">Others Have Asked</span>}
      </div>
      <button type="button" onClick={() => onOpen(book)} className="text-left block focus-visible:outline-white">
        <h2 className="display text-[1.75rem] leading-[1.1] font-semibold line-clamp-3">{book.title}</h2>
        <p className="text-ivory/80 mt-1 truncate">{book.author}</p>
      </button>
      <p className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-ivory/90">
        <span className="font-semibold text-ivory text-base">{book.exchangeMode === 'sale' ? priceLabel(book) : 'Book Swap'}</span>
        {book.condition && <span>{conditionLabel(book.condition)}</span>}
        {distance !== undefined && <span className="inline-flex items-center gap-1"><MapPin className="w-3.5 h-3.5" />{distanceLabel(distance)}</span>}
      </p>
    </div>
    <span className="sr-only">{leaving === 'saved' ? 'Saved' : leaving === 'passed' ? 'Passed' : ''}</span>
    {/* Icons echo the stamps for color-independent feedback */}
    {feedback.strength > 0.15 && <span className="pointer-events-none absolute inset-0 grid place-items-center" aria-hidden="true">
      {feedback.direction === 'saved' ? <Heart className="w-20 h-20 text-white/80 fill-clay-500/80" style={{ opacity: feedback.strength }} /> : <X className="w-20 h-20 text-white/80" style={{ opacity: feedback.strength }} />}
    </span>}
  </article>;
}
