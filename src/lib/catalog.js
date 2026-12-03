// Book catalog lookup: Open Library first, Google Books as a fallback for search results
// and for descriptions/categories Open Library lacks. Only data the catalogs return is
// used; nothing is invented. Pure module (fetch only) so it can be tested in Node.

const OL = 'https://openlibrary.org';
const GB = 'https://www.googleapis.com/books/v1/volumes';
// Optional browser key (restrict it to your site's referrers in Google Cloud). Keyless
// Google Books requests share a global daily quota and often return 429.
const GB_KEY = (typeof import.meta !== 'undefined' && import.meta.env?.VITE_GOOGLE_BOOKS_API_KEY) || '';
const gbParams = entries => new URLSearchParams({ ...entries, ...(GB_KEY ? { key: GB_KEY } : {}) });
const searchCache = new Map();
const detailCache = new Map();

function withTimeout(signal, ms) {
  const timeout = AbortSignal.timeout(ms);
  if (!signal) return timeout;
  if (AbortSignal.any) return AbortSignal.any([signal, timeout]);
  return signal;
}
async function getJson(url, signal, ms = 12000) {
  const response = await fetch(url, { signal: withTimeout(signal, ms), headers: { Accept: 'application/json' } });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`Catalog responded ${response.status}`);
  return response.json();
}
const isAbort = error => error?.name === 'AbortError';

export const normalizeIsbn = value => String(value || '').replace(/[^0-9Xx]/g, '').toUpperCase();
export const looksLikeIsbn = value => /^(\d{9}[\dX]|\d{13})$/.test(normalizeIsbn(value));
const https = url => (typeof url === 'string' ? url.replace(/^http:\/\//, 'https://') : null);

// Catalog descriptions arrive as plain strings or as { type, value } objects, and may carry
// HTML (Google Books) or Open Library's markdown-style source links.
export function cleanDescription(raw) {
  let text = typeof raw === 'string' ? raw : (raw && typeof raw.value === 'string' ? raw.value : '');
  if (!text) return '';
  text = text
    .replace(/<\s*br\s*\/?>/gi, '\n').replace(/<\/p>\s*<p[^>]*>/gi, '\n\n').replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .split(/\n-{3,}\s*\n/)[0]
    .replace(/^\s*\[\d+\]:\s*\S+\s*$/gm, '')
    .replace(/\(\s*\[source\]\[\d+\]\s*\)/gi, '')
    .replace(/\[([^\]]+)\]\[\d+\]/g, '$1')
    .replace(/\[([^\]]+)\]\((https?:[^)]+)\)/g, '$1')
    // Markdown emphasis and headings (Open Library): **bold**, *italic*, __x__, _x_, # Title
    .replace(/(\*\*|__)(?=\S)([\s\S]*?\S)\1/g, '$2')
    .replace(/(^|[\s(])[*_](?=\S)([^*_\n]*?\S)[*_](?=[\s).,;:!?]|$)/gm, '$1$2')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/\r/g, '').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  return text.length > 5000 ? `${text.slice(0, 4997).trimEnd()}…` : text;
}

// Genre is suggested only when the subjects point clearly to one of the app's genres.
const GENRE_RULES = [
  ['kids', /\b(juvenile|children'?s|picture books?|board books?|young readers)\b/],
  ['scifi', /\b(science fiction|sci-fi|space opera|dystopia[n]?|cyberpunk|time travel)\b/],
  ['mystery', /\b(mystery|mysteries|detective|crime fiction|thrillers?|suspense)\b/],
  ['romance', /\b(romance|love stories)\b/],
  ['selfhelp', /\b(self-help|self help|personal development|self-improvement|habits|success)\b/],
  ['classics', /\b(classic literature|classics)\b/],
  ['history', /^(history|world history|military history)\b|\bhistory\b(?!.*fiction)/],
  ['nonfiction', /\b(biography|autobiography|memoir|psychology|economics|philosophy|business|essays|science(?! fiction)|politics)\b/],
  ['fiction', /\b(fiction|novels?)\b/],
];
export function genreFromSubjects(subjects = []) {
  const scores = new Map();
  for (const subject of subjects.slice(0, 40)) {
    const text = String(subject).toLowerCase();
    const match = GENRE_RULES.find(([, rule]) => rule.test(text));
    if (match) scores.set(match[0], (scores.get(match[0]) || 0) + 1);
  }
  if (scores.has('kids')) return 'kids';
  // "Fiction" is generic: a specific genre (mystery, sci-fi…) wins over it.
  const specific = [...scores.entries()].filter(([genre]) => genre !== 'fiction').sort((a, b) => b[1] - a[1]);
  if (!specific.length) return scores.has('fiction') ? 'fiction' : null;
  const [top, second] = specific;
  if (second && second[1] === top[1]) return null; // ambiguous: let the reader choose
  return top[0];
}

export function formatFromCatalog(value = '') {
  const text = String(value).toLowerCase();
  if (/hard ?cover|hardback|library binding/.test(text)) return 'hardcover';
  if (/paperback|soft ?cover|mass market|trade paper/.test(text)) return 'softcover';
  if (/e-?book|kindle|electronic/.test(text)) return 'ebook';
  return '';
}

// A work groups every edition, so its ISBN list can't tell us which copy the seller has.
// ISBN, format and edition are only filled when the seller searched by ISBN.
function fromOpenLibrary(doc) {
  const isbn = '';
  return {
    id: `ol:${doc.key}`, provider: 'openlibrary', catalogId: doc.key, workKey: doc.key,
    title: doc.title || '', author: (doc.author_name || []).slice(0, 3).join(', '),
    year: doc.first_publish_year || null, isbn,
    cover: doc.cover_i ? `https://covers.openlibrary.org/b/id/${doc.cover_i}-L.jpg?default=false` : null,
    subjects: doc.subject || [],
  };
}
function fromGoogle(item) {
  const info = item.volumeInfo || {};
  const ids = info.industryIdentifiers || [];
  const isbn = (ids.find(id => id.type === 'ISBN_13') || ids.find(id => id.type === 'ISBN_10') || {}).identifier || '';
  const image = info.imageLinks?.thumbnail || info.imageLinks?.smallThumbnail || null;
  return {
    id: `gb:${item.id}`, provider: 'googlebooks', catalogId: item.id,
    title: [info.title, info.subtitle].filter(Boolean).join(': ').slice(0, 200), author: (info.authors || []).slice(0, 3).join(', '),
    year: info.publishedDate ? Number(String(info.publishedDate).slice(0, 4)) || null : null, isbn,
    cover: image ? https(image).replace('&edge=curl', '') : null,
    subjects: info.categories || [], description: cleanDescription(info.description || ''), publisher: info.publisher || '',
  };
}

export async function searchCatalog(query, signal) {
  const q = String(query || '').trim();
  if (q.length < 3 && !looksLikeIsbn(q)) return [];
  const key = q.toLowerCase();
  if (searchCache.has(key)) return searchCache.get(key);
  const isbn = looksLikeIsbn(q) ? normalizeIsbn(q) : '';
  const fields = 'key,title,author_name,cover_i,first_publish_year,subject';
  let results = [];
  let openLibraryFailed = false;
  try {
    const params = new URLSearchParams({ limit: '8', fields, ...(isbn ? { isbn } : { q }) });
    const data = await getJson(`${OL}/search.json?${params}`, signal);
    results = (data?.docs || []).filter(doc => doc.title).map(fromOpenLibrary);
    if (isbn) results = results.map(result => ({ ...result, isbn }));
  } catch (error) {
    if (isAbort(error)) throw error;
    openLibraryFailed = true;
  }
  if (!results.length) {
    try {
      const params = gbParams({ q: isbn ? `isbn:${isbn}` : q, maxResults: '8', printType: 'books' });
      const data = await getJson(`${GB}?${params}`, signal);
      results = (data?.items || []).filter(item => item.volumeInfo?.title).map(fromGoogle);
    } catch (error) {
      if (isAbort(error)) throw error;
      if (openLibraryFailed) throw new Error('Book search is unavailable right now.');
    }
  }
  searchCache.set(key, results);
  return results;
}

// Fill in description, edition, format, cover and genre for a selected search result.
export async function getCatalogDetails(result, signal) {
  if (!result) return {};
  if (detailCache.has(result.id)) return detailCache.get(result.id);
  const details = {
    title: result.title, author: result.author, isbn: result.isbn || '', cover: result.cover || null,
    description: result.description || '', descriptionProvider: result.description ? 'Google Books' : '',
    format: '', edition: '', genre: genreFromSubjects(result.subjects || []),
    catalogSource: result.provider, catalogId: result.catalogId,
  };
  const subjects = [...(result.subjects || [])];
  const editionParts = { format: '', publisher: result.publisher || '', year: result.provider === 'googlebooks' ? result.year || '' : '' }; // a work's first-publication year is not this copy's edition
  if (result.provider === 'openlibrary') {
    const [work, edition] = await Promise.all([
      result.workKey ? getJson(`${OL}${result.workKey}.json`, signal).catch(error => { if (isAbort(error)) throw error; return null; }) : null,
      result.isbn ? getJson(`${OL}/isbn/${result.isbn}.json`, signal).catch(error => { if (isAbort(error)) throw error; return null; }) : null,
    ]);
    if (work) {
      details.description = cleanDescription(work.description);
      if (details.description) details.descriptionProvider = 'Open Library';
      subjects.push(...(work.subjects || []));
    }
    if (edition) {
      if (!details.description) {
        details.description = cleanDescription(edition.description);
        if (details.description) details.descriptionProvider = 'Open Library';
      }
      details.format = formatFromCatalog(edition.physical_format);
      editionParts.format = edition.physical_format || '';
      editionParts.publisher = (edition.publishers || [])[0] || editionParts.publisher;
      const year = String(edition.publish_date || '').match(/\d{4}/)?.[0];
      if (year) editionParts.year = year;
      if (!details.cover && edition.covers?.[0] > 0) details.cover = `https://covers.openlibrary.org/b/id/${edition.covers[0]}-L.jpg?default=false`;
    }
  }
  if (!details.description) {
    // Google Books often has a synopsis when Open Library does not.
    try {
      const q = result.isbn ? `isbn:${result.isbn}` : `intitle:${result.title}${result.author ? ` inauthor:${result.author.split(',')[0]}` : ''}`;
      const data = await getJson(`${GB}?${gbParams({ q, maxResults: '1', printType: 'books' })}`, signal);
      const match = data?.items?.[0] ? fromGoogle(data.items[0]) : null;
      if (match?.description) { details.description = match.description; details.descriptionProvider = 'Google Books'; }
      if (match) subjects.push(...match.subjects);
      if (!details.cover && match?.cover) details.cover = match.cover;
    } catch (error) { if (isAbort(error)) throw error; }
  }
  details.genre = genreFromSubjects(subjects);
  details.edition = [editionParts.format, editionParts.publisher, editionParts.year].filter(Boolean).join(' · ').slice(0, 160);
  detailCache.set(result.id, details);
  return details;
}
