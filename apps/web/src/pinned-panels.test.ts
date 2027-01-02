import { describe, expect, it } from 'vitest';
import { choosePinned } from './pinned-panels';

describe('what stays in sight when the page is scrolled', () => {
  it('is everything, when there is room for the music', () => {
    expect(choosePinned(800, { panel: 120, bar: 60, instrument: 200 })).toEqual({
      bar: 60,
      instrument: 200,
    });
  });

  it('loses the parts first, and then the instrument', () => {
    const heights = { panel: 150, bar: 60, instrument: 200 };
    expect(choosePinned(650, heights)).toEqual({ bar: 0, instrument: 200 });
    // Without the instrument there is room for the bar again
    expect(choosePinned(500, heights)).toEqual({ bar: 60, instrument: 0 });
    expect(choosePinned(400, heights)).toEqual({ bar: 0, instrument: 0 });
  });

  it('leaves a line of the score even where it is more than the share of the music', () => {
    expect(choosePinned(400, { panel: 0, bar: 0, instrument: 180 }).instrument).toBe(0);
    expect(choosePinned(420, { panel: 0, bar: 0, instrument: 180 }).instrument).toBe(180);
  });
});
