import { useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, Expand } from 'lucide-react';
import { CoverFallback, CoverImage } from './BookCover';
import Lightbox from './Lightbox';
import { listingImages } from '../lib/images';

const kindLabel = kind => (kind === 'catalog' ? 'Catalog Cover' : 'Seller Photo');

// variant "deck": tap the left/right edge to change photo (the card itself swipes).
// variant "detail": scroll-snap gallery with arrows and thumbnails.
export default function PhotoCarousel({ book, variant = 'detail', className = '', index: controlled, onIndexChange }) {
  const { items } = listingImages(book);
  const [own, setOwn] = useState(0);
  const index = Math.min(controlled ?? own, Math.max(items.length - 1, 0));
  const setIndex = value => { const next = (value + items.length) % items.length; setOwn(next); onIndexChange?.(next); };
  const [viewer, setViewer] = useState(null);
  const track = useRef(null);
  useEffect(() => { setOwn(0); }, [book?.id]);

  if (!items.length) return <CoverFallback title={book?.title} author={book?.author} compact={false} className={`${className}`} />;
  const item = items[index];
  const label = `${kindLabel(item.kind)} ${index + 1} of ${items.length}`;

  if (variant === 'deck') {
    return <div className={`${/(^|\s)absolute(\s|$)/.test(className) ? '' : 'relative '}${className}`}>
      <CoverImage key={item.src} src={item.src} title={book.title} author={book.author} compact={false} className="absolute inset-0" alt={`${book.title}: ${label.toLowerCase()}`} />
      {items.length > 1 && <div className="photo-dots absolute top-3 inset-x-3 flex gap-1.5" aria-hidden="true">
        {items.map((photo, i) => <span key={photo.src} className={`h-1 flex-1 rounded-full ${i === index ? 'bg-white' : 'bg-white/40'}`} />)}
      </div>}
      {items.length > 1 && <>
        <button type="button" className="absolute left-0 top-0 bottom-1/3 w-1/3 flex items-center justify-start pl-2 text-white/0 hover:text-white/90 focus-visible:text-white" aria-label={`Previous photo (${label})`} onClick={() => setIndex(index - 1)}><ChevronLeft className="w-8 h-8 drop-shadow" /></button>
        <button type="button" className="absolute right-0 top-0 bottom-1/3 w-1/3 flex items-center justify-end pr-2 text-white/0 hover:text-white/90 focus-visible:text-white" aria-label={`Next photo (${label})`} onClick={() => setIndex(index + 1)}><ChevronRight className="w-8 h-8 drop-shadow" /></button>
      </>}
      <span className="absolute top-6 left-3 badge bg-ink-900/55 text-white backdrop-blur-sm">{items.length > 1 ? `${index + 1}/${items.length} · ` : ''}{kindLabel(item.kind)}</span>
      <button type="button" data-no-swipe className="absolute top-5 right-3 btn-icon w-9 h-9 bg-ink-900/45 text-white hover:bg-ink-900/65" aria-label="View full photo" onClick={() => setViewer(index)}><Expand className="w-4 h-4" /></button>
      {viewer !== null && <Lightbox items={items} start={viewer} title={book.title} author={book.author} onClose={() => setViewer(null)} />}
    </div>;
  }

  const scrollTo = i => {
    const next = (i + items.length) % items.length;
    track.current?.children[next]?.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'nearest', inline: 'start' });
    setIndex(next);
  };
  const onScroll = () => {
    const el = track.current;
    if (!el) return;
    const next = Math.round(el.scrollLeft / el.clientWidth);
    if (next !== index && next >= 0 && next < items.length) { setOwn(next); onIndexChange?.(next); }
  };
  return <div className={className}>
    <div className="relative rounded-2xl overflow-hidden bg-paper-100 aspect-[4/5]">
      <div ref={track} onScroll={onScroll} className="absolute inset-0 flex overflow-x-auto snap-x snap-mandatory scrollbar-hide" aria-roledescription="carousel" aria-label={`Photos of ${book.title}`}>
        {items.map((photo, i) => <button key={photo.src} type="button" className="relative shrink-0 w-full h-full snap-start" aria-label={`Open ${kindLabel(photo.kind).toLowerCase()} ${i + 1} of ${items.length} full screen`} onClick={() => setViewer(i)}>
          <CoverImage src={photo.src} title={book.title} author={book.author} compact={false} className="absolute inset-0" alt="" />
        </button>)}
      </div>
      <span className="absolute top-3 left-3 badge bg-ink-900/60 text-white backdrop-blur-sm pointer-events-none" aria-live="polite">{label}</span>
      <button type="button" className="absolute top-2 right-2 btn-icon w-9 h-9 bg-ink-900/45 text-white hover:bg-ink-900/65" aria-label="View full photo" onClick={() => setViewer(index)}><Expand className="w-4 h-4" /></button>
      {items.length > 1 && <>
        <button type="button" className="absolute left-2 top-1/2 -translate-y-1/2 btn-icon bg-white/85 text-ink-800 shadow hover:bg-white" aria-label="Previous photo" onClick={() => scrollTo(index - 1)}><ChevronLeft className="w-5 h-5" /></button>
        <button type="button" className="absolute right-2 top-1/2 -translate-y-1/2 btn-icon bg-white/85 text-ink-800 shadow hover:bg-white" aria-label="Next photo" onClick={() => scrollTo(index + 1)}><ChevronRight className="w-5 h-5" /></button>
        <div className="absolute bottom-3 inset-x-0 flex justify-center gap-1.5" aria-hidden="true">{items.map((photo, i) => <span key={photo.src} className={`h-1.5 rounded-full ${i === index ? 'w-5 bg-white' : 'w-1.5 bg-white/60'}`} />)}</div>
      </>}
    </div>
    {items.length > 1 && <div className="flex gap-2 mt-3 overflow-x-auto scrollbar-hide" role="group" aria-label="Choose photo">
      {items.map((photo, i) => <button key={photo.src} type="button" aria-label={`Show ${kindLabel(photo.kind).toLowerCase()} ${i + 1}`} aria-current={i === index} onClick={() => scrollTo(i)}
        className={`relative shrink-0 w-14 h-[4.5rem] rounded-lg overflow-hidden ring-2 transition ${i === index ? 'ring-forest-600' : 'ring-transparent opacity-75 hover:opacity-100'}`}>
        <CoverImage src={photo.src} title={book.title} author={book.author} compact className="absolute inset-0" alt="" />
      </button>)}
    </div>}
    {viewer !== null && <Lightbox items={items} start={viewer} title={book.title} author={book.author} onClose={() => setViewer(null)} />}
  </div>;
}
