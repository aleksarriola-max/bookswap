import { createContext, useCallback, useContext, useMemo, useState } from 'react';
import GuidedTour from '../components/GuidedTour';

// The guided tour runs over the real pages, so it lives above the routes. Pages read
// `stepId` when they need to show a particular state (Discover switches to the deck).
const TourContext = createContext(null);
export const useTour = () => useContext(TourContext);

export function TourProvider({ children }) {
  const [run, setRun] = useState(null);
  const [stepId, setStepId] = useState(null);
  const start = useCallback(({ returnTo = '/' } = {}) => setRun({ id: Date.now(), returnTo }), []);
  const end = useCallback(() => { setRun(null); setStepId(null); }, []);
  const value = useMemo(() => ({ active: Boolean(run), stepId, start }), [run, stepId, start]);
  return <TourContext.Provider value={value}>
    {children}
    {run && <GuidedTour key={run.id} returnTo={run.returnTo} onStep={setStepId} onEnd={end} />}
  </TourContext.Provider>;
}
