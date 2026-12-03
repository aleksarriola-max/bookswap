// Focused regression tests for the revamp's pure modules: photo ordering and legacy
// inference, catalog parsing and fallback, swipe gesture rules, and per-account drafts.
import assert from 'node:assert/strict';
import { listingImages, isCatalogArt } from '../src/lib/images.js';
import { cleanDescription, genreFromSubjects, formatFromCatalog, normalizeIsbn, looksLikeIsbn, searchCatalog, getCatalogDetails } from '../src/lib/catalog.js';
import { lockAxis, swipeOutcome, dragFeedback, rankBooks } from '../src/lib/swipe.js';
import { favoriteMatch, interestCoverage } from '../src/lib/interests.js';
import { draftKey, loadDraft, saveDraft, deleteDraft, adoptGuestDraft, hasContent } from '../src/lib/drafts.js';

const STORAGE = 'https://x.supabase.co/storage/v1/object/public/book-covers/u1/';
const OL_COVER = 'https://covers.openlibrary.org/b/id/42-L.jpg';

// ── Images: seller photos first, then catalog art, then fallback ─────────────
{
  const modern = listingImages({ sellerPhotos: [`${STORAGE}a.jpg`, `${STORAGE}b.jpg`], catalogCoverUrl: OL_COVER });
  assert.deepEqual(modern.items.map(item => item.kind), ['seller', 'seller', 'catalog']);
  assert.equal(modern.lead.src, `${STORAGE}a.jpg`);

  const catalogOnly = listingImages({ sellerPhotos: [], catalogCoverUrl: OL_COVER });
  assert.deepEqual(catalogOnly.items, [{ src: OL_COVER, kind: 'catalog' }]);

  // Legacy: lead image was a catalog cover, no extra photos → catalog art.
  const legacyCatalog = listingImages({ imageDataUrl: OL_COVER, photoUrls: [] });
  assert.deepEqual(legacyCatalog.items, [{ src: OL_COVER, kind: 'catalog' }]);
  // Legacy: lead was a storage upload plus extra photos → all seller photos, in order.
  const legacySeller = listingImages({ imageDataUrl: `${STORAGE}lead.jpg`, photoUrls: [`${STORAGE}2.jpg`, `${STORAGE}3.jpg`] });
  assert.deepEqual(legacySeller.seller, [`${STORAGE}lead.jpg`, `${STORAGE}2.jpg`, `${STORAGE}3.jpg`]);
  assert.equal(legacySeller.catalog, null);
  // Legacy: catalog lead + seller extras → seller photos first, catalog last.
  const mixed = listingImages({ imageDataUrl: OL_COVER, photoUrls: [`${STORAGE}2.jpg`] });
  assert.deepEqual(mixed.items.map(item => item.kind), ['seller', 'catalog']);
  // No images at all, or junk values → designed fallback (no items).
  assert.equal(listingImages({ imageDataUrl: null, photoUrls: null }).lead, null);
  assert.equal(listingImages(null).items.length, 0);
  // Duplicates collapse.
  assert.equal(listingImages({ sellerPhotos: [`${STORAGE}a.jpg`, `${STORAGE}a.jpg`], catalogCoverUrl: `${STORAGE}a.jpg` }).items.length, 1);
  assert.equal(isCatalogArt('https://books.google.com/books/content?id=1'), true);
  assert.equal(isCatalogArt(`${STORAGE}a.jpg`), false);
}

// ── Catalog parsing ──────────────────────────────────────────────────────────
{
  assert.equal(cleanDescription({ type: '/type/text', value: 'A <b>bold</b> tale.\r\n\r\n\r\nMore.' }), 'A bold tale.\n\nMore.');
  assert.equal(cleanDescription('See [the sequel][1].\n\n[1]: https://openlibrary.org/works/OL1W'), 'See the sequel.');
  assert.equal(cleanDescription(null), '');
  assert.equal(cleanDescription('**From the *New York Times* bestselling author**, a _new_ novel.\n\n## About\nSee 2*3 and snake_case.'), 'From the New York Times bestselling author, a new novel.\n\nAbout\nSee 2*3 and snake_case.');
  assert.ok(cleanDescription('x'.repeat(9000)).length <= 5000);
  assert.equal(genreFromSubjects(['Fiction', 'Detective and mystery stories', 'Mystery fiction']), 'mystery');
  assert.equal(genreFromSubjects(['Science fiction', 'Fiction']), 'scifi');
  assert.equal(genreFromSubjects(['Juvenile fiction', 'Dragons']), 'kids');
  assert.equal(genreFromSubjects(['Accessible book', 'Protected DAISY']), null, 'no confident genre from noise');
  assert.equal(formatFromCatalog('Mass Market Paperback'), 'softcover');
  assert.equal(formatFromCatalog('Hardcover'), 'hardcover');
  assert.equal(normalizeIsbn('978-0-14-303943-3'), '9780143039433');
  assert.ok(looksLikeIsbn('0-14-303943-X'));
  assert.ok(!looksLikeIsbn('Piranesi'));
}

// Fallback to Google Books when Open Library fails; details never invent fields.
{
  const calls = [];
  globalThis.fetch = async url => {
    calls.push(String(url));
    if (String(url).includes('openlibrary.org/search.json')) return new Response('down', { status: 503 });
    if (String(url).includes('googleapis.com')) return Response.json({ items: [{ id: 'g1', volumeInfo: { title: 'Piranesi', authors: ['Susanna Clarke'], industryIdentifiers: [{ type: 'ISBN_13', identifier: '9781635575637' }], categories: ['Fiction / Fantasy / General'], imageLinks: { thumbnail: 'http://books.google.com/x&edge=curl' } } }] });
    throw new Error(`unexpected ${url}`);
  };
  const results = await searchCatalog('piranesi fallback', undefined);
  assert.equal(results[0].provider, 'googlebooks');
  assert.equal(results[0].isbn, '9781635575637');
  assert.ok(results[0].cover.startsWith('https://'), 'cover upgraded to https');
  const details = await getCatalogDetails(results[0]);
  assert.equal(details.description, '', 'missing description stays empty rather than invented');
  assert.equal(details.title, 'Piranesi');

  // A title search on Open Library never guesses an edition's ISBN from the work.
  globalThis.fetch = async url => String(url).includes('search.json') ? Response.json({ docs: [{ key: '/works/OL1W', title: 'Piranesi', author_name: ['Susanna Clarke'], isbn: ['9781432886578', '9781635575637'] }] }) : new Response('', { status: 404 });
  assert.equal((await searchCatalog('piranesi by title'))[0].isbn, '');
  assert.equal((await searchCatalog('9781635575637'))[0].isbn, '9781635575637', 'ISBN searches keep the ISBN');
  // Both catalogs down → a clear error (the form stays editable).
  globalThis.fetch = async () => new Response('down', { status: 500 });
  await assert.rejects(() => searchCatalog('totally new query'), /unavailable/);

  // Abort propagates so stale searches are dropped.
  globalThis.fetch = async (url, { signal }) => new Promise((_, reject) => signal.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' }))));
  const controller = new AbortController();
  const pending = searchCatalog('aborted query', controller.signal);
  controller.abort();
  await assert.rejects(pending, error => error.name === 'AbortError');
}

// ── Swipe rules ──────────────────────────────────────────────────────────────
{
  assert.equal(lockAxis(4, 3), null, 'tiny jitter is not a gesture');
  assert.equal(lockAxis(3, 30), 'y', 'vertical scroll never becomes a decision');
  assert.equal(lockAxis(30, 10), 'x');
  assert.equal(lockAxis(20, 19), 'y', 'diagonal-ish drags default to scrolling');
  assert.equal(swipeOutcome({ dx: 60, elapsed: 400, width: 360 }), null, 'short slow drag springs back');
  assert.equal(swipeOutcome({ dx: 120, elapsed: 400, width: 360 }), 'saved');
  assert.equal(swipeOutcome({ dx: -120, elapsed: 400, width: 360 }), 'passed');
  assert.equal(swipeOutcome({ dx: 55, elapsed: 60, width: 360 }), 'saved', 'quick flick counts');
  assert.equal(swipeOutcome({ dx: 30, elapsed: 10, width: 360 }), null, 'tap-length flicks do not count');
  assert.equal(dragFeedback(0, 360).direction, null);
  assert.equal(dragFeedback(-200, 360).strength, 1);
  const ranked = rankBooks([{ id: 'far', genre: 'x' }, { id: 'wish', genre: 'y' }, { id: 'liked', genre: 'z' }], { wishlistIds: new Set(['wish']), genreAffinity: new Map([['z', 2]]), distances: new Map([['far', 9], ['wish', 9], ['liked', 9]]) });
  assert.deepEqual(ranked.map(book => book.id), ['wish', 'liked', 'far']);

  // Reading interests reorder (never filter) the deck, and keep it varied.
  const shelf = [
    { id: 'm1', genre: 'mystery', title: 'A', author: 'X Writer', exchangeMode: 'sale' },
    { id: 'm2', genre: 'mystery', title: 'B', author: 'X Writer', exchangeMode: 'exchange' },
    { id: 'm3', genre: 'mystery', title: 'C', author: 'X Writer', exchangeMode: 'sale' },
    { id: 'm4', genre: 'mystery', title: 'D', author: 'X Writer', exchangeMode: 'sale' },
    { id: 'r1', genre: 'romance', title: 'E', author: 'Y Writer', exchangeMode: 'sale' },
    { id: 'h1', genre: 'history', title: 'Project Hail Mary', author: 'Andy Weir', exchangeMode: 'exchange' },
  ];
  const prefs = { genres: ['mystery'], favorites: ['Andy Weir'], mode: 'buy', openToAnything: false };
  const near = new Map(shelf.map(book => [book.id, 1]));
  const personal = rankBooks(shelf, { distances: near, preferences: prefs });
  assert.equal(personal.length, shelf.length, 'interests never remove books');
  assert.equal(personal[0].id, 'h1', 'a named favorite author comes first');
  assert.ok(personal.findIndex(book => book.id === 'm2') > personal.findIndex(book => book.id === 'm1'), 'buyers see books for sale before swaps');
  assert.equal(personal[3].id, 'r1', 'every fourth card is from another genre');
  assert.deepEqual([...personal.explore], ['r1']);
  assert.deepEqual(rankBooks(shelf, { distances: near, preferences: { openToAnything: true, genres: [], favorites: [] } }).explore.size, 0, 'open to anything keeps the usual order');
  assert.ok(favoriteMatch({ title: 'Project Hail Mary', author: 'Andy Weir' }, ['project hail mary by andy weir']));
  assert.ok(favoriteMatch({ title: 'Circe', author: 'Madeline Miller' }, ['Circe']));
  assert.ok(!favoriteMatch({ title: 'The Night Circus', author: 'Erin Morgenstern' }, ['The']), 'short words do not match everything');
  assert.deepEqual(interestCoverage(shelf, prefs), { active: true, matches: 5, total: 6, broadened: false });
  assert.deepEqual(interestCoverage(shelf, { genres: ['kids'], favorites: [] }), { active: true, matches: 0, total: 6, broadened: true }, 'no matches: broaden and say so');
  assert.equal(interestCoverage(shelf, { genres: ['romance'], favorites: [] }).broadened, true, 'few matches: broaden and say so');
  assert.equal(interestCoverage(shelf, null).active, false);
}

// ── Drafts: per-account keys, guest draft adoption (memory fallback in Node) ─
{
  assert.equal(draftKey(null), 'guest');
  assert.equal(draftKey({ id: 'u1' }), 'account:u1');
  assert.equal(draftKey({ id: 'u1', isGuest: true }), 'guest');
  assert.equal(hasContent({ title: '  ' }), false);
  assert.equal(hasContent({ photos: [{ src: 'data:' }] }), true);
  await saveDraft('account:a', { title: 'A’s book' });
  await saveDraft('account:b', { title: 'B’s book' });
  assert.equal((await loadDraft('account:a')).title, 'A’s book');
  assert.equal((await loadDraft('account:b')).title, 'B’s book', 'drafts are separated per account');
  await saveDraft('guest', { title: 'Guest draft', draftId: 'draft-1234' });
  assert.equal(await adoptGuestDraft('account:c'), true);
  assert.equal((await loadDraft('account:c')).draftId, 'draft-1234', 'draft id survives sign-up so publishing stays idempotent');
  assert.equal(await loadDraft('guest'), null);
  await deleteDraft('account:a');
  assert.equal(await loadDraft('account:a'), null);
}

console.log('PASS: images ordering/legacy inference, catalog parsing + fallback + abort, swipe rules, interest ranking and variety, per-account drafts.');
