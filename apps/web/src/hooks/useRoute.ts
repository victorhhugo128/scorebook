import { useCallback, useEffect, useState } from 'react';
import { parseRoute, routeHref, type Route } from '../routes';

export type Navigate = (route: Route, options?: { replace?: boolean }) => void;

/** Current page, kept in step with the address bar and the browser's back button. */
export function useRoute(): [Route, Navigate] {
  const [route, setRoute] = useState<Route>(() => parseRoute(window.location.hash));

  useEffect(() => {
    // Covers links, hand-typed addresses and back/forward
    const sync = () => setRoute(parseRoute(window.location.hash));
    window.addEventListener('hashchange', sync);
    window.addEventListener('popstate', sync);
    return () => {
      window.removeEventListener('hashchange', sync);
      window.removeEventListener('popstate', sync);
    };
  }, []);

  const navigate = useCallback<Navigate>((next, options) => {
    const href = routeHref(next);
    if (options?.replace) window.history.replaceState(null, '', href);
    else if (href !== window.location.hash) window.history.pushState(null, '', href);
    setRoute(next);
  }, []);

  return [route, navigate];
}
