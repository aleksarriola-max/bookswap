import { createClient } from '@supabase/supabase-js';
import { useSyncExternalStore } from 'react';

const url = import.meta.env.VITE_SUPABASE_URL;
const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY;
export const cloudEnabled = Boolean(url && key);

// Auth email links come back with their result in the URL: a session (confirmed sign-up or
// password recovery) or an error such as an expired link. Read it once, before the router
// redirects anywhere, so the sign-in page can explain what happened.
function readAuthLink() {
  if (typeof window === 'undefined') return { error: null, type: null };
  const hash = new URLSearchParams(window.location.hash.replace(/^#/, ''));
  const query = new URLSearchParams(window.location.search);
  const code = hash.get('error_code') || query.get('error_code');
  const description = hash.get('error_description') || query.get('error_description');
  if (code || description || hash.get('error')) {
    ['error', 'error_code', 'error_description'].forEach(name => query.delete(name));
    const rest = query.toString();
    window.history.replaceState(window.history.state, '', `${window.location.pathname}${rest ? `?${rest}` : ''}`);
    return { error: { code: code || hash.get('error'), description: description || '' }, type: null };
  }
  return { error: null, type: hash.get('access_token') ? hash.get('type') : null };
}
const authLink = readAuthLink();
export const authLinkError = () => authLink.error;
export const clearAuthLinkError = () => { authLink.error = null; };
// True once, right after someone opens a valid sign-up confirmation link.
export function takeConfirmedSignup() {
  const confirmed = authLink.type === 'signup';
  authLink.type = null;
  return confirmed;
}

// The project's public auth settings. `confirmEmail` is false when "Confirm email" is
// switched off in Supabase (sign-up then returns a session right away).
let authSettings = null;
export function getAuthSettings() {
  if (!cloudEnabled) return Promise.resolve(null);
  authSettings ||= fetch(`${url}/auth/v1/settings`, { headers: { apikey: key } })
    .then(response => (response.ok ? response.json() : null))
    .then(settings => (settings ? { confirmEmail: !settings.mailer_autoconfirm, signupsOpen: !settings.disable_signup } : null))
    .catch(() => null);
  return authSettings;
}
export const supabase = cloudEnabled ? createClient(url, key) : null;
export const cloudCache = { books: [], requests: [], messages: [], wishlist: [], groups: [], group_members: [], blocks: [], reports: [], profiles: [], book_decisions: [], reading_entries: [] };
// Tables added by migration 005. If the hosted project has not run it yet, the app keeps
// working and reports the missing migration instead of failing every refresh.
const OPTIONAL_TABLES = new Set(['profiles', 'book_decisions', 'reading_entries']);
let missingMigration = false;
export const needsMigration = () => missingMigration;
let lastRefreshAt = 0;
export const lastRefreshed = () => lastRefreshAt;
let identity = null;
let guestMode = false; // true while nobody is signed in
let version = 0;
let refreshQueue = Promise.resolve();
const listeners = new Set();
const notify = () => { version++; listeners.forEach(listener => listener()); };
export const useStoreVersion = () => useSyncExternalStore(listener => {
  listeners.add(listener); return () => listeners.delete(listener);
}, () => version);
export const notifyStore = notify;
export const cloudUserId = () => identity;
export const isGuestMode = () => guestMode;
export const setGuestMode = enabled => {
  if (guestMode !== enabled) {
    guestMode = enabled;
    notify();
  }
};
export function clearCloudCache() {
  identity = null;
  Object.keys(cloudCache).forEach(key => { cloudCache[key] = []; });
  notify();
}
export function setCloudIdentity(id) {
  if (identity !== id) {
    Object.keys(cloudCache).forEach(key => { cloudCache[key] = []; });
    identity = id;
    notify();
  }
}

export async function refreshCloud() {
  const current = identity;
  if (!current) return;
  const run = async () => {
    if (identity !== current) return;
    const names = Object.keys(cloudCache);
    const results = await Promise.all(names.map(name => supabase.from(name).select('data')));
    const missingTable = result => result.error && (result.error.code === '42P01' || result.error.code === 'PGRST205' || /does not exist|schema cache/i.test(result.error.message || ''));
    missingMigration = names.some((name, i) => OPTIONAL_TABLES.has(name) && missingTable(results[i]));
    const failure = results.find((result, i) => result.error && !(OPTIONAL_TABLES.has(names[i]) && missingTable(result)));
    if (failure) throw failure.error;
    if (identity !== current) return;
    names.forEach((name, i) => {
      cloudCache[name] = (results[i].data || []).map(row => row.data).sort((a, b) =>
        name === 'messages' ? a.sentAt - b.sentAt : (b.createdAt || b.decidedAt || b.updatedAt || 0) - (a.createdAt || a.decidedAt || a.updatedAt || 0));
    });
    lastRefreshAt = Date.now();
    notify();
  };
  refreshQueue = refreshQueue.catch(() => {}).then(run);
  return refreshQueue;
}

// Turn backend/network errors into something a reader can act on.
export function friendlyError(error) {
  // Older server functions still name the app's previous brand in a few messages.
  const message = (error?.message || '').replace(/Ctrl\+Us/g, 'BookSwap');
  if (error?.name === 'TypeError' && /fetch|network|load failed/i.test(message)) return 'You appear to be offline. Check your connection and try again.';
  if (/Failed to fetch|NetworkError|Load failed/i.test(message)) return 'You appear to be offline. Check your connection and try again.';
  if (/JWT|session|sign in first/i.test(message)) return 'Your session ended. Sign in again to continue.';
  if (/Could not find the function|unknown action|schema cache/i.test(message)) return 'The server needs the latest database update before this works. Ask the project admin to run the pending migration.';
  return message || 'Couldn’t save. Please try again.';
}
export function reportError(error) {
  window.dispatchEvent(new CustomEvent('bookswap-error', { detail: friendlyError(error) }));
}
// Lightweight confirmations (saved, passed, published) shown by the app shell.
export function notifyToast(detail) {
  window.dispatchEvent(new CustomEvent('bookswap-toast', { detail }));
}

// UI actions await writes; failed writes leave the form and cached data intact.
export async function runAction(action) {
  try { return await action(); }
  catch (error) { reportError(error); return null; }
}

export async function cloudAction(action, args, { refresh = true } = {}) {
  const { data, error } = await supabase.rpc('bookswap_action', { action, args });
  if (error) throw error;
  if (refresh) {
    try { await refreshCloud(); }
    catch { reportError(new Error('Saved, but the latest data couldn’t load. Refresh to see it.')); }
  }
  return data;
}
// Apply a confirmed write to the local cache without reloading every table.
export function patchCloudCache(table, update) {
  cloudCache[table] = update(cloudCache[table] || []);
  notify();
}

export async function uploadCover(dataUrl) {
  if (!dataUrl?.startsWith('data:')) return dataUrl;
  if (!identity) throw new Error('Sign in to upload photos.');
  const blob = await (await fetch(dataUrl)).blob();
  if (blob.size > 5 * 1024 * 1024) throw new Error('Choose a cover image smaller than 5 MB.');
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(blob.type)) throw new Error('Use a JPG, PNG, or WebP cover.');
  const extension = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' }[blob.type];
  const path = `${identity}/${crypto.randomUUID()}.${extension}`;
  const { error } = await supabase.storage.from('book-covers').upload(path, blob);
  if (error) throw error;
  return supabase.storage.from('book-covers').getPublicUrl(path).data.publicUrl;
}
