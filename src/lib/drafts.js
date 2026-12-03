// Listing drafts, one per account (or "guest"), kept in IndexedDB so photos fit.
// Falls back to memory if IndexedDB is unavailable (private mode, blocked storage).

const DB = 'ctrl-us';
const STORE = 'drafts';
const memory = new Map();
let opening = null;

function open() {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  opening ??= new Promise(resolve => {
    try {
      const request = indexedDB.open(DB, 1);
      request.onupgradeneeded = () => request.result.createObjectStore(STORE);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => resolve(null);
      request.onblocked = () => resolve(null);
    } catch { resolve(null); }
  });
  return opening;
}
async function run(mode, action) {
  const db = await open();
  if (!db) return undefined;
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(STORE, mode);
    const request = action(transaction.objectStore(STORE));
    transaction.oncomplete = () => resolve(request?.result);
    transaction.onerror = () => reject(transaction.error);
    transaction.onabort = () => reject(transaction.error);
  });
}
export const draftKey = viewer => (viewer && !viewer.isGuest ? `account:${viewer.id}` : 'guest');

export async function loadDraft(key) {
  try { return (await run('readonly', store => store.get(key))) ?? memory.get(key) ?? null; }
  catch { return memory.get(key) ?? null; }
}
export async function saveDraft(key, draft) {
  const value = { ...draft, savedAt: Date.now() };
  memory.set(key, value);
  try { await run('readwrite', store => store.put(value, key)); } catch { /* memory copy kept */ }
}
export async function deleteDraft(key) {
  memory.delete(key);
  try { await run('readwrite', store => store.delete(key)); } catch { /* ignore */ }
}
// After a guest signs in, their unfinished draft follows them into the account,
// unless the account already has a newer draft of its own.
export async function adoptGuestDraft(accountKey) {
  const guest = await loadDraft('guest');
  if (!guest || !hasContent(guest)) return false;
  const existing = await loadDraft(accountKey);
  if (existing && hasContent(existing) && existing.savedAt > guest.savedAt) return false;
  await saveDraft(accountKey, { ...guest, draftId: guest.draftId });
  await deleteDraft('guest');
  return true;
}
export const hasContent = draft => Boolean(draft && (draft.title?.trim() || draft.author?.trim() || draft.photos?.length || draft.isbn?.trim()));
