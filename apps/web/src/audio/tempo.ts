import type { TimeScaleMultiplier } from '@epart/core';

/** The tempo that is heard, in BPM, which stays within what can be followed. */
export const soundingBpm = (bpm: number, timeScale: TimeScaleMultiplier): number =>
  Math.max(20, Math.min(360, bpm * timeScale));
