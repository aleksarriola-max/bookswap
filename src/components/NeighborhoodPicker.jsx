import { useEffect, useRef, useState } from 'react';
import { LocateFixed, MapPin, Search } from 'lucide-react';
import { currentPosition, reverseLabel, searchPlaces } from '../lib/geo';

export default function NeighborhoodPicker({ value, onChange }) {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState([]);
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);
  const controller = useRef(null);
  useEffect(() => {
    const q = query.trim();
    if (q.length < 3) { setResults([]); return undefined; }
    const timer = setTimeout(async () => {
      controller.current?.abort();
      controller.current = new AbortController();
      setStatus('Searching…');
      try {
        const found = await searchPlaces(q, controller.current.signal);
        setResults(found); setStatus(found.length ? '' : 'No places found. Try a city or neighborhood name.');
      } catch (error) { if (error.name !== 'AbortError') setStatus('Place search is unavailable. Use your location instead, or try again.'); }
    }, 400);
    return () => clearTimeout(timer);
  }, [query]);
  useEffect(() => () => controller.current?.abort(), []);

  async function locate() {
    setBusy(true); setStatus('Finding Your Location…');
    try {
      const position = await currentPosition();
      const label = await reverseLabel(position.lat, position.lng);
      onChange({ ...position, label: label || 'Current location' });
      setStatus('');
    } catch (error) { setStatus(error.message); }
    finally { setBusy(false); }
  }

  return <fieldset className="space-y-3">
    <legend className="label">Neighborhood</legend>
    {value && <p className="flex items-center gap-2 rounded-xl bg-forest-50 border border-forest-100 px-3.5 py-3 text-sm text-forest-800"><MapPin className="w-4 h-4 shrink-0" /><span className="flex-1"><strong className="font-semibold">{value.label || 'Selected location'}</strong><span className="block text-xs text-forest-700">Rounded to about 1 km. Others only see an approximate distance.</span></span></p>}
    <button type="button" className="btn-secondary w-full" onClick={locate} disabled={busy}><LocateFixed className="w-4 h-4" />{busy ? 'Locating…' : 'Use My Current Location'}</button>
    <div className="relative">
      <Search className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-paper-400" aria-hidden="true" />
      <input className="input pl-10" aria-label="Search for a neighborhood or city" placeholder="Or search a neighborhood or city" value={query} onChange={e => setQuery(e.target.value)} />
    </div>
    {status && <p role="status" className="text-xs text-paper-600">{status}</p>}
    {results.length > 0 && <ul className="rounded-xl border border-paper-200 bg-white divide-y divide-paper-100 overflow-hidden">
      {results.map(place => <li key={place.id}><button type="button" className="w-full text-left px-3.5 py-2.5 text-sm hover:bg-paper-50" onClick={() => { onChange(place); setResults([]); setQuery(''); }}>{place.label}</button></li>)}
    </ul>}
  </fieldset>;
}
