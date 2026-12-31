import { useEffect, useMemo, useRef, useState, type MutableRefObject } from 'react';
import type { EpartDocument } from '@epart/core';
import {
  advanceOnLoop,
  buildLabDocument,
  createInitialLiveLabState,
  enterProgression,
  rollProgression,
  submitProgression,
  type LiveLabState,
} from '../live-lab';
import type { UsePlaybackReturn } from './usePlayback';

export interface UseLiveLabReturn {
  state: LiveLabState;
  change: (next: LiveLabState) => void;
  /** What is played: it only exists in memory. */
  document: EpartDocument | null;
  /** Draws another progression, which waits for the end of the loop while the music plays. */
  generate: (isPlaying: boolean) => void;
  /** Swaps to the queued progression now, going on from its first measure if the music plays. */
  enterQueued: (isPlaying: boolean) => void;
  /** To be called each time the loop closes. */
  advance: () => void;
  /**
   * Whether the document that comes next begins from its first measure, instead of going on. A ref,
   * and not a state, because it is read in the render that brings that document.
   */
  restartsRef: MutableRefObject<boolean>;
}

/**
 * The progressions of the Toque Livre. It is called by the app, and not by the page, because they
 * wait for the player to come back, and because the player of the app needs the document and tells
 * when the loop closes.
 */
export function useLiveLab(): UseLiveLabReturn {
  const [state, change] = useState(createInitialLiveLabState);
  const restartsRef = useRef(false);

  const document = useMemo(
    () => buildLabDocument(state.current, state.sound).validation.document ?? null,
    [state.current, state.sound],
  );

  return {
    state,
    change,
    document,
    generate: (isPlaying) => {
      const latest =
        state.queued && !state.queued.auto ? state.queued.progression : state.current;
      change(submitProgression(state, rollProgression(state, latest.text), isPlaying));
    },
    enterQueued: (isPlaying) => {
      if (!state.queued) return;
      restartsRef.current = isPlaying;
      change(enterProgression(state, state.queued.progression));
    },
    advance: () => change(advanceOnLoop(state)),
    restartsRef,
  };
}

/**
 * Plays the progression that was asked to enter now. It must come after `usePlayback` in the same
 * component: effects run in that order, and this one needs the new document already loaded.
 */
export function useLabRestart(
  { document, restartsRef }: UseLiveLabReturn,
  play: UsePlaybackReturn['play'],
): void {
  useEffect(() => {
    if (!restartsRef.current) return;
    restartsRef.current = false;
    play(0, { skipCountIn: true });
  }, [document, play, restartsRef]);
}
