import { MAX_BPM, MIN_BPM, type TimeScaleMultiplier } from '@epart/core';

/** Within what a study may ask for. A recording may have a fraction, with two digits at most. */
export const clampBpm = (bpm: number): number =>
  Math.max(MIN_BPM, Math.min(MAX_BPM, Math.round(bpm * 100) / 100));

/** The tempo that is heard, in BPM, which stays within what can be followed. */
export const soundingBpm = (bpm: number, timeScale: TimeScaleMultiplier): number =>
  Math.max(20, Math.min(360, bpm * timeScale));
