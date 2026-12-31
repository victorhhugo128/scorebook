import { useEffect, useRef } from 'react';
import type { LoopConfig } from '../audio/AudioEngine';
import { passageAround } from '../live-lab';
import type { UseLiveLabReturn } from './useLiveLab';
import type { UsePlaybackReturn } from './usePlayback';

/** How the player had things before the comparison. */
interface Before {
  loop: LoopConfig;
  /** The passage that took the place of that loop, and how many measures there were. */
  passage: { start: number; end: number };
  count: number;
  muteBass: boolean;
  /** The guide bass was off, and is only on for the comparison. */
  lentBass: boolean;
}

/**
 * Gets the music ready for a comparison of chords, and puts it back when the comparison ends,
 * whatever ends it. It must come after `usePlayback` in the same component: effects run in that
 * order, and the loop to put back is of the document already loaded.
 */
export function useChordComparison(
  { state: { comparison }, document }: UseLiveLabReturn,
  playback: UsePlaybackReturn,
  /** The Toque Livre is open; otherwise the loop and the mixer are of a study. */
  active: boolean,
): void {
  const beforeRef = useRef<Before | null>(null);
  const kind = (active && comparison?.swap?.type) || null;
  const isRunning = kind !== null;
  const measure = comparison?.place.measure ?? 0;
  const count = document?.measures.length ?? 0;

  useEffect(() => {
    if (!isRunning || count === 0) return;
    const { loop, mixer } = playback;
    const passage = passageAround(measure, count);
    beforeRef.current = { loop, passage, count, muteBass: mixer.muteBass, lentBass: false };
    playback.setLoop({ enabled: true, startMeasure: passage.start, endMeasure: passage.end });
    playback.stop();
    playback.play(passage.start, { skipCountIn: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isRunning, measure]);

  // Two chords may share all notes but the bass. Between positions of the same chord, on the
  // other hand, a bass on the root would hide the inversion
  useEffect(() => {
    const before = beforeRef.current;
    if (!before || !kind) return;
    if (kind === 'chord' && playback.guideBassMode === 'off') {
      before.lentBass = true;
      playback.setGuideBassMode('roots');
    } else if (kind === 'position' && before.lentBass) {
      before.lentBass = false;
      playback.setGuideBassMode('off');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kind]);

  useEffect(() => {
    const before = beforeRef.current;
    if (isRunning || !before) return;
    beforeRef.current = null;
    if (before.lentBass && playback.guideBassMode === 'roots') {
      playback.setGuideBassMode('off');
      if (active) playback.setMixer({ ...playback.mixer, muteBass: before.muteBass });
    }
    if (!active) return;
    // A loop the player chose in the meantime stays
    const { loop } = playback;
    const { passage } = before;
    if (loop.startMeasure !== passage.start || loop.endMeasure !== passage.end) return;
    playback.setLoop(
      before.count === count
        ? before.loop
        : { enabled: before.loop.enabled, startMeasure: 0, endMeasure: Math.max(0, count - 1) },
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isRunning]);
}
