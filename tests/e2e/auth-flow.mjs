// Browser check of every email-authentication branch against the local Supabase stand-in,
// which sends real confirmation/recovery links to a test mailbox (tests/e2e/emulator.mjs).
//   node tests/e2e/auth-flow.mjs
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
const work = mkdtempSync(join(tmpdir(), 'bookswap-auth-'));
const EMU_PORT = 54334, APP_PORT = 4181, APP = `http://127.0.0.1:${APP_PORT}`;
execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', join(work, 'key.pem'), '-out', join(work, 'cert.pem'), '-days', '2', '-subj', '/CN=localhost', '-addext', 'subjectAltName=DNS:localhost,IP:127.0.0.1'], { stdio: 'ignore' });
const emu = await startEmulator({ port: EMU_PORT, key: readFileSync(join(work, 'key.pem')), cert: readFileSync(join(work, 'cert.pem')) });
process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0';
const call = async (path, body) => (await fetch(`${emu.url}${path}`, { method: 'POST', body: JSON.stringify(body || {}) })).json();
const mailbox = async () => (await fetch(`${emu.url}/__test/mailbox`)).json();
const lastLink = async (to, type) => (await mailbox()).filter(mail => mail.to === to && mail.type === type).at(-1)?.link;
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
  await page.setViewport({ width: 1100, height: 820 });
  await page.setGeolocation({ latitude: 42.3601, longitude: -71.0589 });
  page.setDefaultTimeout(15000);
  page.on('pageerror', error => errors.push(error.message));
  await page.setRequestInterception(true);
  page.on('request', request => {
    const url = request.url();
    if (url.includes('nominatim')) return request.respond({ status: 200, contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*' }, body: JSON.stringify({ address: { neighbourhood: 'Beacon Hill', city: 'Boston' } }) });
    if (/fonts\.|openlibrary|googleapis|tile|basemaps|posthog/.test(url)) return request.abort();
    return request.continue();
  });
  return page;
}
const text = page => page.evaluate(() => document.body.innerText);
const waitText = (page, value) => page.waitForFunction(v => document.body.innerText.includes(v), {}, value);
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
async function signUpForm(page, { name, email, password }) {
  await page.goto(`${APP}/auth?mode=signup`);
  await type(page, 'input[autocomplete="nickname"]', name);
  await type(page, 'input[type="email"]', email);
  await type(page, 'input[type="password"]', password);
  await click(page, 'Create Account', 'form button.btn-primary');
}
async function signInForm(page, { email, password }) {
  await type(page, 'input[type="email"]', email);
  await type(page, 'input[type="password"]', password);
  await click(page, 'Sign In', 'form button.btn-primary');
}
const done = [];
const step = async (name, fn) => { console.log(`… ${name}`); await fn(); done.push(name); };
const A = { name: 'Ada', email: 'ada@example.test', password: 'correct-horse-1' };
const B = { name: 'Bea', email: 'bea@example.test', password: 'correct-horse-2' };
const C = { name: 'Cy', email: 'cy@example.test', password: 'correct-horse-3' };

try {
  const page = await device();
  await step('Confirmation on: sign-up sends one email and shows Check Your Email with resend + return actions', async () => {
    await page.goto(`${APP}/auth?mode=signup`);
    await waitText(page, 'We’ll email you a link to confirm your address');
    await signUpForm(page, A);
    await waitText(page, 'Check Your Email');
    assert.match(await text(page), /We sent a confirmation link to ada@example\.test/);
    assert.equal((await mailbox()).filter(mail => mail.to === A.email).length, 1);
    assert.ok(await page.$$eval('button', els => els.some(el => /^Resend in \d+s$/.test(el.innerText) && el.disabled)), 'resend is rate-limited for a minute');
    await click(page, 'Back to Sign In');
    await waitText(page, 'Sign In to BookSwap');
  });
  await step('Signing in before confirming explains it and sends a new link', async () => {
    await page.goto(`${APP}/auth?mode=login`);
    await signInForm(page, A);
    await waitText(page, 'isn’t confirmed yet');
    assert.ok(!(await text(page)).includes('Check Your Email'), 'no Check Your Email until a link is actually sent');
    await click(page, 'Send a New Confirmation Link');
    await waitText(page, 'Check Your Email');
    assert.equal((await mailbox()).filter(mail => mail.to === A.email).length, 2);
  });
  await step('An expired link explains what happened and offers a new one; the new link signs in', async () => {
    const stale = await lastLink(A.email, 'signup');
    await call('/__test/expire', { email: A.email });
    await page.goto(stale);
    await waitPath(page, '/auth');
    await waitText(page, 'expired or was already used');
    assert.ok(!(await page.evaluate(() => location.hash)), 'error details are removed from the address bar');
    await type(page, 'input[type="email"]', A.email);
    await click(page, 'Send a New Confirmation Link');
    await waitText(page, 'Check Your Email');
    await page.goto(await lastLink(A.email, 'signup'));
    await waitPath(page, '/setup');
    await waitText(page, 'Your email is confirmed and you’re signed in.');
    await click(page, 'Use My Current Location');
    await waitText(page, 'Beacon Hill');
    await click(page, 'Save and Continue');
    await waitPath(page, '/onboarding');
    await click(page, 'Skip Questions');
    await waitText(page, 'You’re All Set');
    await click(page, 'Skip Tour');
    await page.waitForFunction(() => location.pathname === '/' && document.querySelector('h1')?.innerText === 'Discover');
  });
  await step('Already confirmed: reusing the link and signing up again both give clear answers', async () => {
    const other = await device();
    await other.goto((await mailbox()).filter(mail => mail.to === A.email).at(-1).link);
    await waitText(other, 'expired or was already used');
    assert.match(await text(other), /If you already confirmed your email, sign in/);
    await signUpForm(other, A);
    await waitText(other, 'An account with this email already exists');
    assert.ok(!(await text(other)).includes('Check Your Email'));
    await other.goto(`${APP}/auth?mode=login`);
    await signInForm(other, A);
    await other.waitForFunction(() => location.pathname === '/');
  });
  await step('A failed confirmation email is reported, nothing is lost, and retrying works', async () => {
    const p = await device();
    await call('/__test/auth', { failMail: 1 });
    await signUpForm(p, B);
    await waitText(p, 'We couldn’t send the email just now');
    assert.ok(!(await text(p)).includes('Check Your Email'));
    assert.equal(await p.$eval('input[type="email"]', el => el.value), B.email, 'the form keeps what was typed');
    await click(p, 'Create Account', 'form button.btn-primary');
    await waitText(p, 'Check Your Email');
    assert.equal((await mailbox()).filter(mail => mail.to === B.email).length, 1);
  });
  await step('Password reset: email, link, new password, sign in with it; an expired reset link is explained', async () => {
    const p = await device();
    await p.goto(`${APP}/auth?mode=forgot`);
    await type(p, 'input[type="email"]', A.email);
    await click(p, 'Send Reset Link', 'form button.btn-primary');
    await waitText(p, 'Check Your Email');
    await waitText(p, 'we sent a link to choose a new password');
    const link = await lastLink(A.email, 'recovery');
    await p.goto(link);
    await waitPath(p, '/auth/reset');
    await waitText(p, 'Choose a New Password');
    await type(p, 'input[type="password"]', 'brand-new-pass-9');
    await click(p, 'Save Password');
    await p.waitForFunction(() => location.pathname === '/');
    const q = await device();
    await q.goto(link);
    await waitText(q, 'This Reset Link Has Expired');
    await q.goto(`${APP}/auth?mode=login`);
    await signInForm(q, { email: A.email, password: 'brand-new-pass-9' });
    await q.waitForFunction(() => location.pathname === '/');
  });
  await step('Confirmation off: sign-up signs the person straight in, with no Check Your Email', async () => {
    await call('/__test/auth', { autoconfirm: true });
    const p = await device();
    await p.goto(`${APP}/auth?mode=signup`);
    await waitText(p, 'Create Your BookSwap Account');
    await new Promise(resolve => setTimeout(resolve, 300));
    assert.ok(!(await text(p)).includes('We’ll email you a link'), 'no promise of an email');
    const before = (await mailbox()).length;
    await signUpForm(p, C);
    await waitPath(p, '/setup');
    assert.ok(!(await text(p)).includes('Check Your Email'));
    assert.equal((await mailbox()).length, before, 'no email sent');
  });
  assert.deepEqual(errors, []);
  console.log(`PASS: email auth (${done.length} steps) — confirmation on/off, resend, unconfirmed sign-in, expired and reused links, delivery failure, password reset.`);
} catch (error) {
  console.error('FAILED after:', done.at(-1) || '(start)');
  console.error(error);
  for (const page of await browser.pages()) { try { console.error('URL:', page.url()); console.error((await page.evaluate(() => document.body.innerText)).slice(0, 500)); } catch { /* ignore */ } }
  process.exitCode = 1;
} finally {
  await browser.close();
  await new Promise(resolve => server.httpServer.close(resolve));
  await emu.close();
  rmSync(work, { recursive: true, force: true });
}
