import { useSyncExternalStore } from 'react';
import type { PlaybackSelector, PlaybackStore } from '../playback-store';

/** A part of where the music is. Draws the component again only when that part changes. */
export function usePlaybackValue<T>(store: PlaybackStore, select: PlaybackSelector<T>): T {
  return useSyncExternalStore(store.subscribe, () => select(store.get()));
}
