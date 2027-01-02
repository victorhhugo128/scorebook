import { describe, expect, it } from 'vitest';
import { resolveChord, resolveScale } from '@epart/core';
import { notesAgainst } from './piano-notes';

/** What the piano shows on the keys of a chord and of its scale. */
function keysOf(symbol: string, scale: string) {
  const chord = resolveChord(symbol);
  return notesAgainst({
    symbol,
    root: chord.root,
    chordNotes: chord.notes,
    scaleNotes: resolveScale(scale).notes,
  })
    .filter(({ role }) => role !== 'outside')
    .map(({ name, degree }) => `${name} ${degree}`);
}

describe('notes of a chord on the piano', () => {
  it('are named as the chord and the scale do, even with sharps and flats together', () => {
    expect(keysOf('A7', 'A phrygian dominant')).toEqual(
      ['C# 3', 'D 4', 'E 5', 'F b6', 'G b7', 'A R', 'Bb b2'],
    );
    expect(keysOf('D7', 'D phrygian dominant')).toContain('F# 3');
    expect(keysOf('Eb7', 'Eb mixolydian')).toContain('Db b7');
  });
});
