import { useEffect, useRef } from 'react';
import type { PlaybackSnapshot } from '../audio/AudioEngine';
import { addPracticeTime, addReachedBpm, sustainedBpm, type ProgressLog } from '../progress';
import { useStored } from './useStored';

const SAVE_INTERVAL_MS = 5000;
/** A longer gap between two saves means the computer slept, not that someone was playing. */
const MAX_GAP_MS = 90_000;

/** Logs time, date and tempo while the given study plays; null logs nothing. */
export function useProgress(
  studyId: string | null,
  snapshot: PlaybackSnapshot,
  measureCount: number,
): ProgressLog {
  const [log, change] = useStored<ProgressLog>('epart-progress-v1', {});
  const isPlaying = snapshot.status === 'playing';

  useEffect(() => {
    if (!studyId || !isPlaying) return;
    let since = Date.now();
    const save = () => {
      const now = Date.now();
      const elapsed = now - since;
      if (elapsed < 1000) return;
      since = now;
      if (elapsed <= MAX_GAP_MS) {
        change((prev) => addPracticeTime(prev, studyId, elapsed / 1000, now));
      }
    };
    const timer = window.setInterval(save, SAVE_INTERVAL_MS);
    window.addEventListener('pagehide', save);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('pagehide', save);
      save();
    };
  }, [studyId, isPlaying, change]);

  // Tempo of each measure played since the music started
  const playedRef = useRef<{ studyId: string | null; bpms: number[] }>({ studyId: null, bpms: [] });
  const { isCountingIn, currentMeasureIndex, loopIteration, effectiveBpm } = snapshot;
  useEffect(() => {
    // Right after changing studies, the snapshot may still be of the previous one
    if (!studyId || !isPlaying || playedRef.current.studyId !== studyId) {
      playedRef.current = { studyId, bpms: [] };
      return;
    }
    if (isCountingIn) return;
    const recent = [...playedRef.current.bpms.slice(-8), effectiveBpm];
    playedRef.current.bpms = recent;
    const reached = sustainedBpm(recent, measureCount);
    if (reached !== null) change((prev) => addReachedBpm(prev, studyId, reached, Date.now()));
    // Once per measure, with the tempo it is played at
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [studyId, isPlaying, isCountingIn, currentMeasureIndex, loopIteration]);

  return log;
}
