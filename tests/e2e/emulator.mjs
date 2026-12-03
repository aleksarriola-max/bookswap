// A small local stand-in for a Supabase project, used by the browser end-to-end test.
// It runs the real schema and migrations (supabase/*.sql) in embedded Postgres (PGlite) and
// answers the HTTP endpoints supabase-js calls: GoTrue auth (sign-up with email
// confirmation, password login, refresh, user update, logout, recovery), PostgREST table
// reads and the bookswap_action RPC under the caller's role and RLS, and Storage uploads
// (checked against the real storage.objects insert policy) plus public downloads.
// Realtime is not emulated; the app falls back to polling and refresh-on-focus.
import { PGlite } from '@electric-sql/pglite';
import { readFile } from 'node:fs/promises';
import https from 'node:https';
import { randomUUID, randomBytes } from 'node:crypto';

const TABLES = ['books', 'requests', 'messages', 'wishlist', 'groups', 'group_members', 'blocks', 'reports', 'profiles', 'book_decisions', 'reading_entries'];
const b64url = value => Buffer.from(typeof value === 'string' ? value : JSON.stringify(value)).toString('base64url');

export async function startEmulator({ port, key, cert, publicUrl, root = new URL('../../supabase/', import.meta.url), migrations = ['002_community_features', '003_demo_preview', '004_marketplace', '005_revamp', '006_remove_demo_data', '007_onboarding'] }) {
  const db = new PGlite();
  await db.exec(`
    create role anon; create role authenticated;
    create schema auth; create schema storage;
    create table auth.users(id uuid primary key);
    create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('test.actor', true), '')::uuid $$;
    create function auth.jwt() returns jsonb language sql stable as $$ select coalesce(nullif(current_setting('test.jwt', true), ''), '{}')::jsonb $$;
    grant usage on schema auth, public, storage to authenticated, anon;
    create table storage.buckets(id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
    create table storage.objects(id uuid default gen_random_uuid(), bucket_id text, name text);
    alter table storage.objects enable row level security;
    grant insert, delete, select on storage.objects to authenticated;
    create function storage.foldername(name text) returns text[] language sql as $$ select string_to_array(name, '/') $$;
  `);
  const strip = sql => sql.replace(/^alter publication supabase_realtime[^;]+;/gm, '');
  for (const file of ['schema.sql', ...migrations.map(name => `migrations/${name}.sql`)]) {
    await db.exec(strip(await readFile(new URL(file, root), 'utf8')));
  }

  const users = new Map(); // id -> { id, email, password, confirmed, user_metadata, created_at }
  const tokens = new Map(); // access token -> user id
  const refreshTokens = new Map(); // refresh token -> user id
  const objects = new Map(); // storage path -> { type, body }
  const stats = { uploads: 0, rpc: {} };
  const failures = []; // { action, status, message, remaining }
  // Auth email, modeled on GoTrue: confirmation and recovery links go to a local mailbox.
  // autoconfirm mirrors "Confirm email" switched off in the Supabase dashboard.
  const authConfig = { autoconfirm: false, failMail: 0 };
  const mailbox = []; // { to, type, link, sentAt }
  const otps = new Map(); // token -> { userId, type, expiresAt, used }
  const linkBase = () => publicUrl || `https://localhost:${port}`;
  function sendMail(user, type, redirectTo) {
    if (authConfig.failMail > 0) {
      authConfig.failMail--;
      const error = new Error(type === 'recovery' ? 'Error sending recovery email' : 'Error sending confirmation email');
      error.status = 500; error.code = 'unexpected_failure';
      throw error;
    }
    const token = randomBytes(16).toString('hex');
    otps.set(token, { userId: user.id, type, expiresAt: Date.now() + 3600_000, used: false });
    const link = `${linkBase()}/auth/v1/verify?token=${token}&type=${type}&redirect_to=${encodeURIComponent(redirectTo || 'http://localhost/')}`;
    mailbox.push({ to: user.email, type, link, sentAt: new Date().toISOString() });
  }
  let queue = Promise.resolve();

  // Every database call runs alone, as the caller's role, with auth.uid()/auth.jwt() set.
  const runAs = (user, work) => {
    const job = queue.then(async () => {
      await db.exec('reset role');
      await db.query("select set_config('test.actor', $1, false), set_config('test.jwt', $2, false)", [user?.id || '', user ? JSON.stringify({ sub: user.id, email: user.email, user_metadata: user.user_metadata }) : '']);
      await db.exec(user ? 'set role authenticated' : 'set role anon');
      try { return await work(); } finally { await db.exec('reset role'); }
    });
    queue = job.catch(() => {});
    return job;
  };

  const publicUser = user => ({ id: user.id, aud: 'authenticated', role: 'authenticated', email: user.email, email_confirmed_at: user.confirmed ? user.confirmedAt : null, confirmed_at: user.confirmed ? user.confirmedAt : null,
    user_metadata: user.user_metadata, app_metadata: { provider: 'email', providers: ['email'] }, identities: [{ id: user.id, user_id: user.id, provider: 'email', identity_data: { sub: user.id, email: user.email } }], created_at: user.created_at, updated_at: new Date().toISOString() });
  const session = user => {
    const now = Math.floor(Date.now() / 1000);
    const access = `${b64url({ alg: 'HS256', typ: 'JWT' })}.${b64url({ sub: user.id, email: user.email, role: 'authenticated', aud: 'authenticated', iat: now, exp: now + 3600, session_id: randomUUID(), user_metadata: user.user_metadata })}.${randomBytes(16).toString('base64url')}`;
    const refresh = randomBytes(24).toString('hex');
    tokens.set(access, user.id); refreshTokens.set(refresh, user.id);
    return { access_token: access, token_type: 'bearer', expires_in: 3600, expires_at: now + 3600, refresh_token: refresh, user: publicUser(user) };
  };
  const caller = req => {
    const token = (req.headers.authorization || '').replace(/^Bearer /i, '');
    const id = tokens.get(token);
    return id ? users.get(id) : null;
  };
  const authError = (res, status, code, msg) => send(res, status, { code: status, error_code: code, msg });

  async function handle(req, res, raw) {
    const body = raw.toString('utf8');
    const url = new URL(req.url, `https://localhost:${port}`);
    const path = url.pathname;
    // ── Test hooks ───────────────────────────────────────────────────────
    if (path === '/__test/confirm') { const user = [...users.values()].find(u => u.email === JSON.parse(body).email); if (!user) return send(res, 404, {}); user.confirmed = true; user.confirmedAt = new Date().toISOString(); return send(res, 200, { ok: true }); }
    if (path === '/__test/fail') { failures.push({ remaining: 1, status: 503, message: 'Service temporarily unavailable', ...JSON.parse(body) }); return send(res, 200, { ok: true }); }
    if (path === '/__test/auth') { Object.assign(authConfig, JSON.parse(body || '{}')); return send(res, 200, authConfig); }
    if (path === '/__test/expire') { const { email } = JSON.parse(body); for (const otp of otps.values()) if (users.get(otp.userId)?.email === email) otp.expiresAt = 0; return send(res, 200, { ok: true }); }
    if (path === '/__test/mailbox') {
      if (url.searchParams.get('html')) {
        const esc = value => String(value).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        return res.end(`<!doctype html><meta charset="utf-8"><title>Local mailbox</title><body style="font-family:system-ui;max-width:720px;margin:2rem auto"><h1>Local BookSwap mailbox</h1><p>Emails the local backend would have sent. Refresh to see new ones.</p>${[...mailbox].reverse().map(mail => `<div style="border:1px solid #ddd;border-radius:8px;padding:12px;margin:12px 0"><b>${esc(mail.type === 'recovery' ? 'Reset Your BookSwap Password' : 'Confirm Your BookSwap Account')}</b><br>To: ${esc(mail.to)} · ${esc(mail.sentAt)}<br><a href="${esc(mail.link)}">${mail.type === 'recovery' ? 'Choose a New Password' : 'Confirm My Email'}</a></div>`).join('') || '<p>No emails yet.</p>'}</body>`);
      }
      return send(res, 200, mailbox);
    }
    if (path === '/__test/stats') return send(res, 200, { ...stats, users: users.size });
    if (path === '/__test/sql') { const { sql, params } = JSON.parse(body); await queue; return send(res, 200, (await db.query(sql, params || [])).rows); }
    // ── Auth (GoTrue) ────────────────────────────────────────────────────
    if (path === '/auth/v1/signup' && req.method === 'POST') {
      const { email, password, data } = JSON.parse(body);
      const redirectTo = url.searchParams.get('redirect_to');
      if (!email || !password || password.length < 8) return authError(res, 422, 'weak_password', 'Password should be at least 8 characters.');
      const existing = [...users.values()].find(u => u.email === email.toLowerCase());
      if (existing && authConfig.autoconfirm) return authError(res, 422, 'user_already_exists', 'User already registered');
      if (existing?.confirmed) return send(res, 200, { ...publicUser(existing), identities: [] }); // GoTrue's obfuscated duplicate response
      if (existing) { // unconfirmed: GoTrue sends the confirmation again
        try { sendMail(existing, 'signup', redirectTo); } catch (error) { return authError(res, error.status, error.code, error.message); }
        return send(res, 200, publicUser(existing));
      }
      const user = { id: randomUUID(), email: email.toLowerCase(), password, confirmed: authConfig.autoconfirm, confirmedAt: authConfig.autoconfirm ? new Date().toISOString() : null, user_metadata: data || {}, created_at: new Date().toISOString() };
      if (!authConfig.autoconfirm) {
        try { sendMail(user, 'signup', redirectTo); } catch (error) { return authError(res, error.status, error.code, error.message); } // nothing is created
      }
      users.set(user.id, user);
      await queue; await db.query('insert into auth.users values ($1)', [user.id]);
      return send(res, 200, authConfig.autoconfirm ? session(user) : publicUser(user));
    }
    if (path === '/auth/v1/verify' && req.method === 'GET') {
      const otp = otps.get(url.searchParams.get('token') || '');
      const target = url.searchParams.get('redirect_to') || 'http://localhost/';
      if (!otp || otp.used || otp.expiresAt < Date.now()) {
        res.writeHead(303, { Location: `${target}#error=access_denied&error_code=otp_expired&error_description=${encodeURIComponent('Email link is invalid or has expired').replace(/%20/g, '+')}` });
        return res.end();
      }
      otp.used = true;
      const user = users.get(otp.userId);
      if (otp.type === 'signup' && !user.confirmed) { user.confirmed = true; user.confirmedAt = new Date().toISOString(); }
      const s = session(user);
      const hash = new URLSearchParams({ access_token: s.access_token, expires_at: String(s.expires_at), expires_in: String(s.expires_in), refresh_token: s.refresh_token, token_type: 'bearer', type: otp.type });
      res.writeHead(303, { Location: `${target}#${hash}` });
      return res.end();
    }
    if (path === '/auth/v1/resend' && req.method === 'POST') {
      const input = JSON.parse(body || '{}');
      const user = [...users.values()].find(u => u.email === String(input.email || '').toLowerCase());
      if (user && !user.confirmed) { try { sendMail(user, 'signup', url.searchParams.get('redirect_to')); } catch (error) { return authError(res, error.status, error.code, error.message); } }
      return send(res, 200, {}); // unknown or already-confirmed addresses get the same answer
    }
    if (path === '/auth/v1/recover' && req.method === 'POST') {
      const input = JSON.parse(body || '{}');
      const user = [...users.values()].find(u => u.email === String(input.email || '').toLowerCase());
      if (user) { try { sendMail(user, 'recovery', url.searchParams.get('redirect_to')); } catch (error) { return authError(res, error.status, error.code, error.message); } }
      return send(res, 200, {});
    }
    if (path === '/auth/v1/token' && req.method === 'POST') {
      const grant = url.searchParams.get('grant_type');
      const input = JSON.parse(body || '{}');
      if (grant === 'password') {
        const user = [...users.values()].find(u => u.email === String(input.email || '').toLowerCase());
        if (!user || user.password !== input.password) return authError(res, 400, 'invalid_credentials', 'Invalid login credentials');
        if (!user.confirmed) return authError(res, 400, 'email_not_confirmed', 'Email not confirmed');
        return send(res, 200, session(user));
      }
      if (grant === 'refresh_token') {
        const id = refreshTokens.get(input.refresh_token);
        if (!id) return authError(res, 400, 'refresh_token_not_found', 'Invalid Refresh Token: Refresh Token Not Found');
        refreshTokens.delete(input.refresh_token);
        return send(res, 200, session(users.get(id)));
      }
      return authError(res, 400, 'unsupported_grant_type', 'Unsupported grant type');
    }
    if (path === '/auth/v1/user') {
      const user = caller(req);
      if (!user) return authError(res, 401, 'bad_jwt', 'invalid JWT');
      if (req.method === 'PUT') { const input = JSON.parse(body || '{}'); if (input.data) user.user_metadata = { ...user.user_metadata, ...input.data }; if (input.password) user.password = input.password; }
      return send(res, 200, publicUser(user));
    }
    if (path === '/auth/v1/logout') { const token = (req.headers.authorization || '').replace(/^Bearer /i, ''); tokens.delete(token); res.writeHead(204, cors(req)); return res.end(); }
    if (path === '/auth/v1/otp') return send(res, 200, {});
    if (path === '/auth/v1/settings') return send(res, 200, { external: { email: true }, mailer_autoconfirm: authConfig.autoconfirm, disable_signup: false });
    // ── PostgREST ────────────────────────────────────────────────────────
    const table = path.match(/^\/rest\/v1\/([a-z_]+)$/)?.[1];
    if (table && req.method === 'GET') {
      if (!TABLES.includes(table)) return send(res, 404, { code: 'PGRST205', message: `Could not find the table 'public.${table}' in the schema cache` });
      try { const rows = await runAs(caller(req), () => db.query(`select data from public.${table}`)); return send(res, 200, rows.rows); }
      catch (error) { return send(res, 401, { code: '42501', message: error.message }); }
    }
    if (path === '/rest/v1/rpc/bookswap_action' && req.method === 'POST') {
      const { action, args } = JSON.parse(body);
      stats.rpc[action] = (stats.rpc[action] || 0) + 1;
      const failure = failures.find(item => item.action === action && item.remaining > 0);
      if (failure && !failure.after) { failure.remaining -= 1; return send(res, failure.status, { code: 'PGRST000', message: failure.message }); }
      try {
        const result = await runAs(caller(req), () => db.query('select public.bookswap_action($1, $2::jsonb) as result', [action, JSON.stringify(args || {})]));
        // "after": the write commits but the response is lost on the way back.
        if (failure) { failure.remaining -= 1; return send(res, 504, { message: 'Gateway timeout' }); }
        return send(res, 200, result.rows[0].result);
      }
      catch (error) { return send(res, 400, { code: error.code || 'P0001', message: error.message, details: null, hint: null }); }
      try { const result = await runAs(caller(req), () => db.query('select public.bookswap_action($1, $2::jsonb) as result', [action, JSON.stringify(args || {})])); return send(res, 200, result.rows[0].result); }
      catch (error) { return send(res, 400, { code: error.code || 'P0001', message: error.message, details: null, hint: null }); }
    }
    // ── Storage ──────────────────────────────────────────────────────────
    const upload = path.match(/^\/storage\/v1\/object\/book-covers\/(.+)$/);
    if (upload && req.method === 'POST') {
      const user = caller(req);
      if (!user) return send(res, 400, { statusCode: '403', error: 'Unauthorized', message: 'new row violates row-level security policy' });
      const name = decodeURIComponent(upload[1]);
      try { await runAs(user, () => db.query("insert into storage.objects(bucket_id, name) values ('book-covers', $1)", [name])); }
      catch { return send(res, 400, { statusCode: '403', error: 'Unauthorized', message: 'new row violates row-level security policy' }); }
            // storage-js sends Blobs as multipart/form-data (a cacheControl field plus the file).
      let file = { type: req.headers['content-type'] || 'application/octet-stream', body: raw };
      const boundary = file.type.match(/boundary=(?:"([^"]+)"|([^;]+))/);
      if (/^multipart\/form-data/.test(file.type) && boundary) {
        const marker = Buffer.from(`--${boundary[1] || boundary[2]}`);
        let start = raw.indexOf(marker);
        while (start !== -1) {
          const next = raw.indexOf(marker, start + marker.length);
          if (next === -1) break;
          const part = raw.subarray(start + marker.length + 2, next - 2);
          const split = part.indexOf('\r\n\r\n');
          const headers = part.subarray(0, split).toString('utf8');
          if (/filename=/i.test(headers) || /content-type:\s*image\//i.test(headers)) {
            file = { type: headers.match(/content-type:\s*([^\r\n]+)/i)?.[1] || 'application/octet-stream', body: part.subarray(split + 4) };
          }
          start = next;
        }
      }
      objects.set(name, file);
      stats.uploads += 1;
      return send(res, 200, { Key: `book-covers/${name}`, Id: randomUUID() });
    }
    const download = path.match(/^\/storage\/v1\/object\/public\/book-covers\/(.+)$/);
    if (download && req.method === 'GET') {
      const item = objects.get(decodeURIComponent(download[1]));
      if (!item) return send(res, 404, { error: 'not_found' });
      res.writeHead(200, { ...cors(req), 'Content-Type': item.type, 'Cache-Control': 'public, max-age=3600' });
      return res.end(item.body);
    }
    return send(res, 404, { message: `No emulator route for ${req.method} ${path}` });
  }

  function cors(req) {
    return { 'Access-Control-Allow-Origin': req.headers.origin || '*', 'Access-Control-Allow-Methods': 'GET,POST,PUT,PATCH,DELETE,OPTIONS', 'Access-Control-Allow-Headers': req.headers['access-control-request-headers'] || '*', 'Access-Control-Expose-Headers': '*', Vary: 'Origin' };
  }
  function send(res, status, payload) {
    res.writeHead(status, { ...cors(res.req), 'Content-Type': 'application/json' });
    res.end(JSON.stringify(payload));
  }

  const server = https.createServer({ key, cert }, (req, res) => {
    const chunks = [];
    req.on('data', chunk => chunks.push(chunk));
    req.on('end', async () => {
      if (req.method === 'OPTIONS') { res.writeHead(204, cors(req)); return res.end(); }
      try { await handle(req, res, Buffer.concat(chunks)); }
      catch (error) { send(res, 500, { message: error.message }); }
    });
  });
  // Refuse realtime websocket upgrades cleanly.
  server.on('upgrade', (_req, socket) => socket.destroy());
  await new Promise(resolve => server.listen(port, '127.0.0.1', resolve));
  return {
    url: `https://localhost:${port}`, db, stats, users,
    sql: async (sql, params) => { await queue; return (await db.query(sql, params || [])).rows; },
    close: () => new Promise(resolve => server.close(resolve)),
  };
}
