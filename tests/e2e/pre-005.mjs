// Browser check of the "pending migration" fallback: the new app against a database that
// has migrations 002–004 but not 005, then 005 applied while people are signed in.
//   node tests/e2e/pre-005.mjs
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { deflateSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer';
import { build, preview } from 'vite';
import { startEmulator } from './emulator.mjs';

const root = fileURLToPath(new URL('../..', import.meta.url));
const work = mkdtempSync(join(tmpdir(), 'ctrl-us-pre005-'));
const EMU_PORT = 54332, APP_PORT = 4180, APP = `http://127.0.0.1:${APP_PORT}`;

function png([r, g, b]) {
  const table = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = buf => { let c = 0xffffffff; for (const byte of buf) c = table[(c ^ byte) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (type, data) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type), data]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([len, td, c]); };
  const header = Buffer.alloc(13); header.writeUInt32BE(120, 0); header.writeUInt32BE(160, 4); header[8] = 8; header[9] = 2;
  const row = Buffer.alloc(1 + 360); for (let x = 0; x < 120; x++) row.set([r, g, b], 1 + x * 3);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', header), chunk('IDAT', deflateSync(Buffer.concat(Array(160).fill(row)))), chunk('IEND', Buffer.alloc(0))]);
}
const photos = [[38, 76, 59], [138, 63, 38]].map((color, i) => { const path = join(work, `p${i}.png`); writeFileSync(path, png(color)); return path; });

execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', join(work, 'key.pem'), '-out', join(work, 'cert.pem'), '-days', '2', '-subj', '/CN=localhost', '-addext', 'subjectAltName=DNS:localhost,IP:127.0.0.1'], { stdio: 'ignore' });
const emu = await startEmulator({ port: EMU_PORT, key: readFileSync(join(work, 'key.pem')), cert: readFileSync(join(work, 'cert.pem')), migrations: ['002_community_features', '003_demo_preview', '004_marketplace'] });
const confirm = email => fetch(`${emu.url}/__test/confirm`, { method: 'POST', body: JSON.stringify({ email }) });
process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0';
process.env.VITE_SUPABASE_URL = emu.url;
process.env.VITE_SUPABASE_PUBLISHABLE_KEY = 'local-emulator-key';
const outDir = join(work, 'dist');
await build({ root, logLevel: 'silent', build: { outDir, emptyOutDir: true } });
const server = await preview({ root, logLevel: 'silent', build: { outDir }, preview: { port: APP_PORT, strictPort: true, host: '127.0.0.1' } });
const browser = await puppeteer.launch({ headless: true, acceptInsecureCerts: true, args: ['--ignore-certificate-errors'] });
const errors = [];

async function device() {
  const context = await browser.createBrowserContext();
  await context.overridePermissions(APP, ['geolocation']);
  const page = await context.newPage();
  await page.setViewport({ width: 1200, height: 820 });
  await page.setGeolocation({ latitude: 42.3601, longitude: -71.0589 });
  page.setDefaultTimeout(15000);
  page.on('pageerror', error => errors.push(error.message));
  page.on('dialog', dialog => dialog.accept());
  await page.setRequestInterception(true);
  page.on('request', request => {
    const url = request.url();
    if (url.includes('nominatim')) return request.respond({ status: 200, contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*' }, body: JSON.stringify({ address: { neighbourhood: 'Beacon Hill', city: 'Boston' } }) });
    if (/fonts\.|openlibrary|googleapis|tile|basemaps|posthog/.test(url)) return request.abort();
    return request.continue();
  });
  return page;
}
const waitText = (page, value) => page.waitForFunction(v => document.body.innerText.includes(v), {}, value);
async function click(page, label, selector = 'button, a, [role="radio"]') {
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
const home = page => page.waitForFunction(() => location.pathname === '/' && document.querySelector('h1')?.innerText === 'Discover');
async function register(page, person) {
  await page.goto(`${APP}/auth?mode=signup`);
  await type(page, 'input[autocomplete="nickname"]', person.name);
  await type(page, 'input[type="email"]', person.email);
  await type(page, 'input[type="password"]', person.password);
  await click(page, 'Create Account');
  await waitText(page, 'Check Your Email');
  await confirm(person.email);
  await click(page, 'Back to Sign In');
  await login(page, person);
}
async function login(page, person) {
  await type(page, 'input[type="email"]', person.email);
  await type(page, 'input[type="password"]', person.password);
  await click(page, 'Sign In', 'form button.btn-primary');
}
async function setup(page) {
  await page.waitForFunction(() => location.pathname === '/setup');
  await click(page, 'Use My Current Location');
  await waitText(page, 'Beacon Hill');
  await click(page, 'Save and Continue');
  // Without 007 the questions and tour still work; progress is kept on this device.
  await page.waitForFunction(() => location.pathname === '/onboarding');
  await click(page, 'Skip Questions');
  await waitText(page, 'You’re All Set');
  await click(page, 'Skip Tour');
  await home(page);
}
const A = { name: 'Ada', email: 'ada@example.test', password: 'correct-horse-1' };
const B = { name: 'Ben', email: 'ben@example.test', password: 'correct-horse-2' };
const done = [];
const step = async (name, fn) => { console.log(`… ${name}`); await fn(); done.push(name); };

try {
  const a = await device();
  const b = await device();
  await step('Without 005: sign-up and profile setup work (profile kept in account metadata)', async () => {
    await register(a, A);
    await setup(a);
    await waitText(a, 'missing update 005');
  });
  await step('Without 005: publishing keeps seller photos in the legacy fields', async () => {
    await a.goto(`${APP}/post`);
    await waitText(a, 'only your first four photos');
    await type(a, '#title', 'Legacy Server Book');
    await type(a, '#author', 'Old Schema');
    await click(a, 'Continue');
    await (await a.waitForSelector('input[type="file"]')).uploadFile(...photos);
    await a.waitForFunction(() => document.querySelectorAll('img[alt$="of your copy"]').length === 2);
    await click(a, 'Continue');
    await click(a, 'Good', '[role="radio"]');
    await click(a, 'Sell', '[role="radio"]');
    await type(a, '#price', '6');
    await click(a, 'Preview Listing');
    await click(a, 'Publish Listing');
    await waitText(a, 'Your Book Is Listed');
    const [row] = await emu.sql("select owner_id, data from public.books where data->>'title' = 'Legacy Server Book'");
    assert.ok(row.data.imageDataUrl.includes(`/book-covers/${row.owner_id}/`), 'lead seller photo stored');
    assert.equal(row.data.photoUrls.length, 1, 'second seller photo stored');
  });
  await step('Without 005: another account finds it, sees seller photos, wishlist and requests work; saving explains the pending update', async () => {
    await register(b, B);
    await setup(b);
    await b.waitForSelector('article[aria-roledescription="book card"]');
    assert.ok((await b.$eval('article[aria-roledescription="book card"]', el => el.getAttribute('aria-label'))).startsWith('Legacy Server Book'));
    await waitText(b, '1/2 · Seller Photo');
    await click(b, 'Save');
    await waitText(b, 'latest database update');
    await b.goto(`${APP}/shelves?tab=wishlist`);
    await click(b, 'Add Title');
    await type(b, 'form input[required]', 'Dune');
    await click(b, 'Add to Wishlist', 'form button');
    await waitText(b, 'Added “Dune” to your wishlist.');
    const book = (await emu.sql("select id from public.books where data->>'title' = 'Legacy Server Book'"))[0].id;
    await b.goto(`${APP}/book/${book}`);
    await click(b, 'Ask to Buy');
    await b.waitForFunction(() => location.pathname.startsWith('/messages/'));
  });
  await step('Without 005: the profile is restored on a second device without setup', async () => {
    const b2 = await device();
    await b2.goto(`${APP}/auth?mode=login`);
    await login(b2, B);
    await home(b2);
    await b2.close();
  });
  await step('After applying 005 live: profiles move into the table, saving works, the notice disappears', async () => {
    await emu.db.exec(await readFile(new URL('../../supabase/migrations/005_revamp.sql', import.meta.url), 'utf8'));
    await b.goto(APP);
    await home(b);
    await b.waitForFunction(() => !document.body.innerText.includes('missing update 005'));
    assert.equal((await emu.sql('select count(*)::int as n from public.profiles'))[0].n, 1, 'B’s profile uploaded from metadata');
    await click(b, 'Save');
    await waitText(b, 'to your shelf.');
    assert.equal((await emu.sql("select count(*)::int as n from public.book_decisions where data->>'decision' = 'saved'"))[0].n, 1);
  });
  assert.deepEqual(errors.filter(message => !/WebSocket|realtime/i.test(message)), []);
  console.log(`PASS: pre-005 fallback (${done.length} steps) — accounts, profile, publishing with photos, discovery, wishlist, requests; then live upgrade to 005.`);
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
