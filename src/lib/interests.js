// How reading interests shape Discover (unit-tested in tests/revamp.mjs).
// Interests only change the ORDER of books a reader is already allowed to see: the pool
// passed in has been filtered for distance, visibility, blocking and availability first.

const norm = value => String(value || '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();

// True when the reader named this book or its author as a favorite. Matches whole
// names in either direction, so "Andy Weir", "Project Hail Mary" and
// "Project Hail Mary by Andy Weir" all find Andy Weir's Project Hail Mary.
export function favoriteMatch(book, favorites = []) {
  const title = norm(book.title);
  const authors = norm(book.author).split(/\s(?:and)\s/).concat(norm(book.author)).filter(name => name.length >= 4);
  return favorites.some(raw => {
    const favorite = norm(raw);
    if (favorite.length < 4) return false;
    const padded = ` ${favorite} `;
    // A favorite inside a longer title needs some substance ("circe" yes, "the" no).
    if (title.length >= 4 && (padded.includes(` ${title} `) || (favorite.length >= 5 && ` ${title} `.includes(padded)))) return true;
    return authors.some(author => padded.includes(` ${author} `) || ` ${author} `.includes(padded));
  });
}

export const hasInterests = prefs => Boolean(prefs && !prefs.openToAnything && (prefs.genres?.length || prefs.favorites?.length));

// Why a book fits the reader: 'favorite' (named book or author), 'genre', or null.
export function interestReason(book, prefs) {
  if (!hasInterests(prefs)) return null;
  if (favoriteMatch(book, prefs.favorites)) return 'favorite';
  if (prefs.genres?.includes(book.genre)) return 'genre';
  return null;
}

// Buy prefers listings for sale, exchange prefers swaps; both (or no answer) is neutral.
export function modeFit(book, prefs) {
  if (!prefs?.mode || prefs.mode === 'both') return 0;
  const wanted = prefs.mode === 'buy' ? 'sale' : 'exchange';
  return (book.exchangeMode || 'exchange') === wanted ? 1 : -1;
}

// Fewer matches than this and Discover says it has broadened the deck.
export const FEW_MATCHES = 3;
export function interestCoverage(pool, prefs) {
  if (!hasInterests(prefs)) return { active: false, matches: 0, total: pool.length, broadened: false };
  const matches = pool.filter(book => interestReason(book, prefs)).length;
  return { active: true, matches, total: pool.length, broadened: pool.length > matches && matches < FEW_MATCHES };
}

// Keep the deck varied: after every few interest matches, slip in the best book from
// another genre (when one exists) so readers keep discovering beyond their picks.
export function mixForVariety(ranked, isMatch, every = 4) {
  const matches = ranked.filter(isMatch);
  const others = ranked.filter(book => !isMatch(book));
  if (!matches.length || !others.length) return { books: ranked, explore: new Set() };
  const books = [];
  const explore = new Set();
  while (matches.length || others.length) {
    if ((books.length + 1) % every === 0 && others.length) { const book = others.shift(); explore.add(book.id); books.push(book); }
    else if (matches.length) books.push(matches.shift());
    else books.push(others.shift());
  }
  return { books, explore };
}
