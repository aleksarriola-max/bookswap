import { useEffect, useRef } from 'react';
import { BrowserRouter, Routes, Route, Navigate, useLocation } from 'react-router-dom';
import { getBooks } from './store';
import { trackPageview } from './lib/analytics';
import { routeTemplate } from './lib/analyticsPolicy';
import { ViewerProvider, useViewer } from './lib/viewer';
import AppShell from './components/AppShell';
import Splash from './components/Splash';
import Welcome from './pages/Welcome';
import AuthPage from './pages/Auth';
import NewPassword from './pages/NewPassword';
import ProfileSetup from './pages/ProfileSetup';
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
    if (routeTemplate(location.pathname) === '/book/:id' && getBooks().find(book => book.id === location.pathname.split('/')[2])?.isDemo) return;
    trackPageview(location.pathname);
  }, [location.key, location.pathname]);
  return null;
}

const OPEN_ROUTES = ['/welcome', '/auth', '/auth/reset', '/setup'];

function Gate({ children }) {
  const viewer = useViewer();
  const location = useLocation();
  const here = `${location.pathname}${location.search}`;
  if (viewer.status === 'loading') return <Splash error={viewer.loadError} onRetry={viewer.retry} onSignOut={viewer.signOut} />;
  if (OPEN_ROUTES.includes(location.pathname)) return children;
  // Accounts without a saved profile finish setup first (name + neighborhood).
  if (viewer.status === 'account' && !viewer.user) return <Navigate to={`/setup?next=${encodeURIComponent(here)}`} replace />;
  if (viewer.status === 'guest' && !viewer.user) return <Navigate to={`/welcome?next=${encodeURIComponent(here)}`} replace />;
  return children;
}

function AppRoutes() {
  const viewer = useViewer();
  const user = viewer.user;
  return <Gate>
    <Routes>
      <Route path="/welcome" element={viewer.status === 'account' && user ? <Navigate to="/" replace /> : <Welcome />} />
      <Route path="/auth" element={<AuthPage />} />
      <Route path="/auth/reset" element={<NewPassword />} />
      <Route path="/setup" element={<ProfileSetup />} />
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
  return <BrowserRouter>
    <ViewerProvider>
      <RouteAnalytics />
      <AppRoutes />
    </ViewerProvider>
  </BrowserRouter>;
}
