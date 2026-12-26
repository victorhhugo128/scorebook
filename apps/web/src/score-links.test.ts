import { describe, expect, it } from 'vitest';
import { arcOver, linkLetter, slideLine, type LinkEnds } from './score-links';

const low = { x: 20, y: 60 };
const high = { x: 80, y: 40 };
/** The same link, drawn by the measure of each note; the barline is 100 to the right. */
const halves = (from: typeof low, to: typeof high): [LinkEnds, LinkEnds] => [
  { from, to: { x: 100, y: to.y }, cut: 'to' },
  { from: { x: 0, y: from.y }, to, cut: 'from' },
];

describe('links between notes', () => {
  it('draws an arc over both notes', () => {
    const arc = arcOver({ from: low, to: high });
    expect([arc.from.x, arc.to.x]).toEqual([20, 80]);
    expect(arc.from.y).toBeLessThan(low.y);
    expect(arc.to.y).toBeLessThan(high.y);
    expect(arc.bend.y).toBeLessThan(arc.to.y);
  });

  it('makes the halves of an arc meet at the barline', () => {
    const [before, after] = halves(low, high).map(arcOver);
    expect(before.to.y).toBe(after.from.y);
    // Both level there, or the arc would have a corner
    expect(before.bend.y).toBe(before.to.y);
    expect(after.bend.y).toBe(after.from.y);
    expect([before.to.x, after.from.x]).toEqual([100, 0]);
  });

  it('draws a line the way the pitch goes, even between notes on the same place', () => {
    const up = slideLine({ from: low, to: high }, 1);
    expect(up).toEqual({ from: low, to: high });
    const down = slideLine({ from: { ...low, x: 0 }, to: { ...high, y: 60 } }, -1);
    expect(down.to.y).toBeGreaterThan(down.from.y);
    const [before, after] = halves(low, high).map((ends) => slideLine(ends, 1));
    expect(before.to.y).toBe(after.from.y);
    expect(before.from.y).toBeGreaterThan(before.to.y);
    expect(after.from.y).toBeGreaterThan(after.to.y);
  });

  it('names only what is hammered or pulled', () => {
    expect(linkLetter({ link: 'legato', direction: 1 })).toBe('H');
    expect(linkLetter({ link: 'legato', direction: -1 })).toBe('P');
    expect(linkLetter({ link: 'slide', direction: 1 })).toBeNull();
  });
});
