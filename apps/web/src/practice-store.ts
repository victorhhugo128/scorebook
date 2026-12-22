import {
  EMPTY_PRACTICE,
  importLegacy,
  mergePractice,
  parsePractice,
  practiceNews,
  type PracticeData,
} from './practice-data';
import { readStored, writeStored } from './storage';

const STORAGE_KEY = 'epart-practice-v1';
const PUSH_DELAY_MS = 1000;

/** The file behind the store; both reject when it cannot be reached. */
export interface PracticeRemote {
  pull: () => Promise<PracticeData>;
  push: (news: PracticeData) => Promise<void>;
}

export interface PracticeStore {
  get: () => PracticeData;
  change: (update: (data: PracticeData) => PracticeData) => void;
  subscribe: (listener: () => void) => () => void;
  /** Brings what other browsers saved and sends what the file still lacks. Never rejects. */
  sync: () => Promise<void>;
  /** Rereads the browser's copy, after another tab changed it. */
  reload: () => void;
}

function readBrowserCopy(): PracticeData {
  const stored = parsePractice(readStored<unknown>(STORAGE_KEY, null));
  // The old keys stay where they are, as a copy from before the change
  return (
    stored ??
    importLegacy({
      progress: readStored<unknown>('epart-progress-v1', null),
      favorites: readStored<unknown>('epart-favorites-v1', null),
      settings: readStored<unknown>('epart-study-settings-v1', null),
    })
  );
}

/**
 * Keeps the practice data in the browser and, when there is a local server, in a file too. The
 * browser is written first, so nothing is lost while the server is off: it goes in the next sync.
 */
export function createPracticeStore(remote: PracticeRemote | null): PracticeStore {
  let data = readBrowserCopy();
  /** What the file is known to have; null until it is read. */
  let known: PracticeData | null = null;
  let running: Promise<void> | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const listeners = new Set<() => void>();

  const set = (next: PracticeData) => {
    if (next === data) return;
    data = next;
    listeners.forEach((listener) => listener());
  };

  const push = async () => {
    if (!remote || !known) return;
    const news = practiceNews(known, data);
    if (!news) return;
    await remote.push(news);
    known = mergePractice(known, news);
  };

  /** One request at a time; a failed one is tried again with the next change or sync. */
  const run = (task: () => Promise<void>): Promise<void> => {
    const next = (running ?? Promise.resolve()).then(task).catch((error: unknown) => {
      console.warn('O progresso ficou só no navegador; data/progress.json não respondeu.', error);
    });
    running = next;
    return next;
  };

  const sync = () =>
    run(async () => {
      if (!remote) return;
      known = await remote.pull();
      const merged = mergePractice(data, known);
      if (merged !== data) {
        writeStored(STORAGE_KEY, merged);
        set(merged);
      }
      await push();
    });

  return {
    get: () => data,
    change: (update) => {
      const next = update(data);
      if (next === data) return;
      // Another tab may have written since its last notice
      const stored = parsePractice(readStored<unknown>(STORAGE_KEY, null)) ?? EMPTY_PRACTICE;
      const merged = mergePractice(next, stored);
      writeStored(STORAGE_KEY, merged);
      set(merged);
      if (!remote) return;
      clearTimeout(timer);
      timer = setTimeout(() => void (known ? run(push) : sync()), PUSH_DELAY_MS);
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    sync,
    reload: () => set(mergePractice(data, readBrowserCopy())),
  };
}

const API = '/api/progress';

const localServer: PracticeRemote = {
  pull: async () => {
    const res = await fetch(API, { cache: 'no-store' });
    const data = res.ok ? parsePractice(await res.json()) : null;
    if (!data) throw new Error(`GET ${API}: ${res.status}`);
    return data;
  },
  push: async (news) => {
    const res = await fetch(API, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(news),
    });
    if (!res.ok) throw new Error(`POST ${API}: ${res.status}`);
  },
};

let shared: PracticeStore | undefined;

/** The store of the app, created on first use. */
export function practiceStore(): PracticeStore {
  if (!shared) {
    const store = createPracticeStore(import.meta.env.DEV ? localServer : null);
    shared = store;
    window.addEventListener('storage', (e) => {
      if (e.key === STORAGE_KEY) store.reload();
    });
    // Another browser may have been used meanwhile
    window.addEventListener('focus', () => void store.sync());
  }
  return shared;
}
