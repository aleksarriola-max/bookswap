import { cloudEnabled, isGuestMode, cloudCache, cloudAction, uploadCover, notifyStore, supabase, patchCloudCache, needsMigration } from './lib/cloud';

// store.js — shared data access. Signed-in accounts read the Supabase cache and write through
// the checked `bookswap_action` RPC. The app only runs against Supabase; the localStorage
// implementations below are an in-memory test backend used by the Node test suite.

const KEYS = {
  user: 'bookswap_user',
  books: 'bookswap_books',
  requests: 'bookswap_requests',
  messages: 'bookswap_messages',
  wishlist: 'bookswap_wishlist',
  groups: 'bookswap_groups', group_members: 'bookswap_members', blocks: 'bookswap_blocks', reports: 'bookswap_reports',
  book_decisions: 'bookswap_decisions', reading_entries: 'bookswap_reading',
};

const read = (key, fallback) => {
  if (isCloudBackend() && key !== KEYS.user) return cloudCache[Object.keys(KEYS).find(name => KEYS[name] === key)] || fallback;
  try { const r = localStorage.getItem(key); return r ? JSON.parse(r) : fallback; }
  catch { return fallback; }
};
const write = (key, val) => { localStorage.setItem(key, JSON.stringify(val)); notifyStore(); };
const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
const isCloudBackend = () => cloudEnabled && !isGuestMode();

// ── Genres ────────────────────────────────────────────────────────────────────
export const GENRES = [
  { id: 'fiction',    label: 'Fiction',      emoji: '🌙' },
  { id: 'scifi',      label: 'Sci-Fi',       emoji: '🚀' },
  { id: 'nonfiction', label: 'Non-Fiction',  emoji: '🧠' },
  { id: 'selfhelp',   label: 'Self-Help',    emoji: '💪' },
  { id: 'history',    label: 'History',      emoji: '📜' },
  { id: 'romance',    label: 'Romance',      emoji: '💕' },
  { id: 'mystery',    label: 'Mystery',      emoji: '🔍' },
  { id: 'kids',       label: 'Kids',         emoji: '🧸' },
  { id: 'classics',   label: 'Classics',     emoji: '🏛️' },
  { id: 'other',      label: 'Other',        emoji: '📚' },
];

// Condition values are stored as entered ('Like new', 'Good', 'Worn'); show them in title case.
export const conditionLabel = value => (value === 'Like new' ? 'Like New' : value || '');

// ── Haversine ─────────────────────────────────────────────────────────────────
export const distanceKm = (lat1, lon1, lat2, lon2) => {
  const R = 6371;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a = Math.sin(dLat / 2) ** 2 +
    Math.cos((lat1 * Math.PI) / 180) * Math.cos((lat2 * Math.PI) / 180) * Math.sin(dLon / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
};

// ── User ──────────────────────────────────────────────────────────────────────
// Two separate identities never share storage:
//  - a guest profile (this browser only), kept under KEYS.user;
//  - the signed-in account's profile, loaded from Supabase and cached per account id.
const isUuid = value => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(value || ''));
const profileKey = id => `ctrl-us-profile:${id}`;
let accountProfile = null;
export function getGuestProfile() {
  let stored = null;
  try { stored = JSON.parse(localStorage.getItem(KEYS.user) || 'null'); } catch { stored = null; }
  // Older versions cached the signed-in account here. Move it aside so a later guest
  // session in the same browser never inherits another person's identity.
  if (stored && cloudEnabled && isUuid(stored.id)) {
    try { localStorage.setItem(profileKey(stored.id), JSON.stringify(stored)); localStorage.removeItem(KEYS.user); } catch { /* ignore */ }
    return null;
  }
  return stored;
}
export const getCachedAccountProfile = id => { try { return JSON.parse(localStorage.getItem(profileKey(id)) || 'null'); } catch { return null; } };
// The signed-in profile lives in memory only. It is never written to shared browser
// storage, so the next person to use this browser can't read it after logout.
export function setAccountProfile(profile) {
  accountProfile = profile ? { ...profile, id: profile.id || profile.userId } : null;
  notifyStore();
}
export const forgetCachedAccountProfile = id => { try { localStorage.removeItem(profileKey(id)); } catch { /* ignore */ } };
// Before migration 005 there is no profiles table, so the profile is kept in the
// account's auth metadata (still per account and restored on every device).
export function profileFromMetadata(user) {
  const meta = user?.user_metadata || {};
  if (!meta.name || !Number.isFinite(meta.lat) || !Number.isFinite(meta.lng)) return null;
  return { id: user.id, userId: user.id, name: meta.name, lat: meta.lat, lng: meta.lng, neighborhood: meta.neighborhood || '' };
}
export const getAccountProfileFromCache = () => {
  const row = (cloudCache.profiles || [])[0];
  return row ? { ...row, id: row.userId } : null;
};
export const getUser = () => isCloudBackend() ? accountProfile : getGuestProfile();
export const saveUser = (u) => write(KEYS.user, u);
const roundCoord = value => Math.round(value * 100) / 100;
export const createUser = ({ name, lat, lng }) => {
  const user = { id: uid(), name, lat: roundCoord(lat), lng: roundCoord(lng), joinedAt: Date.now(), isGuest: true };
  saveUser(user);
  return user;
};
// Save the display name and approximate neighborhood. Accounts sync it to every device.
export async function saveProfile({ name, lat, lng, neighborhood = '' }) {
  if (!isCloudBackend()) {
    const current = getGuestProfile();
    const user = { ...(current || { id: uid(), joinedAt: Date.now(), isGuest: true }), name: name.trim(), lat: roundCoord(lat), lng: roundCoord(lng), neighborhood };
    saveUser(user);
    return user;
  }
  if (needsMigration()) {
    const { data, error } = await supabase.auth.updateUser({ data: { name: name.trim(), lat: roundCoord(lat), lng: roundCoord(lng), neighborhood } });
    if (error) throw error;
    setAccountProfile(profileFromMetadata(data.user));
    return getUser();
  }
  const saved = await cloudAction('saveProfile', { name: name.trim(), lat, lng, neighborhood }, { refresh: false });
  patchCloudCache('profiles', () => [saved]);
  // Listings and messages show the account's display name from its auth metadata.
  if (supabase && accountProfile?.name !== saved.name) await supabase.auth.updateUser({ data: { name: saved.name } }).catch(() => {});
  setAccountProfile({ ...saved, id: saved.userId });
  return getUser();
}
// ── Onboarding: reading interests and guided-tour progress ────────────────────
// Saved inside the account's profile (migration 007), so they follow the reader to every
// device. If the database doesn't have 007 yet, they are kept on this device instead and
// Settings says so; nothing blocks the reader.
const onboardingKey = id => `bookswap-onboarding:${id}`;
const readLocalOnboarding = id => { try { return JSON.parse(localStorage.getItem(onboardingKey(id)) || '{}'); } catch { return {}; } };
let onboardingDeviceOnly = false;
export const onboardingSyncUnavailable = () => onboardingDeviceOnly;
const GENRE_IDS = new Set(GENRES.map(genre => genre.id));
export function normalizePreferences(input = {}) {
  const genres = [...new Set((input.genres || []).filter(id => GENRE_IDS.has(id)))];
  const favorites = [...new Set((input.favorites || []).map(value => String(value).trim().slice(0, 100)).filter(Boolean))].slice(0, 10);
  const mode = ['buy', 'exchange', 'both'].includes(input.mode) ? input.mode : null;
  return { genres, openToAnything: Boolean(input.openToAnything) && !genres.length, favorites, mode };
}
export function getPreferences() {
  const user = getUser();
  if (!user) return null;
  return user.preferences || readLocalOnboarding(user.id).preferences || null;
}
export function getOnboarding() {
  const user = getUser();
  if (!user) return {};
  return { ...readLocalOnboarding(user.id).onboarding, ...(user.onboarding || {}) };
}
async function saveOnboardingData(action, args) {
  const user = getUser();
  if (!user) throw new Error('Set up your profile first.');
  if (isCloudBackend() && !needsMigration()) {
    try {
      const saved = await cloudAction(action, args, { refresh: false });
      patchCloudCache('profiles', () => [saved]);
      setAccountProfile({ ...saved, id: saved.userId });
      onboardingDeviceOnly = false;
      return;
    } catch (error) {
      if (!/unknown action|could not find the function/i.test(error?.message || '')) throw error;
    }
  }
  if (isCloudBackend()) onboardingDeviceOnly = true;
  const local = readLocalOnboarding(user.id);
  const now = Date.now();
  const progress = { ...(local.onboarding || {}) };
  if (action === 'savePreferences') {
    local.preferences = { ...args, updatedAt: now };
    progress.questionnaire = 'completed'; progress.questionnaireAt ||= now;
  } else {
    if (args.questionnaire) { progress.questionnaire = args.questionnaire; progress.questionnaireAt = now; }
    if (args.tour) { progress.tour = args.tour; progress.tourAt = now; }
    if (args.introOffered) progress.introOfferedAt ||= now;
  }
  try { localStorage.setItem(onboardingKey(user.id), JSON.stringify({ ...local, onboarding: progress })); } catch { /* storage unavailable */ }
  notifyStore();
}
export const savePreferences = preferences => saveOnboardingData('savePreferences', normalizePreferences(preferences));
// { questionnaire: 'completed' | 'skipped', tour: 'completed' | 'dismissed', introOffered: true }
export const saveOnboarding = progress => saveOnboardingData('saveOnboarding', progress);

export const clearUser = async () => {
  if (isCloudBackend()) { const { error } = await supabase.auth.signOut(); if (error) throw error; accountProfile = null; return; }
  // Ending a guest preview removes that guest's personal data from this browser.
  [KEYS.user, KEYS.wishlist, KEYS.book_decisions, KEYS.reading_entries].forEach(key => localStorage.removeItem(key));
  notifyStore();
};

// Older versions offered a browser-only guest preview with sample books. Its leftovers
// (sample listings, guest shelves) are not account data, so they are cleared on start.
// Per-account caches and listing drafts are kept.
export function purgeBrowserPreviewData() {
  try {
    getGuestProfile(); // moves an old signed-in profile cache aside first
    Object.values(KEYS).forEach(key => localStorage.removeItem(key));
  } catch { /* storage unavailable */ }
}

// ── Books ─────────────────────────────────────────────────────────────────────
// Sample listings from the retired preview (flagged `isDemo`) are never shown, even if a
// project still has them; migration 006 deletes them from the database.
export const getBooks = () => read(KEYS.books, []).filter(book => book && !book.isDemo).map(book => ({
  ...book,
  description: typeof book.description === 'string' ? book.description : '',
  exchangeMode: ['sale','exchange'].includes(book.exchangeMode) ? book.exchangeMode : 'exchange',
  exchangeWanted: book.exchangeWanted || '',
  status: book.status === 'lent' ? 'gone' : book.status,
}));

const localaddBook = ({ title, author, condition, genre, note, sellerPhotos = [], catalogCoverUrl = null, ownerId, ownerName, lat, lng, draftId, ...options }) => {
  const existing = draftId && getBooks().find(book => book.draftId === draftId && book.ownerId === ownerId);
  if (existing) return existing;
  const book = {
    id: uid(), title, author,
    condition,                     // 'Like new' | 'Good' | 'Worn'
    genre: genre || 'other',
    note: note || '',
    sellerPhotos, catalogCoverUrl,
    imageDataUrl: sellerPhotos[0] || catalogCoverUrl || null,
    photoUrls: sellerPhotos.slice(1, 4),
    ownerId, ownerName, lat, lng, draftId: draftId || null,
    ...options,
    status: 'available',           // 'available' | 'requested' | 'gone'
    createdAt: Date.now(),
  };
  try { write(KEYS.books, [book, ...getBooks()]); }
  catch { throw new Error('This browser is out of storage space for previews. Remove a photo or log in to publish to the community.'); }
  return book;
};

export const updateBookStatus = (bookId, status) =>
  write(KEYS.books, getBooks().map((b) => b.id === bookId ? { ...b, status } : b));

const localdeleteBook = (bookId) => {
  write(KEYS.books, getBooks().filter((b) => b.id !== bookId));
  write(KEYS.requests, getRequests().filter((r) => r.bookId !== bookId));
};

export const getNearbyBooks = (lat, lng, radiusKm = 5) =>
  getBooks()
    .filter((b) => ['available','requested'].includes(b.status) && canSeeBook(b) && distanceKm(lat, lng, b.lat, b.lng) <= radiusKm)
    .sort((a, b) => distanceKm(lat, lng, a.lat, a.lng) - distanceKm(lat, lng, b.lat, b.lng));

export const getSurpriseBook = (lat, lng, userId, radiusKm = 5) => {
  const pool = getNearbyBooks(lat, lng, radiusKm).filter((b) => b.ownerId !== userId);
  if (!pool.length) return null;
  return pool[Math.floor(Math.random() * pool.length)];
};

// ── Requests ──────────────────────────────────────────────────────────────────
export const getRequests = () => read(KEYS.requests, []).map(request => ({
  ...request,
  exchangeMode: ['sale','exchange'].includes(request.exchangeMode) ? request.exchangeMode : 'exchange',
  status: ['loaned','returned'].includes(request.status) ? 'done' : request.status,
}));

const localcreateRequest = ({ bookId, bookTitle, requesterId, requesterName, ownerId, requesterOffer = '' }) => {
  const existing = getRequests().find((r) => r.bookId === bookId && r.requesterId === requesterId);
  if (existing) return existing;
  const req = {
    id: uid(), bookId, bookTitle, requesterId, requesterName, ownerId,
    exchangeMode: getBooks().find(b => b.id === bookId)?.exchangeMode || 'exchange',
    askPrice: getBooks().find(b => b.id === bookId)?.askPrice ?? null,
    exchangeWanted: getBooks().find(b => b.id === bookId)?.exchangeWanted || '',
    requesterOffer,
    status: 'pending', createdAt: Date.now(),
  };
  write(KEYS.requests, [req, ...getRequests()]);
  updateBookStatus(bookId, 'requested');
  return req;
};

const localupdateRequestStatus = (requestId, status, journeyNote = '') => {
  const requests = getRequests().map((r) => r.id === requestId ? { ...r, status } : r);
  write(KEYS.requests, requests);
  const req = requests.find((r) => r.id === requestId);
  if (req) {
    if (status === 'done') {
      updateBookStatus(req.bookId, 'gone');
      // record journey for the receiver
      addJourneyEntry(req.bookId, { userId: req.requesterId, userName: req.requesterName, note: journeyNote });
    }
    if (status === 'declined') updateBookStatus(req.bookId, 'available');
  }
};

export const getRequestsForUser = (userId) =>
  getRequests().filter((r) => r.ownerId === userId || r.requesterId === userId);

// ── Messages ──────────────────────────────────────────────────────────────────
export const getMessages = () => read(KEYS.messages, []);

const localsendMessage = ({ requestId, senderId, senderName, text }) => {
  const msg = { id: uid(), requestId, senderId, senderName, text, sentAt: Date.now() };
  write(KEYS.messages, [...getMessages(), msg]);
  return msg;
};

export const getMessagesForRequest = (requestId) =>
  getMessages().filter((m) => m.requestId === requestId);

// ── Availability & meetup ─────────────────────────────────────────────────────
// Stored inside the request object itself once set.

export const SLOT_LABELS = [
  { id: 'mon_am',  label: 'Mon Morning' },
  { id: 'mon_pm',  label: 'Mon Evening' },
  { id: 'tue_am',  label: 'Tue Lunchtime' },
  { id: 'tue_pm',  label: 'Tue Evening' },
  { id: 'wed_am',  label: 'Wed Morning' },
  { id: 'wed_pm',  label: 'Wed Evening' },
  { id: 'thu_am',  label: 'Thu Lunchtime' },
  { id: 'thu_pm',  label: 'Thu Evening' },
  { id: 'fri_am',  label: 'Fri Morning' },
  { id: 'fri_pm',  label: 'Fri Afternoon' },
  { id: 'sat',     label: 'Sat Anytime' },
  { id: 'sun',     label: 'Sun Anytime' },
];

// Generic community meetup spots (real-feeling; in a real app these come from the map)
export const MEETUP_SPOTS = [
  'Building Lobby',
  'Campus Main Entrance',
  'Nearest Café',
  'Library Entrance',
  'Park Bench Nearby',
  'Co-Working Common Area',
];

const localsetRequestAvailability = (requestId, slots) => {
  const requests = getRequests().map((r) =>
    r.id === requestId ? { ...r, offeredSlots: slots } : r
  );
  write(KEYS.requests, requests);
};

const localconfirmSlot = (requestId, slot, spot) => {
  const requests = getRequests().map((r) =>
    r.id === requestId ? { ...r, confirmedSlot: slot, confirmedSpot: spot } : r
  );
  write(KEYS.requests, requests);
};

// ── Journey / sticky notes ────────────────────────────────────────────────────
// Each book carries a `journey` array: [{ userId, userName, note, ts }]
// added when a handoff is marked done.

export const addJourneyEntry = (bookId, { userId, userName, note }) => {
  const books = getBooks().map((b) => {
    if (b.id !== bookId) return b;
    const journey = b.journey || [];
    return { ...b, journey: [...journey, { userId, userName, note: note || '', ts: Date.now() }] };
  });
  write(KEYS.books, books);
};

const localaddStickyNote = (bookId, { userId, userName, text }) => {
  const books = getBooks().map((b) => {
    if (b.id !== bookId) return b;
    const notes = b.stickyNotes || [];
    return { ...b, stickyNotes: [...notes, { id: uid(), userId, userName, text, ts: Date.now() }] };
  });
  write(KEYS.books, books);
};

// ── Community stats ───────────────────────────────────────────────────────────
export const getCommunityStats = (lat, lng, radiusKm = 5) => {
  const nearby = getBooks().filter((b) => !b.isDemo && distanceKm(lat, lng, b.lat, b.lng) <= radiusKm);
  const shared = nearby.filter((b) => b.status === 'gone').length;
  const available = nearby.filter((b) => b.status === 'available').length;
  const people = new Set(nearby.map((b) => b.ownerId)).size;
  return { shared, available, people };
};

// ── Reputation ────────────────────────────────────────────────────────────────
export const getUserStats = (userId) => {
  const books = getBooks();
  const requests = getRequests();
  const shared   = books.filter((b) => b.ownerId === userId && b.status === 'gone').length;
  const received = requests.filter((r) => r.requesterId === userId && r.status === 'done').length;
  const active   = books.filter((b) => b.ownerId === userId && b.status === 'available').length;
  return { shared, received, active, total: shared + received };
};

export const getRepBadge = (total) => {
  if (total === 0) return null;
  if (total < 3)  return { label: 'New sharer',    emoji: '🌱', color: 'bg-green-100 text-green-700' };
  if (total < 7)  return { label: 'Book lover',    emoji: '📖', color: 'bg-blue-100 text-blue-700' };
  if (total < 15) return { label: 'Community star',emoji: '⭐', color: 'bg-yellow-100 text-yellow-700' };
  return            { label: 'Legend',             emoji: '🏆', color: 'bg-amber-100 text-amber-700' };
};

// ── Wishlist ──────────────────────────────────────────────────────────────────
export const getWishlist = () => read(KEYS.wishlist, []);

const localaddWish = ({ title, author, genre, userId, userName }) => {
  const wish = { id: uid(), title, author: author || '', genre: genre || 'other', userId, userName, createdAt: Date.now() };
  write(KEYS.wishlist, [wish, ...getWishlist()]);
  return wish;
};

const localremoveWish = (wishId) =>
  write(KEYS.wishlist, getWishlist().filter((w) => w.id !== wishId));

export const getMyWishes = (userId) => getWishlist().filter((w) => w.userId === userId);

// Check if a newly added book matches any wishlist items (returns matched wishes)
export const checkWishlistMatches = (book) =>
  getWishlist().filter((w) =>
    w.userId !== book.ownerId &&
    (w.title.toLowerCase().includes(book.title.toLowerCase()) ||
     book.title.toLowerCase().includes(w.title.toLowerCase()) ||
     w.genre === book.genre)
  );

// ── Cover palettes ────────────────────────────────────────────────────────────
export const COVER_PALETTES = [
  { bg: '#c8553d', text: '#fdf6ec', accent: '#f4a261' },
  { bg: '#2d6a4f', text: '#fdf6ec', accent: '#95d5b2' },
  { bg: '#3a405a', text: '#fdf6ec', accent: '#9ab0c8' },
  { bg: '#8b5cf6', text: '#fdf6ec', accent: '#ddd6fe' },
  { bg: '#b5451b', text: '#fdf6ec', accent: '#fbbf24' },
  { bg: '#1e6091', text: '#fdf6ec', accent: '#90e0ef' },
  { bg: '#6b4226', text: '#fdf6ec', accent: '#e9c46a' },
  { bg: '#4a4e69', text: '#fdf6ec', accent: '#c9ada7' },
  { bg: '#606c38', text: '#fdf6ec', accent: '#dda15e' },
  { bg: '#780000', text: '#fdf6ec', accent: '#e9c46a' },
];

export const getPalette = (title) => {
  let h = 0;
  for (let i = 0; i < title.length; i++) h = title.charCodeAt(i) + ((h << 5) - h);
  return COVER_PALETTES[Math.abs(h) % COVER_PALETTES.length];
};

// Shared mode uses atomic server actions; the test backend keeps the local store.
export const addBook = async args => {
  if (!isCloudBackend()) {
    if (!['sale','exchange'].includes(args.exchangeMode)) throw new Error('Choose sale or exchange.');
    if (args.exchangeMode === 'sale' && (!Number.isFinite(args.askPrice) || args.askPrice <= 0)) throw new Error('Enter a price greater than $0.');
    if (args.exchangeMode === 'exchange' && !args.exchangeWanted?.trim()) throw new Error('Say what you would like in exchange.');
    if ((args.sellerPhotos || []).length > 6) throw new Error('Add up to six photos.');
    return localaddBook(args);
  }
  const legacyServer = needsMigration();
  const sellerPhotos = [];
  // Before migration 005 the server keeps at most four images (lead + three extras).
  for (const photo of (args.sellerPhotos || []).slice(0, legacyServer ? 4 : 6)) sellerPhotos.push(await uploadCover(photo));
  if (legacyServer) {
    const { sellerPhotos: _photos, catalogCoverUrl, description: _d, descriptionSource: _ds, catalogSource: _cs, catalogId: _ci, edition: _e, draftId: _id, ...legacy } = args;
    return cloudAction('addBook', { ...legacy, imageDataUrl: sellerPhotos[0] || catalogCoverUrl || null, photoUrls: sellerPhotos.slice(1, 4) });
  }
  return cloudAction('addBook', { ...args, sellerPhotos });
};
export const uploadListingPhoto = dataUrl => uploadCover(dataUrl);

// ── Swipe decisions (saved interests and passes) ─────────────────────────────
export const getDecisions = () => {
  const me = getUser()?.id;
  return read(KEYS.book_decisions, []).filter(item => (isCloudBackend() || item.userId === me) && !item.snapshot?.isDemo);
};
export const getDecision = bookId => getDecisions().find(item => item.bookId === bookId)?.decision || null;
const decisionSnapshot = book => ({ title: book.title, author: book.author, genre: book.genre, ownerName: book.ownerName, exchangeMode: book.exchangeMode, askPrice: book.askPrice ?? null, cover: (book.sellerPhotos || [])[0] || (/^https:\/\/(covers\.openlibrary\.org|books\.google)/.test(book.imageDataUrl || '') && (book.photoUrls || [])[0]) || book.imageDataUrl || book.catalogCoverUrl || null });
export async function decideBook(bookId, decision) {
  if (!['saved', 'passed'].includes(decision)) throw new Error('Choose save or pass.');
  if (isCloudBackend()) {
    const saved = await cloudAction('decideBook', { bookId, decision }, { refresh: false });
    patchCloudCache('book_decisions', rows => [saved, ...rows.filter(row => row.bookId !== bookId)]);
    return saved;
  }
  const user = getUser();
  const book = getBooks().find(item => item.id === bookId);
  if (!book || !canSeeBook(book) || !['available', 'requested'].includes(book.status)) throw new Error('This listing is no longer available.');
  if (book.ownerId === user?.id) throw new Error('This is your own listing.');
  const entry = { bookId, decision, decidedAt: Date.now(), userId: user?.id, snapshot: decisionSnapshot(book) };
  write(KEYS.book_decisions, [entry, ...read(KEYS.book_decisions, []).filter(item => !(item.bookId === bookId && item.userId === user?.id))]);
  return entry;
}
export async function clearDecision(bookId) {
  if (isCloudBackend()) {
    await cloudAction('clearDecision', { bookId }, { refresh: false });
    patchCloudCache('book_decisions', rows => rows.filter(row => row.bookId !== bookId));
    return true;
  }
  const me = getUser()?.id;
  write(KEYS.book_decisions, read(KEYS.book_decisions, []).filter(item => !(item.bookId === bookId && item.userId === me)));
  return true;
}
export async function clearPassed() {
  if (isCloudBackend()) {
    await cloudAction('clearPassed', {}, { refresh: false });
    patchCloudCache('book_decisions', rows => rows.filter(row => row.decision !== 'passed'));
    return true;
  }
  const me = getUser()?.id;
  write(KEYS.book_decisions, read(KEYS.book_decisions, []).filter(item => !(item.userId === me && item.decision === 'passed')));
  return true;
}

// ── Reading shelf (synced for accounts) ──────────────────────────────────────
export const getReadingEntries = () => {
  const me = getUser()?.id;
  return read(KEYS.reading_entries, []).filter(item => isCloudBackend() || item.userId === me);
};
export async function saveReadingEntry(entry) {
  const title = (entry.title || '').trim();
  if (!title) throw new Error('Enter a book title.');
  if (!['want', 'reading', 'finished'].includes(entry.status)) throw new Error('Choose a reading status.');
  const pages = Math.max(0, Math.floor(Number(entry.pages) || 0));
  const total = Math.max(0, Math.floor(Number(entry.total) || 0));
  if (total && pages > total) throw new Error('Pages read cannot exceed the total pages.');
  const clean = { id: entry.id || undefined, title, author: (entry.author || '').trim(), genre: entry.genre || 'other', status: entry.status, pages, total, note: entry.note || '', cover: entry.cover || '' };
  if (isCloudBackend()) {
    const saved = await cloudAction('saveReading', clean, { refresh: false });
    patchCloudCache('reading_entries', rows => [saved, ...rows.filter(row => row.id !== saved.id)]);
    return saved;
  }
  const me = getUser()?.id;
  const saved = { ...clean, id: clean.id || uid(), userId: me, updatedAt: Date.now() };
  write(KEYS.reading_entries, [saved, ...read(KEYS.reading_entries, []).filter(item => item.id !== saved.id)]);
  return saved;
}
export async function removeReadingEntry(id) {
  if (isCloudBackend()) {
    await cloudAction('removeReading', { id }, { refresh: false });
    patchCloudCache('reading_entries', rows => rows.filter(row => row.id !== id));
    return true;
  }
  const me = getUser()?.id;
  write(KEYS.reading_entries, read(KEYS.reading_entries, []).filter(item => !(item.id === id && item.userId === me)));
  return true;
}
export const deleteBook = async bookId => isCloudBackend() ? cloudAction('deleteBook', { bookId }) : localdeleteBook(bookId);
export const createRequest = async args => { if (isCloudBackend()) return cloudAction('createRequest', args); const book=getBooks().find(b=>b.id===args.bookId); if (!book || !canSeeBook(book) || !['available','requested'].includes(book.status)) throw new Error('This listing is unavailable.'); if ((book.exchangeMode || 'exchange') === 'exchange' && !args.requesterOffer?.trim()) throw new Error('Describe the book you can offer.'); return localcreateRequest(args); };
export const updateRequestStatus = async (requestId, status, journeyNote = '') => isCloudBackend() ? cloudAction('updateRequestStatus', { requestId, status, journeyNote }) : localupdateRequestStatus(requestId, status, journeyNote);
export const sendMessage = async args => { if (isCloudBackend()) return cloudAction('sendMessage', args); const req=getRequests().find(r=>r.id===args.requestId); if (!req || [req.ownerId,req.requesterId].some(id=>isBlocked(id))) throw new Error('Contact is blocked.'); return localsendMessage(args); };
export const setRequestAvailability = async (requestId, slots) => isCloudBackend() ? cloudAction('setRequestAvailability', { requestId, slots }) : localsetRequestAvailability(requestId, slots);
export const confirmSlot = async (requestId, slot, spot) => isCloudBackend() ? cloudAction('confirmSlot', { requestId, slot, spot }) : localconfirmSlot(requestId, slot, spot);
export const addStickyNote = async (bookId, args) => isCloudBackend() ? cloudAction('addStickyNote', { bookId, ...args }) : localaddStickyNote(bookId, args);
export const addWish = async args => isCloudBackend() ? cloudAction('addWish', args) : localaddWish(args);
export const removeWish = async wishId => isCloudBackend() ? cloudAction('removeWish', { wishId }) : localremoveWish(wishId);

export const getGroups = () => read(KEYS.groups, []);
export const getMemberships = () => read(KEYS.group_members, []);
export const getBlocks = () => read(KEYS.blocks, []).filter(block => block.userId === getUser()?.id);
export const getReports = () => read(KEYS.reports, []).filter(report => report.reporterId === getUser()?.id);
export const getJoinedGroups = () => getGroups().filter(group => getMemberships().some(member => member.groupId === group.id && member.userId === getUser()?.id));
export const isBlocked = targetId => getBlocks().some(block => block.userId === getUser()?.id && block.targetId === targetId);
export const canSeeBook = book => !isBlocked(book.ownerId) && (book.ownerId === getUser()?.id || !book.groupId || getJoinedGroups().some(group => group.id === book.groupId));
export async function communityAction(action, args = {}) {
  if (isCloudBackend()) return cloudAction(action, args);
  const user = getUser();
  if (!user) throw new Error('Create a local profile first.');
  const now = Date.now();
  const request = getRequests().find(item => item.id === args.requestId);
  const book = getBooks().find(item => item.id === (args.bookId || request?.bookId));
  const saveRequest = changes => write(KEYS.requests, getRequests().map(item => item.id === request.id ? {...item,...changes} : item));
  const saveBook = changes => write(KEYS.books, getBooks().map(item => item.id === book.id ? {...item,...changes} : item));
  if (action === 'createGroup') {
    const group = {id:uid(),name:args.name.trim(),creatorId:user.id,createdAt:now};
    write(KEYS.groups,[...getGroups(),group]);
    write(KEYS.group_members,[...getMemberships(),{groupId:group.id,userId:user.id}]); return group;
  }
  if (action === 'joinGroup' || action === 'leaveGroup') {
    const rest=getMemberships().filter(item => !(item.groupId===args.groupId && item.userId===user.id));
    write(KEYS.group_members,action==='joinGroup' ? [...rest,{groupId:args.groupId,userId:user.id}] : rest); return true;
  }
  if (action === 'blockUser' || action === 'unblockUser') {
    const rest=getBlocks().filter(item => !(item.targetId===args.targetId && item.userId===user.id));
    write(KEYS.blocks,action==='blockUser' ? [...rest,{...args,userId:user.id,createdAt:now}] : rest); return true;
  }
  if (action === 'reportBook') {
    const report={...args,id:uid(),bookTitle:book.title,reporterId:user.id,status:'submitted',createdAt:now};
    write(KEYS.reports,[report,...getReports()]); return report;
  }
  if (action === 'relistBook') {
    if (!book || book.status!=='gone' || !getRequests().some(r=>r.bookId===book.id && r.requesterId===user.id && r.completedAt===book.lastHandoffAt)) throw new Error('Only the latest recipient can relist this book.');
    saveBook({status:'available',ownerId:user.id,ownerName:user.name,lat:user.lat,lng:user.lng,groupId:null,createdAt:now}); return true;
  }
  if (!request || ![request.ownerId,request.requesterId].includes(user.id)) throw new Error('Conversation not found.');
  if (action === 'mintHandoff') {
    if (user.id!==request.ownerId || request.status!=='accepted' || !request.confirmedSlot) throw new Error('Confirm the meetup first.');
    if (request.handoffExpiresAt > now && request.handoffCode) return request;
    const updated={...request,handoffCode:crypto.randomUUID(),handoffExpiresAt:now+86400000}; saveRequest(updated); return updated;
  }
  if (action === 'completeHandoff') {
    if (user.id!==request.requesterId || request.status!=='accepted' || args.code!==request.handoffCode || request.handoffExpiresAt<now) throw new Error('Invalid or expired handoff code.');
    saveRequest({status:'done',completedAt:now,handoffCode:null,handoffExpiresAt:null,agreedPrice:args.agreedPrice ?? request.agreedPrice ?? null});
    saveBook({status:'gone',originLat:book.originLat??book.lat,originLng:book.originLng??book.lng,lastHandoffAt:now,handoffCount:(book.handoffCount||0)+1,journey:[...(book.journey||[]),{userId:user.id,userName:user.name,note:args.note||'',lat:user.lat,lng:user.lng,ts:now,transactionType:book.exchangeMode || 'exchange',agreedPrice:args.agreedPrice ?? request.agreedPrice ?? null}]});
    write(KEYS.requests,getRequests().map(r=>r.bookId===book.id && r.id!==request.id && r.status==='pending'?{...r,status:'declined'}:r)); return true;
  }
  if (action === 'returnLoan') throw new Error('Borrowing is not supported. BookSwap listings are for sale or exchange.');
  throw new Error('Unknown community action.');
}
