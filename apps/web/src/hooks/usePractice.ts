import { useSyncExternalStore } from 'react';
import type { PracticeData } from '../practice-data';
import { practiceStore } from '../practice-store';

/** Sessions, favorites and settings of the player, always up to date. */
export function usePractice(): PracticeData {
  const store = practiceStore();
  return useSyncExternalStore(store.subscribe, store.get);
}
