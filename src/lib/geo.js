// Neighborhood lookup via OpenStreetMap Nominatim (light, user-initiated use only).
const NOMINATIM = 'https://nominatim.openstreetmap.org';

export async function searchPlaces(query, signal) {
  const q = query.trim();
  if (q.length < 3) return [];
  const params = new URLSearchParams({ q, format: 'jsonv2', limit: '5', addressdetails: '1' });
  const response = await fetch(`${NOMINATIM}/search?${params}`, { signal, headers: { Accept: 'application/json' } });
  if (!response.ok) throw new Error('Place search is unavailable right now.');
  const places = await response.json();
  return places.map(place => ({ id: place.place_id, label: shortLabel(place), lat: Number(place.lat), lng: Number(place.lon) }))
    .filter(place => Number.isFinite(place.lat) && Number.isFinite(place.lng));
}

export async function reverseLabel(lat, lng, signal) {
  try {
    const params = new URLSearchParams({ lat: String(lat), lon: String(lng), format: 'jsonv2', zoom: '14', addressdetails: '1' });
    const response = await fetch(`${NOMINATIM}/reverse?${params}`, { signal, headers: { Accept: 'application/json' } });
    if (!response.ok) return '';
    return shortLabel(await response.json());
  } catch { return ''; }
}

function shortLabel(place) {
  const a = place?.address || {};
  const local = a.neighbourhood || a.suburb || a.quarter || a.city_district || a.village || a.town || a.city || '';
  const city = a.city || a.town || a.village || a.county || '';
  const parts = [local, city !== local ? city : '', a.state || a.country].filter(Boolean);
  return (parts.length ? parts.slice(0, 2).join(', ') : place?.display_name || '').slice(0, 80);
}

export function currentPosition() {
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) return reject(new Error('Location isn’t available in this browser. Search for your neighborhood instead.'));
    navigator.geolocation.getCurrentPosition(
      position => resolve({ lat: position.coords.latitude, lng: position.coords.longitude }),
      () => reject(new Error('We couldn’t get your location. Search for your neighborhood instead.')),
      { timeout: 10000, maximumAge: 600000 },
    );
  });
}
