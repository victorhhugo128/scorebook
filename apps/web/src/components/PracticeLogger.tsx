import React, { useEffect, useRef } from 'react';
import { usePlaybackValue } from '../hooks/usePlaybackValue';
import type { PlaybackStore } from '../playback-store';
import { recordPractice } from '../practice-data';
import { practiceStore } from '../practice-store';
import { sustainedBpm } from '../progress';

const SAVE_INTERVAL_MS = 5000;
/** A longer gap between two saves means the computer slept, not that someone was playing. */
const MAX_GAP_MS = 90_000;

export interface PracticeLoggerProps {
  /** Null logs nothing. */
  studyId: string | null;
  measureCount: number;
  /** Length of a measure, in quarters. */
  measureBeats: number;
  playback: PlaybackStore;
}

/**
 * Logs time, date and tempo while the given study plays. Shows nothing: it is a component only for
 * the page not to be drawn again at every measure, which this follows.
 */
export const PracticeLogger: React.FC<PracticeLoggerProps> = ({
  studyId,
  measureCount,
  measureBeats,
  playback,
}) => {
  const isPlaying = usePlaybackValue(playback, (now) => now.status === 'playing');
  const isCountingIn = usePlaybackValue(playback, (now) => now.isCountingIn);
  const currentMeasureIndex = usePlaybackValue(playback, (now) => now.currentMeasureIndex);
  const loopIteration = usePlaybackValue(playback, (now) => now.loopIteration);
  const effectiveBpm = usePlaybackValue(playback, (now) => now.effectiveBpm);
  // The position rests here for a moment when the music ends by itself, before it stops
  const isMeasureOver = usePlaybackValue(
    playback,
    (now) => !now.isCountingIn && now.currentBeat >= measureBeats - 0.001,
  );

  useEffect(() => {
    if (!studyId || !isPlaying) return;
    let since = Date.now();
    const save = () => {
      const now = Date.now();
      const elapsed = now - since;
      if (elapsed < 1000) return;
      since = now;
      if (elapsed <= MAX_GAP_MS) {
        practiceStore().change((data) =>
          recordPractice(data, studyId, { seconds: elapsed / 1000 }, now),
        );
      }
    };
    const timer = window.setInterval(save, SAVE_INTERVAL_MS);
    window.addEventListener('pagehide', save);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('pagehide', save);
      save();
    };
  }, [studyId, isPlaying]);

  // Tempo of each measure played to its end since the music started, and of the one that sounds
  const playedRef = useRef<{ studyId: string | null; bpms: number[]; sounding: number | null }>({
    studyId: null,
    bpms: [],
    sounding: null,
  });
  useEffect(() => {
    const played = playedRef.current;
    // Right after changing studies, the snapshot may still be of the previous one
    if (!studyId || !isPlaying || isCountingIn || played.studyId !== studyId) {
      playedRef.current = { studyId, bpms: [], sounding: null };
      return;
    }
    const ended = played.sounding;
    played.sounding = isMeasureOver ? null : effectiveBpm;
    if (ended === null) return;
    played.bpms = [...played.bpms.slice(-8), ended];
    const reached = sustainedBpm(played.bpms, measureCount);
    if (reached !== null) {
      practiceStore().change((data) =>
        recordPractice(data, studyId, { bpm: reached }, Date.now()),
      );
    }
    // Once per measure, with the tempo it is played at
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [studyId, isPlaying, isCountingIn, currentMeasureIndex, loopIteration, isMeasureOver]);

  return null;
};
