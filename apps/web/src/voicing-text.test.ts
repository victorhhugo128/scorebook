import { describe, expect, it } from 'vitest';
import { voiceInPosition } from '@epart/core';
import { positionLabel, voicingNotes } from './voicing-text';

const chord = (symbol: string, midis: Array<[string, number]>) => ({
  symbol,
  voicing: midis.map(([pitch, midi]) => ({ pitch, midi })),
});

describe('text of the voicings', () => {
  it('names the position and the notes from the lowest up', () => {
    const inverted = { symbol: 'C', voicing: voiceInPosition('C', 'first') };
    expect(positionLabel(inverted)).toBe('1ª inversão');
    expect(voicingNotes(inverted)).toBe('Mi Sol Dó');
    expect(voicingNotes({ voicing: voiceInPosition('Ab', 'root') })).toBe('Lá♭ Dó Mi♭');
  });

  it('tells when the root is left out and when the lowest note is not of the chord', () => {
    const rootless = chord('C7(b9)', [['E3', 52], ['G3', 55], ['Bb3', 58], ['Db4', 61]]);
    expect(positionLabel(rootless)).toBe('1ª inversão, sem a tônica');
    expect(positionLabel(chord('C/D', [['D3', 50], ['E3', 52], ['G3', 55], ['C4', 60]]))).toBe(
      'Ré embaixo',
    );
    expect(positionLabel(chord('C', []))).toBeNull();
  });
});
