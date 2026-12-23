import {
  EMPTY_PRACTICE,
  importLegacy,
  mergePractice,
  parsePractice,
  practiceNews,
  type PracticeData,
} from './practice-data';
import { readStored } from './storage';
import {
  createSyncedStore,
  localServer,
  watchStore,
  type Remote,
  type SyncedData,
  type SyncedStore,
} from './synced-store';

const STORAGE_KEY = 'epart-practice-v1';

const PRACTICE: SyncedData<PracticeData> = {
  storageKey: STORAGE_KEY,
  file: 'data/progress.json',
  empty: EMPTY_PRACTICE,
  parse: parsePractice,
  merge: mergePractice,
  news: practiceNews,
};

export type PracticeRemote = Remote<PracticeData>;
export type PracticeStore = SyncedStore<PracticeData>;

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

export function createPracticeStore(remote: PracticeRemote | null): PracticeStore {
  return createSyncedStore(PRACTICE, remote, readBrowserCopy);
}

let shared: PracticeStore | undefined;

/** The store of the app, created on first use. */
export function practiceStore(): PracticeStore {
  shared ??= watchStore(
    createPracticeStore(import.meta.env.DEV ? localServer('/api/progress', parsePractice) : null),
    STORAGE_KEY,
  );
  return shared;
}
