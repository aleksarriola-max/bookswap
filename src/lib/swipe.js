import { hasInterests, interestReason, mixForVariety, modeFit } from './interests.js';
// Pure gesture rules for the discovery deck (unit-tested in tests/swipe.mjs).

// Decide which axis a drag belongs to once it has moved far enough. Vertical drags are
// left to the page so scrolling never turns into a decision.
export function lockAxis(dx, dy, slop = 10) {
  if (Math.abs(dx) < slop && Math.abs(dy) < slop) return null;
  return Math.abs(dx) > Math.abs(dy) * 1.15 ? 'x' : 'y';
}

// A release counts as a decision when dragged past ~28% of the card width, or flicked
// quickly over a shorter distance. Anything less springs back.
export function swipeOutcome({ dx, elapsed, width }) {
  const distance = Math.abs(dx);
  const threshold = Math.min(140, Math.max(80, width * 0.28));
  const velocity = elapsed > 0 ? distance / elapsed : 0; // px per ms
  if (distance >= threshold || (distance >= 48 && velocity >= 0.65)) return dx > 0 ? 'saved' : 'passed';
  return null;
}

// Visual feedback while dragging: rotation and how strongly to show SAVE / PASS.
export function dragFeedback(dx, width) {
  const threshold = Math.min(140, Math.max(80, width * 0.28));
  return { rotate: Math.max(-14, Math.min(14, dx / 18)), strength: Math.min(1, Math.abs(dx) / threshold), direction: dx > 0 ? 'saved' : dx < 0 ? 'passed' : null };
}

// Deck order: wishlist matches first, then books matching the reader's interests
// (named favorites above preferred genres, with a small nudge toward buying or swapping),
// then genres the reader has saved before, then nearer and newer listings. Interests are
// mixed with other genres so the deck stays varied. Order is assigned when a book is first
// seen so cards do not jump. Returns the ordered books; `explore` marks the variety picks.
export function rankBooks(books, { wishlistIds = new Set(), genreAffinity = new Map(), distances = new Map(), preferences = null } = {}) {
  const ranked = [...books].sort((a, b) => score(b) - score(a));
  if (!hasInterests(preferences)) return Object.assign(ranked, { explore: new Set() });
  const { books: mixed, explore } = mixForVariety(ranked, book => wishlistIds.has(book.id) || Boolean(interestReason(book, preferences)));
  return Object.assign(mixed, { explore });
  function score(book) {
    const near = 10 - Math.min(10, distances.get(book.id) ?? 10);
    const fresh = Math.max(0, 5 - (Date.now() - (book.createdAt || 0)) / 86400000);
    const reason = interestReason(book, preferences);
    return (wishlistIds.has(book.id) ? 1000 : 0) + (reason === 'favorite' ? 300 : reason === 'genre' ? 120 : 0)
      + modeFit(book, preferences) * 15 + (genreAffinity.get(book.genre) || 0) * 20 + near + fresh;
  }
}
