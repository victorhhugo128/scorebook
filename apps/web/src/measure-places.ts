import type { Part } from '@epart/core';
import type { LoopConfig } from './audio/AudioEngine';
import type { MeasureRange } from './parts';

/** What is known by its measures, and has to go along when some are taken out of the music. */
export interface MeasurePlaces {
  loop: LoopConfig;
  /** The part under review. */
  scope: Part | null;
  /** The part ready to be pasted. */
  copied: Part | null;
}

/** Measures (0-based) that were taken out, and where everything was before and after that. */
export interface PlacesChange {
  removed: readonly number[];
  before: MeasurePlaces;
  after: MeasurePlaces;
}

/** Where a stretch is once others are taken out; null when nothing of it is left. */
export function rangeWithout(
  { start, end }: MeasureRange,
  removed: readonly number[],
): MeasureRange | null {
  const placeOf = (index: number) => index - removed.filter((i) => i < index).length;
  const next = { start: placeOf(start), end: placeOf(end + 1) - 1 };
  return next.start > next.end ? null : next;
}

/** Where a stretch was before others were taken out. */
export function rangeBefore(
  { start, end }: MeasureRange,
  removed: readonly number[],
): MeasureRange {
  const order = [...removed].sort((a, b) => a - b);
  const placeOf = (index: number) => order.reduce((at, i) => (i <= at ? at + 1 : at), index);
  return { start: placeOf(start), end: placeOf(end) };
}

const loopRange = ({ startMeasure, endMeasure }: LoopConfig): MeasureRange => ({
  start: startMeasure,
  end: endMeasure,
});

/** Takes measures out of a piece with so many of them. A loop with nothing left is let go of. */
export function placesWithout(
  before: MeasurePlaces,
  removed: readonly number[],
  measureCount: number,
): PlacesChange {
  const whole = { start: 0, end: measureCount - removed.length - 1 };
  const loop = rangeWithout(loopRange(before.loop), removed) ?? whole;
  const partOf = (part: Part | null) => {
    const range = part && rangeWithout(part, removed);
    return range && { ...part, ...range };
  };
  const after: MeasurePlaces = {
    loop: { ...before.loop, startMeasure: loop.start, endMeasure: loop.end },
    scope: partOf(before.scope),
    copied: partOf(before.copied),
  };
  return { removed, before, after };
}

const samePart = (a: Part | null, b: Part | null) => a?.name === b?.name && a?.start === b?.start;

const sameLoop = (a: LoopConfig, b: LoopConfig) =>
  a.enabled === b.enabled && a.startMeasure === b.startMeasure && a.endMeasure === b.endMeasure;

/**
 * Where everything goes when the measures are put back in a piece that has so many without them.
 * What was not touched since goes back to what it was, and the rest stays on the same music.
 */
export function placesBefore(
  now: MeasurePlaces,
  { removed, before, after }: PlacesChange,
  measureCount: number,
): MeasurePlaces {
  const partOf = (part: Part | null) => part && { ...part, ...rangeBefore(part, removed) };
  const isWhole = now.loop.startMeasure === 0 && now.loop.endMeasure >= measureCount - 1;
  const loop = isWhole
    ? { start: 0, end: measureCount + removed.length - 1 }
    : rangeBefore(loopRange(now.loop), removed);
  return {
    loop: sameLoop(now.loop, after.loop)
      ? before.loop
      : { ...now.loop, startMeasure: loop.start, endMeasure: loop.end },
    scope: samePart(now.scope, after.scope) ? before.scope : partOf(now.scope),
    copied: samePart(now.copied, after.copied) ? before.copied : partOf(now.copied),
  };
}
