import type { ChordSegment, EpartDocument } from '@epart/core';
import type { PlaybackSnapshot } from './audio/playback-snapshot';

/**
 * Where the music is, kept outside React: it changes on every frame, and only the components that
 * show a part of it, through `usePlaybackValue`, should be drawn again when that part changes.
 */
export interface PlaybackStore {
  /** As of the last frame or command, for event handlers to read when they run. */
  get: () => PlaybackSnapshot;
  subscribe: (listener: () => void) => () => void;
  /** Reads where the music is now and, while it plays, does it again on every frame. */
  refresh: () => void;
}

export function createPlaybackStore(
  read: () => PlaybackSnapshot,
  onNextFrame: (callback: () => void) => void = (callback) =>
    window.requestAnimationFrame(callback),
): PlaybackStore {
  let snapshot = read();
  let isFrameAsked = false;
  const listeners = new Set<() => void>();

  const refresh = () => {
    snapshot = read();
    listeners.forEach((listener) => listener());
    // Commands refresh too, and must not start a second loop
    if (snapshot.status !== 'playing' || isFrameAsked) return;
    isFrameAsked = true;
    onNextFrame(() => {
      isFrameAsked = false;
      refresh();
    });
  };

  return {
    get: () => snapshot,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    refresh,
  };
}

/**
 * Picks what a component shows. It has to give the same value while nothing changes: a primitive,
 * or an object that already exists in the snapshot or in the document, never a new one.
 */
export type PlaybackSelector<T> = (snapshot: PlaybackSnapshot) => T;

/** For what a single measure shows: `otherwise` while the music is in another one. */
export const inMeasure =
  <T>(index: number, select: PlaybackSelector<T>, otherwise: T): PlaybackSelector<T> =>
  (snapshot) =>
    snapshot.currentMeasureIndex === index ? select(snapshot) : otherwise;

/** The chord being played or, where the music has none, the first one of the measure. */
export const activeChordIn =
  ({ measures }: EpartDocument): PlaybackSelector<ChordSegment | undefined> =>
  ({ activeChord, currentMeasureIndex }) =>
    activeChord ?? measures[currentMeasureIndex]?.chords[0];
