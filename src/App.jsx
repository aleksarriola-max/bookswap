import { useEffect, useRef } from 'react';
import { BrowserRouter, Routes, Route, Navigate, useLocation } from 'react-router-dom';
import { trackPageview } from './lib/analytics';
import { ViewerProvider, useViewer } from './lib/viewer';
import AppShell from './components/AppShell';
import Splash, { SetupRequired } from './components/Splash';
import { cloudEnabled, authLinkError } from './lib/cloud';
import Welcome from './pages/Welcome';
import AuthPage from './pages/Auth';
import NewPassword from './pages/NewPassword';
import ProfileSetup from './pages/ProfileSetup';
import Onboarding from './pages/Onboarding';
import { TourProvider } from './lib/tour';
import Discover from './pages/Discover';
import BookDetail from './pages/BookDetail';
import PostBook from './pages/PostBook';
import Shelves from './pages/Shelves';
import Account from './pages/Account';
import Inbox from './pages/Inbox';
import ChatThread from './pages/ChatThread';
import Community from './pages/Community';
import Handoff from './pages/Handoff';
import StudyFeedback from './pages/StudyFeedback';

// One $pageview per navigation, sent as a route template (e.g. /handoff/:id), never the raw URL.
function RouteAnalytics() {
  const location = useLocation();
  const lastKey = useRef(null);
  useEffect(() => {
    if (lastKey.current === location.key) return;
    lastKey.current = location.key;
    trackPageview(location.pathname);
  }, [location.key, location.pathname]);
  return null;
}

// Signed-out visitors can only reach the opening screen and the account pages.
const OPEN_ROUTES = ['/welcome', '/auth', '/auth/reset'];

function Gate({ children }) {
  const viewer = useViewer();
  const location = useLocation();
  const here = `${location.pathname}${location.search}`;
  if (viewer.status === 'loading') return <Splash error={viewer.loadError} onRetry={viewer.retry} onSignOut={viewer.signOut} />;
  // An email link that failed (for example, expired) is explained on the sign-in page,
  // or on the password page for reset links.
  if (authLinkError() && viewer.status !== 'account' && !location.pathname.startsWith('/auth')) return <Navigate to="/auth?mode=login" replace />;
  if (OPEN_ROUTES.includes(location.pathname)) return children;
  // Everything else needs an account. The requested page is kept for after sign-in.
  if (viewer.status !== 'account') return <Navigate to={`/welcome${here === '/' ? '' : `?next=${encodeURIComponent(here)}`}`} replace />;
  if (location.pathname === '/setup') return children;
  // Accounts without a saved profile finish setup first (name + neighborhood).
  if (!viewer.user) return <Navigate to={`/setup?next=${encodeURIComponent(here)}`} replace />;
  return children;
}

function AppRoutes() {
  const viewer = useViewer();
  const user = viewer.user;
  return <Gate>
    <Routes>
      <Route path="/welcome" element={viewer.status === 'account' ? <Navigate to="/" replace /> : <Welcome />} />
      <Route path="/auth" element={<AuthPage />} />
      <Route path="/auth/reset" element={<NewPassword />} />
      <Route path="/setup" element={<ProfileSetup />} />
      <Route path="/onboarding" element={<Onboarding />} />
      <Route element={<AppShell />}>
        <Route path="/" element={<Discover user={user} />} />
        <Route path="/book/:id" element={<BookDetail user={user} />} />
        <Route path="/post" element={<PostBook user={user} />} />
        <Route path="/shelves" element={<Shelves user={user} />} />
        <Route path="/account" element={<Account user={user} />} />
        <Route path="/messages" element={<Inbox user={user} />} />
        <Route path="/messages/:id" element={<ChatThread user={user} />} />
        <Route path="/community" element={<Community />} />
        <Route path="/handoff/:id" element={<Handoff user={user} />} />
        <Route path="/study-feedback" element={<StudyFeedback />} />
        <Route path="/my-books" element={<Navigate to="/shelves?tab=listings" replace />} />
        <Route path="/wishlist" element={<Navigate to="/shelves?tab=wishlist" replace />} />
        <Route path="/reading" element={<Navigate to="/shelves?tab=reading" replace />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  </Gate>;
}

export default function App() {
  // Without the Supabase settings there is no shared backend: explain how to fix it
  // instead of running a disconnected copy of the site.
  if (!cloudEnabled) return <SetupRequired />;
  return <BrowserRouter>
    <ViewerProvider>
      <TourProvider>
        <RouteAnalytics />
        <AppRoutes />
      </TourProvider>
    </ViewerProvider>
  </BrowserRouter>;
}
