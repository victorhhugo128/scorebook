import { describe, expect, it } from 'vitest';
import { currentSpan, type MeasureSpan } from './playback-snapshot';

/** Measures of one second each, the first of which begins at 10. */
const spans = [0, 1, 2].map(
  (i) => ({ measureIndex: i, startTime: 10 + i, endTime: 11 + i }) as MeasureSpan,
);
const indexAt = (now: number) => currentSpan(spans, now)?.measureIndex;

describe('the measure that sounds', () => {
  it('is the first one until it begins, and the last one after it ends', () => {
    expect([9, 10, 11.5, 12.9].map(indexAt)).toEqual([0, 0, 1, 2]);
    // The music takes an instant to stop, with older measures still kept
    expect(indexAt(13.02)).toBe(2);
    expect(currentSpan([], 10)).toBeUndefined();
  });
});
