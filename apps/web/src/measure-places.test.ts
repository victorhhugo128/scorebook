import { describe, expect, it } from 'vitest';
import {
  placesBefore,
  placesWithout,
  rangeBefore,
  rangeWithout,
  type MeasurePlaces,
} from './measure-places';

const loop = (startMeasure: number, endMeasure: number) => ({
  enabled: true,
  startMeasure,
  endMeasure,
});
/** Measures 5 to 8 of twelve. */
const B = { name: 'B', start: 4, end: 7 };
const PLACES: MeasurePlaces = { loop: loop(4, 7), scope: B, copied: B };

describe('measures taken out of the music', () => {
  it('move what comes after them and shorten what they were in', () => {
    const without = (...removed: number[]) => {
      const range = rangeWithout(B, removed);
      return range && [range.start, range.end];
    };
    expect(without(9)).toEqual([4, 7]);
    expect(without(1)).toEqual([3, 6]);
    expect(without(5)).toEqual([4, 6]);
    expect(without(4)).toEqual([4, 6]);
    expect(without(7)).toEqual([4, 6]);
    expect(without(0, 3, 4, 8)).toEqual([2, 4]);
    expect(without(4, 5, 6, 7)).toBeNull();
  });

  it('go back to where they were', () => {
    expect(rangeBefore({ start: 3, end: 6 }, [1])).toEqual({ start: 4, end: 7 });
    expect(rangeBefore({ start: 2, end: 4 }, [8, 4, 3, 0])).toEqual({ start: 5, end: 7 });
    expect(rangeBefore({ start: 0, end: 1 }, [5])).toEqual({ start: 0, end: 1 });
  });

  it('take along the loop, the part under review and the copied one', () => {
    const moved = { name: 'B', start: 3, end: 6 };
    expect(placesWithout(PLACES, [1], 12).after).toEqual({
      loop: loop(3, 6),
      scope: moved,
      copied: moved,
    });
    // With nothing left to repeat, it is the whole piece again
    expect(placesWithout(PLACES, [4, 5, 6, 7], 12).after).toEqual({
      loop: loop(0, 7),
      scope: null,
      copied: null,
    });
    expect(placesWithout({ ...PLACES, loop: loop(0, 11) }, [11], 12).after.loop).toEqual(loop(0, 10));
  });

  it('bring everything back when it is undone, but for what was chosen since', () => {
    for (const removed of [[1], [7], [4, 5, 6, 7]]) {
      const change = placesWithout(PLACES, removed, 12);
      expect(placesBefore(change.after, change, 12 - removed.length)).toEqual(PLACES);
    }
    const change = placesWithout(PLACES, [1], 12);
    const since = { loop: loop(0, 1), scope: null, copied: { name: 'A', start: 7, end: 8 } };
    expect(placesBefore(since, change, 11)).toEqual({
      loop: loop(0, 2),
      scope: null,
      copied: { name: 'A', start: 8, end: 9 },
    });
    expect(placesBefore({ ...since, loop: loop(0, 10) }, change, 11).loop).toEqual(loop(0, 11));
  });
});
