import { useCallback, useEffect, useMemo, useRef, useState, type MutableRefObject } from 'react';
import type { EpartDocument } from '@epart/core';
import {
  advanceOnLoop,
  buildComparison,
  buildLabDocument,
  closeComparison,
  createInitialLiveLabState,
  enterProgression,
  rollProgression,
  submitProgression,
  type LiveLabState,
} from '../live-lab';
import type { StudySettings } from '../study-settings';
import type { UsePlaybackReturn } from './usePlayback';

export interface UseLiveLabReturn {
  state: LiveLabState;
  change: (next: LiveLabState) => void;
  /** What is played: it only exists in memory. */
  document: EpartDocument | null;
  /** The current progression, which is what is played unless the other version is being heard. */
  original: EpartDocument | null;
  /** The version B of a comparison. */
  compared: EpartDocument | null;
  /** Draws another progression, which waits for the end of the loop while the music plays. */
  generate: (isPlaying: boolean) => void;
  /** Swaps to the queued progression now, going on from its first measure if the music plays. */
  enterQueued: (isPlaying: boolean) => void;
  /** To be called each time the loop closes. */
  advance: () => void;
  /** To be told of the settings the player changes in the transport bar. */
  noteSettings: (changed: Partial<StudySettings>) => void;
  /**
   * To be called when the player goes to another page: the tempo waits with the progression, and
   * the comparison ends.
   */
  leave: () => void;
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
  // Kept aside until the player leaves, because each change of the sound writes a new document
  const tempoRef = useRef<number | null>(null);
  const leave = useCallback(() => {
    const tempo = tempoRef.current;
    tempoRef.current = null;
    change((now) => {
      const next = closeComparison(now);
      return tempo === null ? next : { ...next, sound: { ...next.sound, tempo } };
    });
  }, []);

  const { current, sound, comparison } = state;
  const original = useMemo(
    () => buildLabDocument(current, sound).validation.document ?? null,
    [current, sound],
  );
  const place = comparison?.place;
  const swap = comparison?.swap;
  // Not again each time the other version is heard, or it would be another document
  const compared = useMemo(
    () => original && buildComparison({ current, sound, comparison }, original),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [original, place, swap],
  );

  return {
    state,
    change,
    document: comparison?.heard === 'b' && compared ? compared : original,
    original,
    compared,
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
    noteSettings: ({ bpm }) => {
      if (bpm !== undefined) tempoRef.current = bpm;
    },
    leave,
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
