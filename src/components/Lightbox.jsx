import { useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, X } from 'lucide-react';
import { CoverImage } from './BookCover';

// Full-screen viewer showing the complete image (no cropping).
export default function Lightbox({ items, start = 0, title, author, onClose }) {
  const [index, setIndex] = useState(start);
  const closeRef = useRef(null);
  const total = items.length;
  const go = step => setIndex(current => (current + step + total) % total);
  useEffect(() => {
    const previous = document.activeElement;
    closeRef.current?.focus();
    const onKey = event => {
      if (event.key === 'Escape') onClose();
      if (event.key === 'ArrowRight' && total > 1) go(1);
      if (event.key === 'ArrowLeft' && total > 1) go(-1);
    };
    window.addEventListener('keydown', onKey);
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { window.removeEventListener('keydown', onKey); document.body.style.overflow = overflow; previous?.focus?.(); };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const item = items[index];
  return <div role="dialog" aria-modal="true" aria-label={`Photos of ${title}`} className="fixed inset-0 z-[60] bg-ink-900/95 flex flex-col">
    <div className="flex items-center justify-between p-3 text-ivory">
      <p className="text-sm">{item?.kind === 'catalog' ? 'Catalog cover' : 'Seller photo'} · {index + 1} of {total}</p>
      <button ref={closeRef} className="btn-icon text-ivory hover:bg-white/10" aria-label="Close photo viewer" onClick={onClose}><X className="w-6 h-6" /></button>
    </div>
    <div className="relative flex-1 min-h-0 px-2 pb-4">
      <CoverImage key={item?.src} src={item?.src} title={title} author={author} fit="contain" compact={false} className="w-full h-full bg-transparent" alt={`${title}, ${item?.kind === 'catalog' ? 'catalog cover' : `seller photo ${index + 1}`}`} />
      {total > 1 && <>
        <button className="absolute left-3 top-1/2 -translate-y-1/2 btn-icon bg-white/15 text-ivory hover:bg-white/25" aria-label="Previous photo" onClick={() => go(-1)}><ChevronLeft className="w-6 h-6" /></button>
        <button className="absolute right-3 top-1/2 -translate-y-1/2 btn-icon bg-white/15 text-ivory hover:bg-white/25" aria-label="Next photo" onClick={() => go(1)}><ChevronRight className="w-6 h-6" /></button>
      </>}
    </div>
  </div>;
}
