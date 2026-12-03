import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { cloudEnabled, supabase, setGuestMode, setCloudIdentity, clearCloudCache, refreshCloud, reportError, useStoreVersion, needsMigration, friendlyError } from './cloud';
import { getUser, purgeBrowserPreviewData, setAccountProfile, getAccountProfileFromCache, getCachedAccountProfile, forgetCachedAccountProfile, profileFromMetadata, saveProfile, decideBook, saveReadingEntry, getDecisions } from '../store';
import { getPersonal } from './personal';
import { adoptGuestDraft, draftKey } from './drafts';

const ViewerContext = createContext(null);
export const useViewer = () => useContext(ViewerContext);

// One-time move of favorites and reading entries kept by older app versions into the account.
async function importBrowserShelf(userId) {
  const flag = `ctrl-us-imported:${userId}`;
  if (localStorage.getItem(flag) || needsMigration()) return;
  const personal = getPersonal(userId);
  const decided = new Set(getDecisions().map(item => item.bookId));
  for (const bookId of personal.favorites || []) {
    if (!decided.has(bookId)) await decideBook(bookId, 'saved').catch(() => {});
  }
  for (const entry of personal.reading || []) {
    await saveReadingEntry({ ...entry, id: /^[0-9a-f-]{36}$/i.test(entry.id || '') ? entry.id : undefined }).catch(() => {});
  }
  localStorage.setItem(flag, String(Date.now()));
}

export function ViewerProvider({ children }) {
  useStoreVersion();
  const navigate = useNavigate();
  const [session, setSession] = useState(cloudEnabled ? undefined : null);
  // Which account the loaded data belongs to. Switching accounts shows the loading state
  // until the new account's data is in, so one person never sees another's profile.
  const [loadedFor, setLoadedFor] = useState(null);
  const [loadError, setLoadError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const navigateRef = useRef(navigate);
  const currentId = useRef(null);
  navigateRef.current = navigate;
  const userId = session?.user?.id || null;

  useEffect(() => {
    if (!cloudEnabled) return undefined;
    purgeBrowserPreviewData();
    const { data } = supabase.auth.onAuthStateChange((event, next) => {
      if (event === 'PASSWORD_RECOVERY') setTimeout(() => navigateRef.current('/auth/reset'), 0);
      const nextId = next?.user?.id || null;
      if (nextId !== currentId.current) { setAccountProfile(null); currentId.current = nextId; }
      setCloudIdentity(nextId);
      setGuestMode(!next);
      if (!next) { clearCloudCache(); setAccountProfile(null); setLoadError(''); }
      setSession(next || null);
    });
    return () => data.subscription.unsubscribe();
  }, []);

  useEffect(() => {
    if (!cloudEnabled || !userId) return undefined;
    let active = true;
    setLoadError('');
    (async () => {
      try {
        await refreshCloud();
        if (!active) return;
        let profile = needsMigration() ? null : getAccountProfileFromCache();
        if (!profile) {
          // Before 005 the profile lives in auth metadata; older app versions kept it only
          // in this browser. Either one is uploaded to the profiles table once 005 exists.
          const { data } = await supabase.auth.getUser();
          const legacy = profileFromMetadata(data?.user) || getCachedAccountProfile(userId);
          const usable = legacy?.name && Number.isFinite(legacy.lat) && Number.isFinite(legacy.lng);
          if (usable && !needsMigration()) {
            profile = await saveProfile({ name: legacy.name, lat: legacy.lat, lng: legacy.lng, neighborhood: legacy.neighborhood || '' }).catch(() => null);
            if (profile) forgetCachedAccountProfile(userId);
          } else if (usable) profile = { ...legacy, id: userId };
        }
        if (!active) return;
        setAccountProfile(profile);
        setLoadedFor(userId);
        await adoptGuestDraft(draftKey({ id: userId }));
        importBrowserShelf(userId).catch(() => {});
      } catch (error) { if (active) setLoadError(friendlyError(error)); }
    })();
    // Live updates plus a slow poll keep shared listings fresh across devices.
    const refresh = () => refreshCloud().catch(error => { if (active) reportError(error); });
    const channel = supabase.channel(`community-${userId}`);
    ['books', 'requests', 'messages', 'wishlist', 'groups', 'group_members', 'blocks', 'reports', 'profiles', 'book_decisions', 'reading_entries']
      .forEach(table => channel.on('postgres_changes', { event: '*', schema: 'public', table }, refresh));
    channel.subscribe();
    const interval = setInterval(refresh, 20000);
    const onFocus = () => { if (document.visibilityState === 'visible') refresh(); };
    document.addEventListener('visibilitychange', onFocus);
    return () => { active = false; clearInterval(interval); document.removeEventListener('visibilitychange', onFocus); supabase.removeChannel(channel); };
  }, [userId, attempt]);

  const retry = useCallback(() => setAttempt(value => value + 1), []);
  const signOut = useCallback(async () => {
    if (!cloudEnabled) return;
    const id = currentId.current;
    const { error } = await supabase.auth.signOut();
    if (error) throw error;
    if (id && !needsMigration()) forgetCachedAccountProfile(id);
    navigate('/welcome', { replace: true });
  }, [navigate]);

  const isAccount = Boolean(cloudEnabled && session);
  const value = {
    status: session === undefined || (isAccount && loadedFor !== userId) ? 'loading' : isAccount ? 'account' : 'signedOut',
    user: getUser(),
    session: session || null,
    email: session?.user?.email || '',
    metadataName: session?.user?.user_metadata?.name || '',
    cloud: cloudEnabled,
    loadError, retry, signOut,
    migrationNeeded: isAccount && needsMigration(),
  };
  return <ViewerContext.Provider value={value}>{children}</ViewerContext.Provider>;
}
