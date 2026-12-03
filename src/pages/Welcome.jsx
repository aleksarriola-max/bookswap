import { Link, useSearchParams } from 'react-router-dom';
import { Heart, Camera, Library } from 'lucide-react';
import Brand from '../components/Brand';
import { useViewer } from '../lib/viewer';

const SPINES = [['#264C3B', 52, 188], ['#C4623E', 38, 160], ['#1E2431', 46, 204], ['#E7DDCC', 34, 150], ['#2F4A6B', 50, 176], ['#7A5A2B', 40, 196], ['#3F7258', 44, 168]];

export default function Welcome() {
  const viewer = useViewer();
  const [params] = useSearchParams();
  const next = params.get('next') || '/';
  const q = encodeURIComponent(next);
  return <main className="min-h-[100dvh] bg-ivory flex flex-col">
    <header className="px-5 md:px-10 py-5 flex items-center justify-between">
      <Brand />
      {viewer.cloud && <Link to={`/auth?mode=login&next=${q}`} className="btn-ghost">Log in</Link>}
    </header>
    <section className="flex-1 grid md:grid-cols-2 gap-10 items-center px-5 md:px-10 pb-10 max-w-6xl w-full mx-auto">
      <div className="space-y-7 order-2 md:order-1">
        <div className="space-y-4">
          <p className="eyebrow">A neighborhood book exchange</p>
          <h1 className="display text-[2.6rem] md:text-6xl leading-[1.02] font-semibold text-ink-900">Your next book is on a neighbor’s shelf.</h1>
          <p className="text-lg text-ink-600 max-w-md">Swipe through books for sale or swap nearby, list your own in a minute, and keep everything you love on one shelf.</p>
        </div>
        {viewer.cloud ? <div className="space-y-3 max-w-sm">
          <Link to={`/auth?mode=signup&next=${q}`} className="btn-primary w-full py-3.5 text-base">Create a free account</Link>
          <Link to={`/auth?mode=login&next=${q}`} className="btn-secondary w-full py-3.5 text-base">Log in</Link>
          <Link to={`/setup?guest=1&next=${q}`} className="block text-center text-sm link pt-1">Look around as a guest</Link>
          <p className="text-xs text-paper-500 text-center">Guests browse sample books in this browser only. Sign up to see real listings and share your own.</p>
        </div> : <div className="space-y-3 max-w-sm">
          <Link to={`/setup?guest=1&next=${q}`} className="btn-primary w-full py-3.5 text-base">Start the browser preview</Link>
          <p className="alert-preview">Accounts aren’t configured on this copy of Ctrl+Us. Everything you do stays in this browser and is not shared with anyone.</p>
        </div>}
        <ul className="grid grid-cols-3 gap-3 max-w-md pt-2 text-sm text-ink-600">
          <li className="space-y-1.5"><Heart className="w-5 h-5 text-clay-500" /><p><strong className="text-ink-800">Swipe</strong> to save books you love</p></li>
          <li className="space-y-1.5"><Camera className="w-5 h-5 text-forest-600" /><p><strong className="text-ink-800">List</strong> with photos and auto-filled details</p></li>
          <li className="space-y-1.5"><Library className="w-5 h-5 text-ink-600" /><p><strong className="text-ink-800">Shelve</strong> listings, saves and wishes</p></li>
        </ul>
      </div>
      <div className="order-1 md:order-2" aria-hidden="true">
        <div className="relative mx-auto max-w-md rounded-[2rem] shelf-wall p-8 pt-12 overflow-hidden">
          <div className="flex items-end justify-center gap-1.5 h-56">
            {SPINES.map(([color, width, height], i) => <div key={i} className="rounded-sm shadow-book" style={{ background: color, width, height, transform: i === 3 ? 'rotate(-6deg) translateX(-4px)' : undefined }}>
              <div className="mx-auto mt-4 w-3/5 h-px bg-white/40" /><div className="mx-auto mt-1 w-2/5 h-px bg-white/30" />
            </div>)}
          </div>
          <div className="h-3.5 -mx-8 rounded-sm" style={{ background: 'linear-gradient(#C9B38E,#A88B62 60%,#8E7350)' }} />
        </div>
      </div>
    </section>
  </main>;
}
