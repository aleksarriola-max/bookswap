import { Link } from 'react-router-dom';
import { Heart } from 'lucide-react';
import Cover from './BookCover';

export const priceLabel = book => (book.exchangeMode === 'sale' ? `$${Number(book.askPrice || 0).toFixed(2)}` : 'Swap');
export const distanceLabel = km => (km === undefined || km === null ? '' : km < 1 ? `${Math.max(100, Math.round(km * 10) * 100)} m` : `${km.toFixed(1)} km`);

// Back-compatible thumbnail used by messages and older screens.
export function BookCover({ book, size = 'md' }) {
  const dims = size === 'lg' ? 'w-24 h-36' : size === 'shelf' ? 'w-28 h-40' : 'w-12 h-[4.5rem]';
  return <Cover book={book} className={`${dims} rounded-md shadow-book shrink-0`} />;
}

// Photo-first tile for grids.
export function BookTile({ book, distance, saved, onOpen }) {
  return <Link to={`/book/${book.id}`} onClick={onOpen ? () => onOpen(book) : undefined} className="group block focus-visible:outline-none">
    <div className="relative aspect-[3/4] rounded-xl overflow-hidden shadow-soft ring-1 ring-paper-200/70 group-focus-visible:ring-2 group-focus-visible:ring-forest-600">
      <Cover book={book} className="absolute inset-0 transition-transform duration-300 group-hover:scale-[1.03]" compact={false} />
      <span className="absolute bottom-2 left-2 badge bg-white/95 text-ink-900 shadow-sm">{priceLabel(book)}</span>
      {book.isDemo && <span className="absolute top-2 left-2 badge bg-[#EEF1F8] text-[#2E3B63]">Sample</span>}
      {saved && <span className="absolute top-2 right-2 w-7 h-7 rounded-full bg-white/95 grid place-items-center shadow-sm" aria-label="Saved"><Heart className="w-3.5 h-3.5 fill-clay-500 text-clay-500" /></span>}
      {book.status === 'requested' && <span className="absolute bottom-2 right-2 badge bg-ink-900/70 text-white">Requested</span>}
    </div>
    <p className="display mt-2 font-semibold text-ink-900 leading-snug line-clamp-2">{book.title}</p>
    <p className="text-sm text-paper-600 truncate">{book.author}{distance !== undefined ? ` · ${distanceLabel(distance)}` : ''}</p>
  </Link>;
}

// Compact row used in lists and map previews.
export default function BookCard({ book, distance, onOpen }) {
  return <Link to={`/book/${book.id}`} onClick={onOpen ? () => onOpen(book) : undefined} className="card flex gap-3.5 p-3 hover:border-paper-300 transition-colors">
    <Cover book={book} className="w-16 h-[5.5rem] rounded-md shadow-book shrink-0" />
    <div className="min-w-0 flex-1 py-0.5">
      <p className="display font-semibold text-ink-900 leading-snug line-clamp-2">{book.title}</p>
      <p className="text-sm text-paper-600 truncate">{book.author}</p>
      <p className="text-sm text-ink-700 mt-1.5"><span className="font-semibold">{book.exchangeMode === 'sale' ? priceLabel(book) : 'Book swap'}</span>{book.condition ? ` · ${book.condition}` : ''}{distance !== undefined ? ` · ${distanceLabel(distance)}` : ''}</p>
      {book.isDemo && <span className="badge bg-[#EEF1F8] text-[#2E3B63] mt-1.5">Sample listing</span>}
    </div>
  </Link>;
}
