/** The pages of the studio. They live in the URL hash, so the static build needs no server rules. */
export type Route =
  | { page: 'today' }
  | { page: 'library' }
  /** `studyId` is null when the address does not name a study. */
  | { page: 'practice'; studyId: string | null }
  | { page: 'live-lab' }
  | { page: 'repertoire' }
  | { page: 'ear' }
  | { page: 'progress' };

/** What each page is called, in the menu and in the tab of the browser. */
export const PAGE_NAMES: Record<Route['page'], string> = {
  today: 'Hoje',
  library: 'Biblioteca',
  repertoire: 'Repertório',
  practice: 'Praticar',
  'live-lab': 'Toque Livre',
  ear: 'Ouvido',
  progress: 'Progresso',
};

export function parseRoute(hash: string): Route {
  const [page, ...rest] = hash.replace(/^#?\/?/, '').split('/');
  if (page === 'biblioteca') return { page: 'library' };
  if (page === 'repertorio') return { page: 'repertoire' };
  if (page === 'toque-livre') return { page: 'live-lab' };
  if (page === 'ouvido') return { page: 'ear' };
  if (page === 'progresso') return { page: 'progress' };
  // Where the day starts, and where an address that leads nowhere goes
  if (page !== 'praticar') return { page: 'today' };
  try {
    return { page: 'practice', studyId: decodeURIComponent(rest.join('/')) || null };
  } catch {
    // Malformed escape sequence in a hand-typed address
    return { page: 'practice', studyId: null };
  }
}

export function routeHref(route: Route): string {
  switch (route.page) {
    case 'today':
      return '#/hoje';
    case 'library':
      return '#/biblioteca';
    case 'repertoire':
      return '#/repertorio';
    case 'live-lab':
      return '#/toque-livre';
    case 'ear':
      return '#/ouvido';
    case 'progress':
      return '#/progresso';
    case 'practice':
      return route.studyId ? `#/praticar/${encodeURIComponent(route.studyId)}` : '#/praticar';
  }
}
