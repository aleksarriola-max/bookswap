export function BrandMark({ className = 'w-8 h-8' }) {
  return <svg viewBox="0 0 64 64" className={className} aria-hidden="true">
    <rect width="64" height="64" rx="16" fill="#264C3B" />
    <path d="M14 18.5c6.5-2.2 12.2-1.6 17 1.8v27.2c-4.8-3.4-10.5-4-17-1.8z" fill="#FBF8F2" />
    <path d="M50 18.5c-6.5-2.2-12.2-1.6-17 1.8v27.2c4.8-3.4 10.5-4 17-1.8z" fill="#E7DDCC" />
    <circle cx="46" cy="15" r="5" fill="#C4623E" />
  </svg>;
}
export default function Brand({ size = 'md' }) {
  return <span className="inline-flex items-center gap-2.5">
    <BrandMark className={size === 'lg' ? 'w-11 h-11' : 'w-8 h-8'} />
    <span className={`display font-semibold text-ink-900 ${size === 'lg' ? 'text-3xl' : 'text-xl'}`}>BookSwap</span>
  </span>;
}
