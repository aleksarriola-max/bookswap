import { useState } from 'react';
import { listingImages, palette } from '../lib/images';

// Designed stand-in when a book has no seller photo or catalog art (or the image fails).
export function CoverFallback({ title = 'Untitled', author = '', className = '', compact = false }) {
  const { bg, ink } = palette(title);
  return <div className={`cover-fallback flex flex-col justify-between overflow-hidden ${compact ? 'p-2' : 'px-6 pt-16 pb-8'} ${className}`} style={{ '--cover-bg': bg, '--cover-ink': ink }} aria-hidden="true">
    <div className="space-y-1"><div className="rule" /><div className="rule w-2/3" /></div>
    <p className={`display font-semibold leading-tight ${compact ? 'text-[11px] line-clamp-4' : 'text-xl line-clamp-5'}`}>{title}</p>
    <p className={`opacity-80 truncate ${compact ? 'text-[9px]' : 'text-xs'}`}>{author}</p>
  </div>;
}

// A single image that degrades to the designed fallback if it is slow to fail or broken.
export function CoverImage({ src, title, author, className = '', fit = 'cover', compact, alt, onLoad }) {
  const [failed, setFailed] = useState(null);
  const [loaded, setLoaded] = useState(null);
  if (!src || failed === src) return <CoverFallback title={title} author={author} className={className} compact={compact} />;
  const positioned = /(^|\s)(absolute|fixed|sticky)(\s|$)/.test(className);
  return <div className={`${positioned ? '' : 'relative '}overflow-hidden bg-paper-100 ${className}`}>
    {loaded !== src && <div className="absolute inset-0 skeleton" aria-hidden="true" />}
    <img src={src} alt={alt ?? `${title}${author ? ` by ${author}` : ''}`} loading="lazy" decoding="async" draggable="false"
      className={`absolute inset-0 w-full h-full ${fit === 'contain' ? 'object-contain' : 'object-cover'} transition-opacity duration-200 ${loaded === src ? 'opacity-100' : 'opacity-0'}`}
      onLoad={() => { setLoaded(src); onLoad?.(); }} onError={() => setFailed(src)} />
  </div>;
}

// Lead visual for a listing: seller photo → catalog cover → designed fallback.
export default function BookCover({ book, className = '', compact = true, fit = 'cover' }) {
  const lead = listingImages(book).lead;
  return <CoverImage src={lead?.src} title={book?.title} author={book?.author} className={className} compact={compact} fit={fit} />;
}
