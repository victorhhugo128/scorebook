import {
  createSyncedStore,
  localServer,
  watchStore,
  type Remote,
  type SyncedData,
  type SyncedStore,
} from '../synced-store';
import { earNews, EMPTY_EAR, mergeEar, parseEar, type EarData } from './ear-data';

const STORAGE_KEY = 'epart-ear-v1';

/**
 * Apart from `data/progress.json`: versions of the app without the ear training would drop it
 * from there when saving.
 */
const EAR: SyncedData<EarData> = {
  storageKey: STORAGE_KEY,
  file: 'data/ear.json',
  empty: EMPTY_EAR,
  parse: parseEar,
  merge: mergeEar,
  news: earNews,
};

export function createEarStore(remote: Remote<EarData> | null): SyncedStore<EarData> {
  return createSyncedStore(EAR, remote);
}

let shared: SyncedStore<EarData> | undefined;

/** The store of the app, created on first use. */
export function earStore(): SyncedStore<EarData> {
  shared ??= watchStore(
    createEarStore(import.meta.env.DEV ? localServer('/api/ear', parseEar) : null),
    STORAGE_KEY,
  );
  return shared;
}
