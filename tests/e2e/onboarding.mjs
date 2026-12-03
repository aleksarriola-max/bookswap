// Browser check of the interest questionnaire and the guided tour, on mobile and desktop,
// against the local Supabase stand-in (tests/e2e/emulator.mjs, with migration 007).
//   node tests/e2e/onboarding.mjs
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer';
import { build, preview } from 'vite';
import { startEmulator } from './emulator.mjs';

const root = fileURLToPath(new URL('../..', import.meta.url));
const work = mkdtempSync(join(tmpdir(), 'bookswap-onboarding-'));
const EMU_PORT = 54335, APP_PORT = 4182, APP = `http://127.0.0.1:${APP_PORT}`, KEY = 'local-emulator-key';
execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', join(work, 'key.pem'), '-out', join(work, 'cert.pem'), '-days', '2', '-subj', '/CN=localhost', '-addext', 'subjectAltName=DNS:localhost,IP:127.0.0.1'], { stdio: 'ignore' });
const emu = await startEmulator({ port: EMU_PORT, key: readFileSync(join(work, 'key.pem')), cert: readFileSync(join(work, 'cert.pem')) });
process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0';
await fetch(`${emu.url}/__test/auth`, { method: 'POST', body: JSON.stringify({ autoconfirm: true }) });
process.env.VITE_SUPABASE_URL = emu.url;
process.env.VITE_SUPABASE_PUBLISHABLE_KEY = KEY;
const outDir = join(work, 'dist');
await build({ root, logLevel: 'silent', build: { outDir, emptyOutDir: true } });
const server = await preview({ root, logLevel: 'silent', build: { outDir }, preview: { port: APP_PORT, strictPort: true, host: '127.0.0.1' } });
const browser = await puppeteer.launch({ headless: true, acceptInsecureCerts: true, args: ['--ignore-certificate-errors'] });
const errors = [];

async function device({ mobile = false, reducedMotion = false } = {}) {
  const context = await browser.createBrowserContext();
  await context.overridePermissions(APP, ['geolocation']);
  const page = await context.newPage();
  await page.setViewport(mobile ? { width: 390, height: 844, isMobile: true, hasTouch: true } : { width: 1280, height: 820 });
  if (reducedMotion) await page.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'reduce' }]);
  await page.setGeolocation({ latitude: 42.3601, longitude: -71.0589 });
  page.setDefaultTimeout(15000);
  page.on('pageerror', error => errors.push(error.message));
  await page.setRequestInterception(true);
  page.on('request', request => {
    const url = request.url();
    if (url.includes('nominatim')) return request.respond({ status: 200, contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*' }, body: JSON.stringify({ address: { neighbourhood: 'Beacon Hill', city: 'Boston' } }) });
    if (/fonts\.|openlibrary|googleapis|tile|basemaps|posthog|overpass/.test(url)) return request.abort();
    return request.continue();
  });
  return page;
}
const text = page => page.evaluate(() => document.body.innerText);
// textContent, so labels styled in capitals (eyebrows) still match as written.
const waitText = (page, value) => page.waitForFunction(v => document.body.textContent.includes(v), {}, value);
const waitPath = (page, path) => page.waitForFunction(p => location.pathname === p, {}, path);
async function click(page, label, selector = 'button, a') {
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
async function signUp(page, person) {
  await page.goto(`${APP}/auth?mode=signup`);
  await type(page, 'input[autocomplete="nickname"]', person.name);
  await type(page, 'input[type="email"]', person.email);
  await type(page, 'input[type="password"]', person.password);
  await click(page, 'Create Account', 'form button.btn-primary');
  await waitPath(page, '/setup');
  await click(page, 'Use My Current Location');
  await waitText(page, 'Beacon Hill');
  await click(page, 'Save and Continue');
}
async function signIn(page, person) {
  await page.goto(`${APP}/auth?mode=login`);
  await type(page, 'input[type="email"]', person.email);
  await type(page, 'input[type="password"]', person.password);
  await click(page, 'Sign In', 'form button.btn-primary');
  await page.waitForFunction(() => location.pathname === '/' && document.querySelector('h1')?.innerText === 'Discover');
}
// An account made directly through the API, standing in for a reader from before onboarding.
async function apiAccount({ name, email, password }) {
  const post = (path, body, token) => fetch(`${emu.url}${path}`, { method: 'POST', headers: { apikey: KEY, 'content-type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body) });
  await post('/auth/v1/signup', { email, password, data: { name } });
  const session = await (await post('/auth/v1/token?grant_type=password', { email, password })).json();
  const act = async (action, args = {}) => {
    const response = await post('/rest/v1/rpc/bookswap_action', { action, args }, session.access_token);
    const body = await response.json();
    if (!response.ok) throw new Error(`${action}: ${JSON.stringify(body)}`);
    return body;
  };
  await act('saveProfile', { name, lat: 42.3605, lng: -71.0595, neighborhood: 'Beacon Hill, Boston' });
  return { id: session.user.id, name, act };
}
const idFor = email => [...emu.users.values()].find(user => user.email === email)?.id;
const profileOf = async email => (await emu.db.query('select data from public.profiles where user_id = $1', [idFor(email)])).rows[0]?.data;
const writes = () => ['addBook', 'createRequest', 'sendMessage', 'decideBook', 'addWish'].reduce((sum, name) => sum + (emu.stats.rpc[name] || 0), 0);

// The tour card is on screen, fully visible, with a visible highlight (unless it shows an illustration).
async function tourAt(page, title, { highlight = true, visual = false } = {}) {
  await page.waitForFunction(t => document.querySelector('#tour-title')?.innerText === t, {}, title);
  await new Promise(resolve => setTimeout(resolve, 350));
  const layout = await page.evaluate(() => {
    const card = document.querySelector('[data-guided-tour] [role="dialog"]').getBoundingClientRect();
    const spot = document.querySelector('[data-tour-highlight]')?.getBoundingClientRect();
    return { card: { top: card.top, left: card.left, bottom: card.bottom, right: card.right }, spot: spot && { top: spot.top, bottom: spot.bottom, left: spot.left, right: spot.right },
      vw: innerWidth, vh: innerHeight, visual: Boolean(document.querySelector('[data-tour-visual]')), focused: Boolean(document.activeElement?.closest('[data-guided-tour]')), active: document.activeElement?.outerHTML.slice(0, 160) };
  });
  const inside = box => box.top >= -1 && box.left >= -1 && box.bottom <= layout.vh + 1 && box.right <= layout.vw + 1;
  assert.ok(inside(layout.card), `${title}: the tooltip fits on screen ${JSON.stringify(layout)}`);
  assert.ok(layout.focused, `${title}: keyboard focus is in the tour (focus is on ${layout.active})`);
  if (highlight) assert.ok(layout.spot && inside(layout.spot) && layout.spot.bottom - layout.spot.top > 8, `${title}: the highlight is visible`);
  assert.equal(layout.visual, visual, `${title}: illustration ${visual ? 'shown' : 'not shown'}`);
  return layout;
}
const tourButton = (page, label) => click(page, label, '[data-guided-tour] button');

const done = [];
const step = async (name, fn) => { console.log(`… ${name}`); await fn(); done.push(name); };
const R = { name: 'Rae', email: 'rae@example.test', password: 'correct-horse-1' };
const O = { name: 'Otto', email: 'otto@example.test', password: 'correct-horse-2' };

try {
  const phone = await device({ mobile: true, reducedMotion: true });
  await step('New reader: three short questions with progress, Back, Skip and “I’m Open to Anything”', async () => {
    await signUp(phone, R);
    await waitPath(phone, '/onboarding');
    await waitText(phone, 'Question 1 of 3');
    await click(phone, 'I’m Open to Anything');
    assert.equal(await phone.$eval('button[aria-pressed="true"]', el => el.innerText.includes('Open to Anything')), true);
    await click(phone, '🔍');
    await click(phone, '🚀');
    assert.equal(await phone.$$eval('button[aria-pressed="true"]', els => els.length), 2, 'choosing a genre clears “open to anything”');
    await click(phone, 'Continue');
    await waitText(phone, 'Any Favorite Books or Authors?');
    await type(phone, 'input[placeholder^="For example"]', 'Andy Weir');
    await click(phone, 'Add');
    await phone.waitForSelector('button[aria-label="Remove Andy Weir"]');
    await click(phone, 'Back');
    await waitText(phone, 'What Do You Like to Read?');
    assert.equal(await phone.$$eval('button[aria-pressed="true"]', els => els.length), 2, 'Back keeps earlier answers');
    await click(phone, 'Continue');
    await click(phone, 'Continue');
    await waitText(phone, 'How Do You Want to Get Books?');
    await click(phone, 'Buy Books', '[role="radio"]');
    await click(phone, 'Finish');
    await waitText(phone, 'You’re All Set');
    assert.match(await text(phone), /We’ll show Sci-Fi and Mystery first/);
    const profile = await profileOf(R.email);
    assert.deepEqual([...profile.preferences.genres].sort(), ['mystery', 'scifi']);
    assert.deepEqual(profile.preferences.favorites, ['Andy Weir']);
    assert.equal(profile.preferences.mode, 'buy');
    assert.equal(profile.onboarding.questionnaire, 'completed');
  });

  await step('Tour with no listings nearby (mobile, reduced motion): every step, illustrations, Back/Next, keyboard, nothing written', async () => {
    const before = writes();
    await click(phone, 'Start the Tour');
    await tourAt(phone, 'Discover Books Nearby', { visual: true });
    assert.match(await text(phone), /Tour Illustration · Not a Real Listing/i);
    await tourButton(phone, 'Next');
    await tourAt(phone, 'Save or Pass', { visual: true });
    await tourButton(phone, 'Back');
    await tourAt(phone, 'Discover Books Nearby', { visual: true });
    await phone.keyboard.press('ArrowRight');
    await tourAt(phone, 'Save or Pass', { visual: true });
    await tourButton(phone, 'Next');
    await waitPath(phone, '/shelves');
    await tourAt(phone, 'Everything in Shelves');
    await tourButton(phone, 'Next');
    await waitPath(phone, '/post');
    await tourAt(phone, 'List a Book in a Minute');
    await tourButton(phone, 'Next');
    await tourAt(phone, 'Contact the Owner', { highlight: false, visual: true });
    await tourButton(phone, 'Next');
    await waitPath(phone, '/messages');
    await tourAt(phone, 'Continue in Messages');
    assert.ok(!(await text(phone)).includes('Next'), 'the last step offers Finish');
    await tourButton(phone, 'Finish');
    await waitPath(phone, '/');
    await phone.waitForFunction(() => !document.querySelector('[data-guided-tour]'));
    assert.equal(writes(), before, 'the tour saved, sent and published nothing');
    assert.equal((await profileOf(R.email)).onboarding.tour, 'completed');
  });

  await step('Finished onboarding does not come back after signing in again or on another device', async () => {
    await phone.reload();
    await phone.waitForFunction(() => document.querySelector('h1')?.innerText === 'Discover');
    await new Promise(resolve => setTimeout(resolve, 800));
    assert.ok(!(await phone.$('[data-guided-tour]')), 'no tour');
    assert.ok(!(await text(phone)).includes('Personalize Your Discovery'), 'no invitation');
    const desk = await device();
    await signIn(desk, R);
    await new Promise(resolve => setTimeout(resolve, 800));
    assert.ok(!(await text(desk)).includes('Personalize Your Discovery'));
    await desk.goto(`${APP}/account`);
    await waitText(desk, 'Sci-Fi, Mystery · 1 Favorite · Buying');
  });

  // Neighbor listings: two that fit Rae's interests, two that don't.
  const seller = await apiAccount(O);
  const listing = (title, author, genre, extra = {}) => seller.act('addBook', { title, author, genre, condition: 'Good', exchangeMode: 'sale', askPrice: 6, lat: 42.3606, lng: -71.0594,
    ownerId: seller.id, ownerName: seller.name, catalogCoverUrl: 'https://covers.openlibrary.org/b/id/1-L.jpg', sellerPhotos: [], ...extra });
  await listing('A Kids Story', 'Pat Lee', 'kids');
  await listing('Old Empires', 'Dee Historian', 'history');
  await listing('The Quiet Case', 'Mo Sleuth', 'mystery');
  const favorite = await listing('Project Hail Mary', 'Andy Weir', 'scifi', { exchangeMode: 'exchange', askPrice: null, exchangeWanted: 'Any novel' });

  const desk = await device();
  await step('Discover puts a named favorite first, labels matches, and explains when it broadens', async () => {
    await signIn(desk, R);
    await desk.waitForSelector('article[aria-roledescription="book card"]');
    assert.equal(await desk.$eval('article[aria-roledescription="book card"]', el => el.getAttribute('aria-label')), 'Project Hail Mary by Andy Weir');
    await waitText(desk, 'Matches Your Interests');
    assert.match(await text(desk), /4 books within/, 'interests never hide books');
    // Narrow interests: only one book matches, so Discover says it added other genres.
    await desk.goto(`${APP}/account`);
    await click(desk, 'Reading Interests');
    await waitPath(desk, '/onboarding');
    await waitText(desk, 'Question 1 of 3');
    assert.equal(await desk.$$eval('button[aria-pressed="true"]', els => els.length), 2, 'saved answers are filled in');
    await click(desk, '🚀');
    await click(desk, 'Continue');
    await click(desk, 'Remove Andy Weir');
    await click(desk, 'Continue');
    await click(desk, 'Save Interests');
    await waitPath(desk, '/account');
    await waitText(desk, 'Your interests are updated.');
    await desk.goto(APP);
    await waitText(desk, 'Only 1 nearby book matches your interests, so we’ve added other genres');
    await desk.waitForSelector('article[aria-roledescription="book card"]');
    assert.equal(await desk.$eval('article[aria-roledescription="book card"]', el => el.getAttribute('aria-label')), 'The Quiet Case by Mo Sleuth');
  });

  await step('Replay Tour from Settings (desktop): real controls are highlighted, clicks underneath are blocked, Escape skips', async () => {
    const before = writes();
    await desk.goto(`${APP}/account`);
    await click(desk, 'Replay Tour');
    await waitPath(desk, '/');
    await tourAt(desk, 'Discover Books Nearby');
    // Clicking the highlighted Save button does nothing while the tour is open.
    await tourButton(desk, 'Next');
    const layout = await tourAt(desk, 'Save or Pass');
    await desk.mouse.click((layout.spot.left + layout.spot.right) / 2, (layout.spot.top + layout.spot.bottom) / 2);
    await desk.keyboard.press('Enter');
    await tourButton(desk, 'Next');
    await tourAt(desk, 'Everything in Shelves');
    await tourButton(desk, 'Next');
    await tourAt(desk, 'List a Book in a Minute');
    await tourButton(desk, 'Next');
    await desk.waitForFunction(() => location.pathname.startsWith('/book/'));
    const contact = await tourAt(desk, 'Contact the Owner');
    await desk.mouse.click((contact.spot.left + contact.spot.right) / 2, (contact.spot.top + contact.spot.bottom) / 2);
    // Tab stays inside the tour.
    for (let i = 0; i < 6; i++) await desk.keyboard.press('Tab');
    assert.ok(await desk.evaluate(() => Boolean(document.activeElement?.closest('[data-guided-tour]'))), 'focus stays in the tour');
    await desk.keyboard.press('Escape');
    await waitPath(desk, '/account');
    await desk.waitForFunction(() => !document.querySelector('[data-guided-tour]'));
    assert.equal(writes(), before, 'the tour saved, sent and published nothing');
    assert.equal((await profileOf(R.email)).onboarding.tour, 'dismissed');
    assert.equal((await emu.db.query('select count(*)::int as n from public.book_decisions')).rows[0].n, 0);
    assert.equal((await emu.db.query('select count(*)::int as n from public.requests')).rows[0].n, 0);
    void favorite;
  });

  await step('Existing reader: offered the introduction once, never blocked', async () => {
    const page = await device({ mobile: true });
    await signIn(page, O);
    await waitText(page, 'Personalize Your Discovery');
    assert.ok((await profileOf(O.email)).onboarding.introOfferedAt, 'the offer is recorded on the account');
    await click(page, 'Not Now');
    await page.waitForFunction(() => !document.body.innerText.includes('Personalize Your Discovery'));
    await page.reload();
    await page.waitForFunction(() => document.querySelector('h1')?.innerText === 'Discover');
    await new Promise(resolve => setTimeout(resolve, 800));
    assert.ok(!(await text(page)).includes('Personalize Your Discovery'), 'offered only once');
    await page.goto(`${APP}/account`);
    await waitText(page, 'Not set yet');
    await waitText(page, 'Replay Tour');
  });

  assert.deepEqual(errors, []);
  console.log(`PASS: onboarding (${done.length} steps) — questionnaire, account-synced interests, Discover ranking and broadening, guided tour on mobile and desktop, no writes, replay and one-time invitation.`);
} catch (error) {
  console.error('FAILED after:', done.at(-1) || '(start)');
  console.error(error);
  for (const page of await browser.pages()) { try { console.error('URL:', page.url()); console.error((await page.evaluate(() => document.body.innerText)).slice(0, 600)); } catch { /* ignore */ } }
  process.exitCode = 1;
} finally {
  await browser.close();
  await new Promise(resolve => server.httpServer.close(resolve));
  await emu.close();
  rmSync(work, { recursive: true, force: true });
}
