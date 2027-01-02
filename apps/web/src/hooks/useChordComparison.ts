import { useEffect, useRef } from 'react';
import type { LoopConfig } from '../audio/AudioEngine';
import { passageAround } from '../live-lab';
import type { UseLiveLabReturn } from './useLiveLab';
import type { UsePlaybackReturn } from './usePlayback';

/**
 * Gets the music ready for a comparison of chords, and puts it back when the comparison ends,
 * whatever ends it. It must come after `usePlayback` in the same component: effects run in that
 * order, and the loop to put back is of the document already loaded.
 */
export function useChordComparison(
  { state: { comparison }, document }: UseLiveLabReturn,
  playback: UsePlaybackReturn,
  /** The Toque Livre is open; otherwise the loop is of a study. */
  active: boolean,
): void {
  /** The loop there was, the passage that took its place and how many measures there were. */
  const beforeRef = useRef<{
    loop: LoopConfig;
    passage: { start: number; end: number };
    count: number;
  } | null>(null);
  const kind = (active && comparison?.swap?.type) || null;
  const isRunning = kind !== null;
  const measure = comparison?.place.measure ?? 0;
  const count = document?.measures.length ?? 0;

  useEffect(() => {
    if (!isRunning || count === 0) return;
    const passage = passageAround(measure, count);
    beforeRef.current = { loop: playback.loop, passage, count };
    playback.setLoop({ enabled: true, startMeasure: passage.start, endMeasure: passage.end });
    playback.stop();
    playback.play(passage.start, { skipCountIn: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isRunning, measure]);

  // Two chords may share all notes but the bass. Between positions of the same chord, on the
  // other hand, a bass on the root would hide the inversion
  useEffect(() => {
    playback.lendGuideBass(kind === 'chord');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kind]);

  useEffect(() => {
    const before = beforeRef.current;
    if (isRunning || !before) return;
    beforeRef.current = null;
    // The panel repeats the passage or everything; any other loop was chosen by the player
    const { startMeasure, endMeasure } = playback.loop;
    const isOfPanel =
      (startMeasure === before.passage.start && endMeasure === before.passage.end) ||
      (startMeasure === 0 && endMeasure === before.count - 1);
    if (!isOfPanel) return;
    // When the player goes to another page, the loop is already the one of what opened there
    const putBack = active ? playback.setLoop : playback.setLoopOfLeft;
    putBack(
      before.count === count
        ? before.loop
        : { enabled: before.loop.enabled, startMeasure: 0, endMeasure: Math.max(0, count - 1) },
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isRunning]);
}
