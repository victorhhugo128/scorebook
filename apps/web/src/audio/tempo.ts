import type { TimeScaleMultiplier } from '@epart/core';

export const MIN_BPM = 25;
export const MAX_BPM = 280;

/** Within what the player allows. A recording may have a fraction, with two digits at most. */
export const clampBpm = (bpm: number): number =>
  Math.max(MIN_BPM, Math.min(MAX_BPM, Math.round(bpm * 100) / 100));

/** The tempo that is heard, in BPM, which stays within what can be followed. */
export const soundingBpm = (bpm: number, timeScale: TimeScaleMultiplier): number =>
  Math.max(20, Math.min(360, bpm * timeScale));
