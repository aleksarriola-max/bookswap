import { useEffect, useRef } from 'react';
import { X } from 'lucide-react';

// Bottom sheet on phones, centered dialog on larger screens.
export default function Sheet({ title, onClose, children, footer, wide = false }) {
  const panel = useRef(null);
  useEffect(() => {
    const previous = document.activeElement;
    const first = panel.current?.querySelector('input, select, textarea, button:not([data-sheet-close])');
    (first || panel.current)?.focus();
    const onKey = event => {
      if (event.key === 'Escape') onClose();
      if (event.key === 'Tab' && panel.current) {
        const focusable = [...panel.current.querySelectorAll('a[href], button:not([disabled]), input, select, textarea, [tabindex="0"]')];
        if (!focusable.length) return;
        const [start, end] = [focusable[0], focusable[focusable.length - 1]];
        if (event.shiftKey && document.activeElement === start) { event.preventDefault(); end.focus(); }
        else if (!event.shiftKey && document.activeElement === end) { event.preventDefault(); start.focus(); }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => { window.removeEventListener('keydown', onKey); previous?.focus?.(); };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center">
    <div className="absolute inset-0 bg-ink-900/40" onClick={onClose} aria-hidden="true" />
    <div ref={panel} tabIndex={-1} role="dialog" aria-modal="true" aria-label={title}
      className={`relative w-full ${wide ? 'sm:max-w-2xl' : 'sm:max-w-md'} max-h-[92vh] flex flex-col bg-ivory rounded-t-3xl sm:rounded-3xl shadow-lift outline-none`}>
      <div className="flex items-center justify-between gap-3 px-5 pt-4 pb-2">
        <h2 className="display text-xl font-semibold text-ink-900">{title}</h2>
        <button data-sheet-close className="btn-icon -mr-2" aria-label="Close" onClick={onClose}><X className="w-5 h-5" /></button>
      </div>
      <div className="overflow-y-auto px-5 pb-5 flex-1">{children}</div>
      {footer && <div className="px-5 py-4 border-t border-paper-200 safe-bottom">{footer}</div>}
    </div>
  </div>;
}
