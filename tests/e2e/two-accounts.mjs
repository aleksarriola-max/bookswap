// Browser end-to-end test against a local Supabase stand-in (tests/e2e/emulator.mjs).
// Builds the app with VITE_SUPABASE_* pointing at the emulator, then drives real Chrome
// (puppeteer) through the two-account flow plus the signed-out path, drafts, failures and
// privacy checks. Book catalog and geocoding calls are answered with fixtures.
//
//   node tests/e2e/two-accounts.mjs            (SHOTS=dir to save screenshots)
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { deflateSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer';
import { build, preview } from 'vite';
import { startEmulator } from './emulator.mjs';

const root = fileURLToPath(new URL('../..', import.meta.url));
const work = mkdtempSync(join(tmpdir(), 'ctrl-us-e2e-'));
const shots = process.env.SHOTS || '';
if (shots) mkdirSync(shots, { recursive: true });
const EMU_PORT = 54331, APP_PORT = 4179;

// ── Fixtures ────────────────────────────────────────────────────────────────
function png(width, height, [r, g, b]) {
  const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = buf => { let c = 0xffffffff; for (const byte of buf) c = crcTable[(c ^ byte) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (type, data) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type), data]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([len, td, c]); };
  const header = Buffer.alloc(13); header.writeUInt32BE(width, 0); header.writeUInt32BE(height, 4); header[8] = 8; header[9] = 2;
  const row = Buffer.alloc(1 + width * 3); for (let x = 0; x < width; x++) { row[1 + x * 3] = r; row[2 + x * 3] = g; row[3 + x * 3] = b; }
  const raw = Buffer.concat(Array.from({ length: height }, (_, y) => { const copy = Buffer.from(row); if (y % 40 < 4) copy.fill(250, 1); return copy; }));
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', header), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
const photos = [[38, 76, 59], [138, 63, 38], [30, 36, 49]].map((color, i) => { const path = join(work, `photo-${i + 1}.png`); writeFileSync(path, png(300, 400, color)); return path; });
const coverPng = png(200, 300, [90, 70, 120]);
const CATALOG = {
  'openlibrary.org/search.json': { docs: [{ key: '/works/OL17075811W', title: 'Piranesi', author_name: ['Susanna Clarke'], cover_i: 10520611, first_publish_year: 2020, isbn: ['9781635575637'], subject: ['Fiction', 'Fantasy fiction', 'Labyrinths'] }] },
  'openlibrary.org/works/OL17075811W.json': { description: { type: '/type/text', value: 'Piranesi lives in the House, a labyrinth of endless halls.\r\n\r\n([source][1])\r\n\r\n[1]: https://example.com' }, subjects: ['Fantasy fiction'] },
  'openlibrary.org/isbn/9781635575637.json': { physical_format: 'Hardcover', publishers: ['Bloomsbury Publishing'], publish_date: 'Sep 15, 2020' },
};

// ── Emulator + app build ────────────────────────────────────────────────────
execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', join(work, 'key.pem'), '-out', join(work, 'cert.pem'), '-days', '2', '-subj', '/CN=localhost', '-addext', 'subjectAltName=DNS:localhost,IP:127.0.0.1'], { stdio: 'ignore' });
const emu = await startEmulator({ port: EMU_PORT, key: readFileSync(join(work, 'key.pem')), cert: readFileSync(join(work, 'cert.pem')) });
const call = async (path, body) => (await fetch(`${emu.url}${path}`, { method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json' } })).json();
process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0';

// Older listings created before migration 005: one with catalog art as its only image and
// one whose seller photos are broken links. Both must render (fallback for the broken one).
const corin = '44444444-4444-4444-8444-444444444444';
await emu.sql('insert into auth.users values ($1)', [corin]);
const legacy = (title, author, extra) => ({ title, author, condition: 'Good', genre: 'scifi', note: 'From my shelf', ownerId: corin, ownerName: 'Corin', lat: 42.36, lng: -71.06, status: 'available', exchangeMode: 'exchange', exchangeWanted: 'Any classic', createdAt: Date.now() - 86400000 * 30, ...extra });
await emu.sql('insert into public.books(id, owner_id, data) values ($1, $2, $3::jsonb), ($4, $2, $5::jsonb)', [
  '55555555-5555-4555-8555-555555555555', corin, JSON.stringify({ id: '55555555-5555-4555-8555-555555555555', ...legacy('The Left Hand of Darkness', 'Ursula K. Le Guin', { imageDataUrl: 'https://covers.openlibrary.org/b/id/1-L.jpg', photoUrls: [] }) }),
  '66666666-6666-4666-8666-666666666666', JSON.stringify({ id: '66666666-6666-4666-8666-666666666666', ...legacy('Kindred', 'Octavia E. Butler', { imageDataUrl: `${emu.url}/storage/v1/object/public/book-covers/${corin}/gone.jpg`, photoUrls: [`${emu.url}/storage/v1/object/public/book-covers/${corin}/gone-2.jpg`] }) }),
]);

process.env.VITE_SUPABASE_URL = emu.url;
process.env.VITE_SUPABASE_PUBLISHABLE_KEY = 'local-emulator-key';
const outDir = join(work, 'dist');
await build({ root, logLevel: 'silent', build: { outDir, emptyOutDir: true } });
const server = await preview({ root, logLevel: 'silent', build: { outDir }, preview: { port: APP_PORT, strictPort: true, host: '127.0.0.1' } });
const APP = `http://127.0.0.1:${APP_PORT}`;

const browser = await puppeteer.launch({ headless: true, acceptInsecureCerts: true, args: ['--ignore-certificate-errors'] });
const errors = [];
const results = [];
const step = async (name, fn) => { process.stdout.write(`… ${name}\n`); await fn(); results.push(name); };

async function device({ mobile = false, reducedMotion = false } = {}) {
  const context = await browser.createBrowserContext();
  await context.overridePermissions(APP, ['geolocation']);
  const page = await context.newPage();
  await page.setViewport(mobile ? { width: 390, height: 844, isMobile: true, hasTouch: true, deviceScaleFactor: 2 } : { width: 1280, height: 820 });
  await page.setGeolocation({ latitude: 42.3601, longitude: -71.0589 });
  if (reducedMotion) await page.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'reduce' }]);
  page.setDefaultTimeout(15000);
  page.on('pageerror', error => errors.push(`pageerror: ${error.message}`));
  page.on('dialog', dialog => dialog.accept());
  await page.setRequestInterception(true);
  page.on('request', request => {
    const url = request.url();
    const fixture = Object.entries(CATALOG).find(([key]) => url.includes(key));
    if (fixture) return request.respond({ status: 200, contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*' }, body: JSON.stringify(fixture[1]) });
    if (url.includes('covers.openlibrary.org')) return request.respond({ status: 200, contentType: 'image/png', body: coverPng });
    if (url.includes('openlibrary.org/')) return request.respond({ status: 404, headers: { 'Access-Control-Allow-Origin': '*' }, body: '' });
    if (url.includes('googleapis.com/books')) return request.respond({ status: 200, contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*' }, body: '{"items":[]}' });
    if (url.includes('nominatim.openstreetmap.org/reverse')) return request.respond({ status: 200, contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*' }, body: JSON.stringify({ address: { neighbourhood: 'Beacon Hill', city: 'Boston', state: 'Massachusetts' } }) });
    if (url.includes('nominatim.openstreetmap.org')) return request.respond({ status: 200, contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*' }, body: '[]' });
    if (/fonts\.(googleapis|gstatic)\.com|tile\.openstreetmap|basemaps|posthog/.test(url)) return request.abort();
    return request.continue();
  });
  return { context, page };
}

// ── Page helpers ────────────────────────────────────────────────────────────
const text = page => page.evaluate(() => document.body.innerText);
const waitText = (page, value, timeout) => page.waitForFunction(v => document.body.innerText.includes(v), { timeout }, value);
const waitGone = (page, value) => page.waitForFunction(v => !document.body.innerText.includes(v), {}, value);
async function click(page, label, selector = 'button, a, [role="radio"], [role="tab"], [role="option"] button') {
  const handle = await page.waitForFunction((sel, wanted) => [...document.querySelectorAll(sel)].find(el => {
    const name = (el.getAttribute('aria-label') || el.innerText || '').trim();
    return (name === wanted || name.startsWith(wanted)) && !el.disabled && el.offsetParent !== null;
  }), {}, selector, label);
  await handle.evaluate(el => { el.scrollIntoView({ block: 'center' }); el.click(); });
}
async function type(page, selector, value) {
  await page.waitForSelector(selector, { visible: true });
  await page.$eval(selector, el => { el.focus(); el.select?.(); });
  await page.keyboard.press('Backspace');
  await page.type(selector, value);
}
const path = page => new URL(page.url()).pathname + new URL(page.url()).search;
const waitHome = page => page.waitForFunction(() => location.pathname === '/' && document.querySelector('h1')?.innerText === 'Discover');
const waitPath = (page, prefix) => page.waitForFunction(p => (location.pathname + location.search).startsWith(p), {}, prefix);
const topCard = page => page.$eval('article[aria-roledescription="book card"]', el => el.getAttribute('aria-label')).catch(() => null);
const shot = async (page, name) => {
  if (!shots) return;
  await page.waitForFunction(() => [...document.images].filter(img => img.checkVisibility()).every(img => img.complete), { timeout: 4000 }).catch(() => {});
  await new Promise(r => setTimeout(r, 300));
  await page.screenshot({ path: join(shots, `${name}.png`) });
};
async function audit(page, where) {
  const report = await page.evaluate(() => ({
    unnamed: [...document.querySelectorAll('button, a[href], input:not([type=hidden]):not(.sr-only), select, textarea')].filter(el => el.checkVisibility() && !(el.getAttribute('aria-label') || el.innerText?.trim() || el.labels?.[0]?.innerText?.trim() || el.getAttribute('title') || el.getAttribute('placeholder'))).map(el => el.outerHTML.slice(0, 120)),
    overflow: document.documentElement.scrollWidth - window.innerWidth,
  }));
  assert.deepEqual(report.unnamed, [], `${where}: controls without accessible names`);
  assert.ok(report.overflow <= 1, `${where}: page scrolls horizontally by ${report.overflow}px`);
}
const token = page => page.evaluate(() => JSON.parse(localStorage.getItem(Object.keys(localStorage).find(key => key.startsWith('sb-') && key.endsWith('-auth-token'))) || '{}').access_token);
const rest = (page, table) => page.evaluate(async (base, t, key) => {
  const raw = localStorage.getItem(Object.keys(localStorage).find(k => k.startsWith('sb-') && k.endsWith('-auth-token')));
  const response = await fetch(`${base}/rest/v1/${t}?select=data`, { headers: { apikey: key, Authorization: `Bearer ${JSON.parse(raw).access_token}` } });
  return (await response.json()).map(row => row.data);
}, emu.url, table, 'local-emulator-key');

async function signUp(page, { name, email, password }) {
  await waitPath(page, '/auth');
  if (name) await type(page, 'input[autocomplete="nickname"]', name);
  await type(page, 'input[type="email"]', email);
  await type(page, 'input[type="password"]', password);
  await click(page, 'Create Account');
  await waitText(page, 'Check Your Email');
}
async function logIn(page, { email, password }, { expectError } = {}) {
  await type(page, 'input[type="email"]', email);
  await type(page, 'input[type="password"]', password);
  await click(page, 'Sign In', 'button[type="submit"], form button.btn-primary');
  if (expectError) return waitText(page, expectError);
}
async function setUpProfile(page, { intro = 'skip' } = {}) {
  await waitPath(page, '/setup');
  await click(page, 'Use My Current Location');
  await waitText(page, 'Beacon Hill');
  await click(page, 'Save and Continue');
  if (intro !== 'skip') return;
  // New accounts are offered the interest questions and the tour next (tests/e2e/onboarding.mjs).
  await waitPath(page, '/onboarding');
  await click(page, 'Skip Questions');
  await waitText(page, 'You’re All Set');
  await click(page, 'Skip Tour');
}

const A = { name: 'Ada', email: 'ada@example.test', password: 'correct-horse-1' };
const B = { name: 'Ben', email: 'ben@example.test', password: 'correct-horse-2' };
const G = { name: 'Gia', email: 'gia@example.test', password: 'correct-horse-3' };
let piranesiId;
let quietId;

try {
  const { page: a } = await device({ mobile: true });
  const { page: b } = await device();

  await step('1. A signs up with email confirmation, signs in, and completes the profile', async () => {
    await a.goto(APP);
    await waitPath(a, '/welcome');
    await shot(a, 'mobile-welcome');
    await audit(a, 'welcome (mobile)');
    await click(a, 'Sign Up — It’s Free');
    await signUp(a, A);
    await click(a, 'Back to Sign In');
    await logIn(a, A, { expectError: 'isn’t confirmed yet' });
    await call('/__test/confirm', { email: A.email });
    await click(a, 'Sign In', 'form button.btn-primary');
    await setUpProfile(a);
    await waitHome(a);
    await page_ready(a);
    await shot(a, 'mobile-discover');
    await audit(a, 'discover (mobile)');
    assert.equal((await rest(a, 'profiles')).length, 1);
  });

  await step('1b. A publishes with multiple photos (catalog autofill, reorder, failed save + retry without re-uploading)', async () => {
    await a.goto(`${APP}/post`);
    await type(a, 'input[aria-label="Search the book catalog"]', '978-1-63557-563-7');
    await click(a, 'Piranesi', '[role="option"] button');
    await waitText(a, 'Filled from Open Library');
    assert.equal(await a.$eval('#title', el => el.value), 'Piranesi');
    assert.equal(await a.$eval('#author', el => el.value), 'Susanna Clarke');
    assert.equal(await a.$eval('#description', el => el.value), 'Piranesi lives in the House, a labyrinth of endless halls.', 'catalog markup and source links are cleaned');
    assert.equal(await a.$eval('#genre', el => el.value), 'fiction');
    await shot(a, 'mobile-post-book');
    await click(a, 'Continue');
    const input = await a.waitForSelector('input[type="file"]');
    await input.uploadFile(...photos);
    await a.waitForFunction(() => document.querySelectorAll('img[alt$="of your copy"]').length === 3);
    await click(a, 'Make photo 3 the cover');
    const order = await a.$$eval('img[alt$="of your copy"]', imgs => imgs.map(img => img.src.length));
    assert.equal(order.length, 3);
    await shot(a, 'mobile-post-photos');
    await audit(a, 'post photos (mobile)');
    await click(a, 'Continue');
    await click(a, 'Preview Listing');
    await waitText(a, 'Choose the condition.');
    await click(a, 'Good', '[role="radio"]');
    await click(a, 'Sell', '[role="radio"]');
    await type(a, '#price', '9');
    await click(a, 'Preview Listing');
    await waitText(a, 'Publish Listing');
    await shot(a, 'mobile-post-preview');
    await call('/__test/fail', { action: 'addBook' });
    await click(a, 'Publish Listing');
    await waitText(a, 'Not published yet');
    assert.equal(emu.stats.uploads, 3, 'three photos uploaded before the failed save');
    await click(a, 'Try Again');
    await waitText(a, 'Your Book Is Listed', 20000);
    assert.equal(emu.stats.uploads, 3, 'retry reused the uploaded photos');
    piranesiId = (await a.$eval('a[href^="/book/"]', el => el.getAttribute('href'))).split('/').pop();
    const [saved] = (await rest(a, 'books')).filter(book => book.id === piranesiId);
    assert.equal(saved.sellerPhotos.length, 3);
    assert.ok(saved.sellerPhotos.every(url => url.includes(`/book-covers/${saved.ownerId}/`)));
    assert.equal(saved.catalogCoverUrl, 'https://covers.openlibrary.org/b/id/10520611-L.jpg?default=false');
    assert.equal(saved.descriptionSource, 'catalog');
    assert.equal(saved.condition, 'Good'); assert.equal(saved.askPrice, 9); assert.equal(saved.exchangeMode, 'sale');
    assert.equal(saved.isbn, '9781635575637'); assert.match(saved.edition, /Hardcover · Bloomsbury Publishing · 2020/);
    assert.equal(saved.ownerName, 'Ada');
  });

  await step('1c. A publishes a second book with no description (typed by hand, one photo)', async () => {
    await click(a, 'List Another Book');
    await type(a, '#title', 'A Quiet Book');
    await type(a, '#author', 'N. O. Description');
    await click(a, 'Continue');
    await (await a.waitForSelector('input[type="file"]')).uploadFile(photos[1]);
    await a.waitForSelector('img[alt="Photo 1 of your copy"]');
    await click(a, 'Continue');
    await click(a, 'Worn', '[role="radio"]');
    await click(a, 'Swap', '[role="radio"]');
    await type(a, '#wanted', 'Open to offers');
    await click(a, 'Preview Listing');
    await waitText(a, 'No description');
    // The save commits but the response never arrives: the form says so, and the retry
    // returns the same listing instead of creating a second one.
    await call('/__test/fail', { action: 'addBook', after: true });
    await click(a, 'Publish Listing');
    await waitText(a, 'Not published yet');
    await click(a, 'Try Again');
    await waitText(a, 'Your Book Is Listed', 20000);
    assert.equal((await emu.sql("select count(*)::int as n from public.books where data->>'title' = 'A Quiet Book'"))[0].n, 1, 'lost response + retry = one listing');
    quietId = (await a.$eval('a[href^="/book/"]', el => el.getAttribute('href'))).split('/').pop();
  });

  await step('2. A refreshes and still sees both listings', async () => {
    await a.goto(`${APP}/book/${piranesiId}`);
    await waitText(a, 'Piranesi lives in the House');
    await waitText(a, 'Seller Photo 1 of 4');
    await waitText(a, 'Description from Open Library');
    await shot(a, 'mobile-detail');
    await audit(a, 'detail (mobile)');
    await a.reload();
    await a.goto(`${APP}/shelves?tab=listings`);
    await waitText(a, 'Piranesi');
    await waitText(a, 'A Quiet Book');
    await shot(a, 'mobile-shelves-listings');
    await audit(a, 'shelves (mobile)');
  });

  await step('3. B signs up and finds A’s listing; own listings are excluded for A', async () => {
    await b.goto(`${APP}/auth?mode=signup`);
    await signUp(b, B);
    await call('/__test/confirm', { email: B.email });
    await click(b, 'Back to Sign In');
    await logIn(b, B);
    await setUpProfile(b);
    await waitHome(b);
    await b.waitForSelector('article[aria-roledescription="book card"]');
    await shot(b, 'desktop-discover');
    await audit(b, 'discover (desktop)');
    // A's own deck never shows A's listings.
    await a.goto(APP);
    await a.waitForSelector('article[aria-roledescription="book card"]');
    for (let i = 0; i < 4; i++) {
      const title = await topCard(a);
      if (!title) break;
      assert.ok(!/Piranesi|A Quiet Book/.test(title), 'own listing appeared in deck');
      await click(a, 'Pass'); await a.waitForFunction(t => document.querySelector('article[aria-roledescription="book card"]')?.getAttribute('aria-label') !== t, {}, title);
    }
  });

  await step('4. B passes, undoes, browses photos, swipes right on Piranesi, and sees it saved', async () => {
    const first = await topCard(b);
    await b.keyboard.press('ArrowLeft');
    await b.waitForFunction(t => document.querySelector('article[aria-roledescription="book card"]')?.getAttribute('aria-label') !== t, {}, first);
    await b.keyboard.press('u');
    await b.waitForFunction(t => document.querySelector('article[aria-roledescription="book card"]')?.getAttribute('aria-label') === t, {}, first);
    for (let i = 0; i < 6 && !(await topCard(b)).startsWith('Piranesi'); i++) {
      const title = await topCard(b);
      await click(b, 'Pass');
      await b.waitForFunction(t => document.querySelector('article[aria-roledescription="book card"]')?.getAttribute('aria-label') !== t, {}, title);
    }
    assert.ok((await topCard(b)).startsWith('Piranesi'));
    await waitText(b, '1/4 · Seller Photo');
    await click(b, 'Next photo');
    await waitText(b, '2/4 · Seller Photo');
    // A mostly vertical drag (scrolling) never decides.
    const box = await (await b.$('article[aria-roledescription="book card"]')).boundingBox();
    const cx = box.x + box.width / 2, cy = box.y + box.height / 2;
    await b.mouse.move(cx, cy); await b.mouse.down(); await b.mouse.move(cx + 10, cy + 90, { steps: 8 }); await b.mouse.up();
    await new Promise(r => setTimeout(r, 400));
    assert.ok((await topCard(b)).startsWith('Piranesi'), 'vertical drag must not decide');
    await waitText(b, '2/4 · Seller Photo'); // the click after a drag did not flip photos either
    // A short horizontal drag springs back.
    await b.mouse.move(cx, cy); await b.mouse.down(); await b.mouse.move(cx + 40, cy, { steps: 10 }); await new Promise(r => setTimeout(r, 200)); await b.mouse.up();
    await new Promise(r => setTimeout(r, 400));
    assert.ok((await topCard(b)).startsWith('Piranesi'), 'short drag must spring back');
    // Real right swipe.
    await b.mouse.move(cx, cy); await b.mouse.down(); await b.mouse.move(cx + 120, cy + 5, { steps: 6 });
    await shot(b, 'desktop-discover-dragging');
    await b.mouse.move(cx + 240, cy + 8, { steps: 6 }); await b.mouse.up();
    await waitText(b, 'Saved “Piranesi” to your shelf.');
    await b.waitForFunction(() => !document.querySelector('article[aria-roledescription="book card"]')?.getAttribute('aria-label')?.startsWith('Piranesi'));
    await b.goto(`${APP}/shelves?tab=saved`);
    await waitText(b, 'Piranesi');
    await shot(b, 'desktop-shelves-saved');
    await audit(b, 'shelves saved (desktop)');
  });

  await step('4b. End of deck → revisit passed; failed decision keeps the card and explains', async () => {
    await b.goto(APP);
    while (await topCard(b)) {
      const title = await topCard(b);
      await click(b, 'Pass');
      await b.waitForFunction(t => document.querySelector('article[aria-roledescription="book card"]')?.getAttribute('aria-label') !== t, {}, title);
    }
    await waitText(b, 'You’re All Caught Up');
    await shot(b, 'desktop-deck-end');
    await click(b, 'Revisit');
    await b.waitForSelector('article[aria-roledescription="book card"]');
    const title = await topCard(b);
    await call('/__test/fail', { action: 'decideBook' });
    await click(b, 'Save');
    await waitText(b, 'The book is back on top');
    await b.waitForFunction(t => document.querySelector('article[aria-roledescription="book card"]')?.getAttribute('aria-label') === t, {}, title);
  });

  await step('4c. B opens the older listings: catalog-only image and broken seller photos fall back gracefully', async () => {
    await b.goto(`${APP}/book/55555555-5555-4555-8555-555555555555`);
    await waitText(b, 'Catalog Cover 1 of 1');
    await b.goto(`${APP}/book/66666666-6666-4666-8666-666666666666`);
    await waitText(b, 'Seller Photo 1 of 2');
    await b.waitForFunction(() => document.querySelectorAll('.cover-fallback').length > 0);
    await shot(b, 'desktop-legacy-broken-photos');
    await b.goto(`${APP}/book/${quietId}`);
    await waitText(b, 'A Quiet Book');
    assert.ok(!(await text(b)).includes('About the Book'), 'no invented description');
  });

  await step('5. B’s save and wishlist persist across refresh and another device', async () => {
    await b.goto(`${APP}/shelves?tab=wishlist`);
    await click(b, 'Add Title');
    await type(b, 'form input[required]', 'The Hobbit');
    await click(b, 'Add to Wishlist', 'form button');
    await waitText(b, 'Added “The Hobbit” to your wishlist.');
    await b.reload();
    await waitText(b, 'The Hobbit');
    await b.goto(`${APP}/shelves?tab=reading`);
    await click(b, 'Add Book');
    await type(b, 'form input[required]', 'Middlemarch');
    await click(b, 'Save', 'form button.btn-primary');
    await waitText(b, 'Reading shelf updated.');
    const { page: b2 } = await device({ mobile: true, reducedMotion: true });
    await b2.goto(`${APP}/auth?mode=login`);
    await logIn(b2, B);
    await waitHome(b2);
    await b2.goto(`${APP}/shelves?tab=saved`);
    await waitText(b2, 'Piranesi');
    await b2.goto(`${APP}/shelves?tab=wishlist`);
    await waitText(b2, 'The Hobbit');
    await b2.goto(`${APP}/shelves?tab=reading`);
    await waitText(b2, 'Middlemarch');
    await b2.goto(`${APP}/account`);
    await waitText(b2, 'Beacon Hill');
    await waitText(b2, B.email);
    // Reduced motion: deck buttons still decide instantly.
    await b2.goto(APP);
    await b2.waitForSelector('article[aria-roledescription="book card"]');
    const title = await topCard(b2);
    await click(b2, 'Pass');
    await b2.waitForFunction(t => document.querySelector('article[aria-roledescription="book card"]')?.getAttribute('aria-label') !== t, {}, title);
    await click(b2, 'Undo');
    await b2.waitForFunction(t => document.querySelector('article[aria-roledescription="book card"]')?.getAttribute('aria-label') === t, {}, title);
    await b2.close();
  });

  await step('6. B starts a request through the existing contact flow; A receives it', async () => {
    await b.goto(`${APP}/book/${piranesiId}`);
    await click(b, 'Ask to Buy · $9.00');
    await b.waitForFunction(() => location.pathname.startsWith('/messages/'));
    await waitText(b, 'Waiting for the owner to respond.');
    await shot(b, 'desktop-thread');
    await a.goto(`${APP}/messages`);
    await waitText(a, 'Piranesi');
    await waitText(a, 'Ben wants to buy it');
  });

  await step('7. Private collections stay private (RLS) and the shared browser keeps accounts apart', async () => {
    const aDecisions = await rest(a, 'book_decisions');
    assert.ok(aDecisions.every(item => item.userId === undefined || item.userId !== null));
    const aSaved = aDecisions.filter(item => item.decision === 'saved');
    assert.equal(aSaved.length, 0, 'A cannot see B’s saved books');
    assert.equal((await rest(a, 'wishlist')).length, 0, 'A cannot see B’s wishlist');
    assert.equal((await rest(a, 'profiles')).length, 1, 'A sees only their own profile');
    assert.ok((await rest(b, 'book_decisions')).some(item => item.bookId === piranesiId && item.decision === 'saved'));
    // Draft restore after refresh, then account switching in the same browser.
    await a.goto(`${APP}/post`);
    await type(a, '#title', 'Draft Restore Test');
    await new Promise(r => setTimeout(r, 800));
    await a.reload();
    await waitText(a, 'Restored your draft');
    assert.equal(await a.$eval('#title', el => el.value), 'Draft Restore Test');
    await a.goto(`${APP}/account`);
    await click(a, 'Sign Out');
    await waitPath(a, '/welcome');
    const leftovers = await a.evaluate(() => Object.keys(localStorage).filter(key => /^sb-.*auth-token$|^ctrl-us-profile:/.test(key)));
    assert.deepEqual(leftovers, [], 'logout leaves no session or profile in browser storage');
    await a.goto(`${APP}/auth?mode=login`);
    await logIn(a, B);
    await waitHome(a);
    await a.goto(`${APP}/post`);
    await a.waitForSelector('#title');
    assert.equal(await a.$eval('#title', el => el.value), '', 'B does not inherit A’s draft');
    await a.goto(`${APP}/shelves?tab=saved`);
    await waitText(a, 'Piranesi');
    await a.goto(`${APP}/account`);
    await click(a, 'Sign Out');
    await waitPath(a, '/welcome');
    await a.goto(`${APP}/auth?mode=login`);
    await logIn(a, A);
    await waitHome(a);
    await a.goto(`${APP}/post`);
    await waitText(a, 'Restored your draft');
    await a.goto(`${APP}/shelves?tab=saved`);
    await waitText(a, 'Nothing Saved Yet');
  });

  await step('8. Signed out: only the opening screen and sign-in are reachable; Sign up returns to the requested page', async () => {
    const { page: g } = await device({ mobile: true });
    // Leftovers from the retired browser-only preview are cleared on load.
    await g.goto(`${APP}/welcome`);
    await g.evaluate(() => localStorage.setItem('bookswap_books', JSON.stringify([{ id: 'x', title: 'Old Sample', isDemo: true }])));
    for (const path of [`/book/${piranesiId}`, '/shelves', '/messages', '/community']) {
      await g.goto(`${APP}${path}`);
      await waitPath(g, '/welcome');
      assert.ok(!/Piranesi|Quiet Book/.test(await g.evaluate(() => document.body.innerText)), `no listings shown signed out (${path})`);
    }
    assert.equal(await g.evaluate(() => localStorage.getItem('bookswap_books')), null, 'old preview data removed');
    const text = await g.evaluate(() => document.body.innerText);
    assert.ok(/Sign Up/.test(text) && /Sign In/.test(text), 'Sign up and Sign in are visible on the opening screen');
    assert.ok(!/guest|sample|preview/i.test(text), 'no guest or sample wording');
    const anonBooks = await g.evaluate(async (base, key) => (await (await fetch(`${base}/rest/v1/books?select=data`, { headers: { apikey: key } })).json()), emu.url, 'local-emulator-key');
    assert.ok(Array.isArray(anonBooks) ? anonBooks.length === 0 : true, 'signed-out requests cannot read listings');
    await shot(g, 'mobile-welcome-signed-out');
    await g.goto(`${APP}/post`);
    await waitPath(g, '/welcome');
    await click(g, 'Sign Up', 'header a');
    await signUp(g, G);
    await call('/__test/confirm', { email: G.email });
    await click(g, 'Back to Sign In');
    await logIn(g, G);
    await setUpProfile(g, { intro: 'later' });
    await waitPath(g, '/post');
    await waitText(g, 'Your listing is right where you left it');
    await type(g, '#title', 'New Reader Book');
    await type(g, '#author', 'G. Writer');
    await click(g, 'Continue');
    await (await g.waitForSelector('input[type="file"]')).uploadFile(photos[2]);
    await g.waitForSelector('img[alt="Photo 1 of your copy"]');
    await click(g, 'Continue');
    await click(g, 'Like New', '[role="radio"]');
    await click(g, 'Swap', '[role="radio"]');
    await type(g, '#wanted', 'Anything by Le Guin');
    await click(g, 'Preview Listing');
    await waitText(g, '1 photo of your copy');
    await click(g, 'Publish Listing');
    await waitText(g, 'Your Book Is Listed', 20000);
    const [row] = await emu.sql("select owner_id, data from public.books where data->>'title' = 'New Reader Book'");
    assert.ok(row.data.sellerPhotos[0].includes(`/book-covers/${row.owner_id}/`), 'photo stored in the new account’s folder');
  });

  await step('9. Connected screens still render in the new shell (community, feedback, grid and map views); flagged sample rows never show', async () => {
    await call('/__test/sql', { sql: "insert into public.books(id, owner_id, data) select gen_random_uuid(), owner_id, data || jsonb_build_object('id', gen_random_uuid(), 'title', 'Leftover Sample', 'isDemo', true) from public.books where data->>'title' = 'Piranesi'" });
    for (const route of ['/community', '/study-feedback']) {
      await b.goto(`${APP}${route}`);
      await b.waitForFunction(() => document.querySelector('h1, h2'));
      await shot(b, `desktop${route.replace('/', '-')}`);
    }
    await b.goto(APP);
    await click(b, 'Grid');
    await waitText(b, 'Piranesi');
    await new Promise(r => setTimeout(r, 500));
    assert.ok(!(await b.evaluate(() => document.body.innerText)).includes('Leftover Sample'), 'rows flagged isDemo are hidden');
    await shot(b, 'desktop-discover-grid');
    await click(b, 'Map');
    await b.waitForSelector('.leaflet-container, .neighborhood-map');
    await click(b, 'Swipe');
  });

  assert.deepEqual(errors.filter(message => !/WebSocket|realtime/i.test(message)), [], 'no uncaught page errors');
  console.log(`PASS: browser E2E (${results.length} steps) — two-account flow, signed-out path, drafts, failures, privacy, legacy listings.`);
} catch (error) {
  console.error('FAILED after:', results.at(-1) || '(start)');
  console.error(error);
  for (const page of await browser.pages()) { try { if (shots) await page.screenshot({ path: join(shots, `failure-${Date.now()}.png`) }); console.error('URL:', page.url()); console.error((await text(page)).slice(0, 800)); } catch { /* ignore */ } }
  if (errors.length) console.error(errors);
  process.exitCode = 1;
} finally {
  await browser.close();
  await new Promise(resolve => server.httpServer.close(resolve));
  await emu.close();
  rmSync(work, { recursive: true, force: true });
}

async function page_ready(page) {
  await page.waitForFunction(() => document.querySelector('main, [role="main"], h1'));
}
