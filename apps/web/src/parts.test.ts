import { describe, expect, it } from 'vitest';
import {
  mapSegments,
  matchMeasures,
  otherParts,
  partColors,
  partTarget,
  pasteTarget,
  suggestedNames,
} from './parts';

const A = { name: 'A', start: 1, end: 4 };
const B = { name: 'B', start: 5, end: 6 };
const A2 = { name: 'A', start: 9, end: 10 };
const PARTS = [A, B, A2];

describe('parts of a song', () => {
  it('cover the whole piece in the map, with what has no name', () => {
    expect(mapSegments(PARTS, 12)).toEqual([
      { part: null, start: 0, end: 0 },
      { part: A, start: 1, end: 4 },
      { part: B, start: 5, end: 6 },
      { part: null, start: 7, end: 8 },
      { part: A2, start: 9, end: 10 },
      { part: null, start: 11, end: 11 },
    ]);
    expect(mapSegments([], 3)).toEqual([{ part: null, start: 0, end: 2 }]);
  });

  it('have one color for each name', () => {
    const colors = partColors(PARTS);
    expect(colors.size).toBe(2);
    expect(colors.get('A')).not.toBe(colors.get('B'));
  });

  it('suggest the names in use and the next letter', () => {
    expect(suggestedNames([]).slice(0, 2)).toEqual(['A', 'Intro']);
    expect(suggestedNames([...PARTS, { name: 'Intro', start: 0, end: 0 }]).slice(0, 5)).toEqual([
      'A',
      'B',
      'Intro',
      'C',
      'Verso',
    ]);
  });

  it('say what the tools are about', () => {
    const loop = { start: 2, end: 3 };
    expect(partTarget(PARTS, null, null)).toEqual({ range: null, part: null });
    expect(partTarget(PARTS, loop, null)).toEqual({ range: loop, part: null });
    expect(partTarget(PARTS, { start: 5, end: 6 }, null)).toEqual({ range: null, part: B });
    // A single note is about the part it is in
    expect(partTarget(PARTS, null, { start: 3, end: 3 })).toEqual({ range: null, part: A });
    // Notes of several measures come before the loop
    const picked = { start: 6, end: 8 };
    expect(partTarget(PARTS, loop, picked)).toEqual({ range: picked, part: null });
    expect(partTarget(PARTS, { start: 1, end: 4 }, { start: 1, end: 2 })).toEqual({
      range: { start: 1, end: 2 },
      part: A,
    });
  });

  it('are pasted where they fit and not over themselves', () => {
    expect(pasteTarget(A, 5, 12)).toEqual({ range: { start: 5, end: 8 }, problem: null });
    expect(pasteTarget(A, 8, 12).problem).toBeNull();
    expect(pasteTarget(A, 9, 12).problem).toContain('4 compassos');
    expect(pasteTarget(A, 4, 12).problem).toContain('própria parte');
    expect(pasteTarget(B, 4, 12).problem).toContain('própria parte');
  });

  it('match the ones of the same name from the beginning', () => {
    expect(otherParts(PARTS, A2)).toEqual([A]);
    expect(otherParts(PARTS, B)).toEqual([]);
    expect(matchMeasures(A, A2)).toEqual([
      { from: 1, to: 9 },
      { from: 2, to: 10 },
    ]);
  });
});
