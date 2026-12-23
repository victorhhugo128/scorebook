import { readStored, writeStored } from './storage';

const PUSH_DELAY_MS = 1000;

/** The file behind a store; both reject when it cannot be reached. */
export interface Remote<T> {
  pull: () => Promise<T>;
  push: (news: T) => Promise<void>;
}

export interface SyncedStore<T> {
  get: () => T;
  change: (update: (data: T) => T) => void;
  subscribe: (listener: () => void) => () => void;
  /** Brings what other browsers saved and sends what the file still lacks. Never rejects. */
  sync: () => Promise<void>;
  /** Rereads the browser's copy, after another tab changed it. */
  reload: () => void;
}

/** Data of the player that can be joined with another copy of itself. */
export interface SyncedData<T> {
  /** Where it is kept in the browser. */
  storageKey: string;
  /** Name of the file, for messages. */
  file: string;
  empty: T;
  /** Reads data from outside, skipping broken entries; null when it is something else. */
  parse: (value: unknown) => T | null;
  /** Joins two copies, returning the first one when the second has no news. */
  merge: (a: T, b: T) => T;
  /** What has to be sent to someone who has `known` for them to catch up. */
  news: (known: T, data: T) => T | null;
}

/**
 * Keeps data in the browser and, when there is a local server, in a file too. The browser is
 * written first, so nothing is lost while the server is off: it goes in the next sync.
 */
export function createSyncedStore<T>(
  { storageKey, file, empty, parse, merge, news }: SyncedData<T>,
  remote: Remote<T> | null,
  readBrowserCopy: () => T = () => parse(readStored<unknown>(storageKey, null)) ?? empty,
): SyncedStore<T> {
  let data = readBrowserCopy();
  /** What the file is known to have; null until it is read. */
  let known: T | null = null;
  let running: Promise<void> | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const listeners = new Set<() => void>();

  const set = (next: T) => {
    if (next === data) return;
    data = next;
    listeners.forEach((listener) => listener());
  };

  const push = async () => {
    if (!remote || !known) return;
    const missing = news(known, data);
    if (!missing) return;
    await remote.push(missing);
    known = merge(known, missing);
  };

  /** One request at a time; a failed one is tried again with the next change or sync. */
  const run = (task: () => Promise<void>): Promise<void> => {
    const next = (running ?? Promise.resolve()).then(task).catch((error: unknown) => {
      console.warn(`O progresso ficou só no navegador; ${file} não respondeu.`, error);
    });
    running = next;
    return next;
  };

  const sync = () =>
    run(async () => {
      if (!remote) return;
      known = await remote.pull();
      const merged = merge(data, known);
      if (merged !== data) {
        writeStored(storageKey, merged);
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
      const stored = parse(readStored<unknown>(storageKey, null)) ?? empty;
      const merged = merge(next, stored);
      writeStored(storageKey, merged);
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
    reload: () => set(merge(data, readBrowserCopy())),
  };
}

/** The local server, which keeps the data in a file. */
export function localServer<T>(api: string, parse: SyncedData<T>['parse']): Remote<T> {
  return {
    pull: async () => {
      const res = await fetch(api, { cache: 'no-store' });
      const data = res.ok ? parse(await res.json()) : null;
      if (!data) throw new Error(`GET ${api}: ${res.status}`);
      return data;
    },
    push: async (news) => {
      const res = await fetch(api, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(news),
      });
      if (!res.ok) throw new Error(`POST ${api}: ${res.status}`);
    },
  };
}

/** Keeps a store in step with the other tabs and browsers for as long as the app is open. */
export function watchStore<T>(store: SyncedStore<T>, storageKey: string): SyncedStore<T> {
  window.addEventListener('storage', (e) => {
    if (e.key === storageKey) store.reload();
  });
  // Another browser may have been used meanwhile
  window.addEventListener('focus', () => void store.sync());
  return store;
}
