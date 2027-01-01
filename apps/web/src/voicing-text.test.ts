import { describe, expect, it } from 'vitest';
import { chordChange, resolveChord, voiceInPosition, type ChordPosition } from '@epart/core';
import { bassLabel, changeText, positionLabel, voicingNotes } from './voicing-text';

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

  it('tells what changes from a chord to another', () => {
    const played = (symbol: string, position: ChordPosition = 'root') => ({
      symbol,
      root: resolveChord(symbol).root,
      voicing: voiceInPosition(symbol, position),
    });
    const change = (from: string, to: string, hasComping = true) =>
      changeText(chordChange(played(from), played(to)), hasComping);
    expect(changeText(chordChange(played('C', 'first'), played('Am', 'second')), true)).toBe(
      'Nota do baixo: Dó → Lá. Cama: Sol → Lá; ficam Mi e Dó.',
    );
    // Both on the root, the whole comping goes up
    expect(change('C', 'Am')).toBe('Nota do baixo: Dó → Lá. Cama: Sol → Lá; Dó e Mi mudam de oitava.');
    expect(change('C', 'C/E')).toBe('Nota do baixo: Dó → Mi. Cama: igual.');
    expect(change('C', 'C7')).toBe('Nota do baixo: a mesma. Cama: entra Si♭; ficam Dó, Mi e Sol.');
    expect(change('Cmaj7', 'C')).toBe('Nota do baixo: a mesma. Cama: sai Si; ficam Dó, Mi e Sol.');
    expect(change('C', 'Db')).toBe('Nota do baixo: Dó → Ré♭. Cama: Dó → Ré♭, Mi → Fá, Sol → Lá♭.');
    expect(change('C', 'Am', false)).toBe('Nota do baixo: Dó → Lá.');
    expect(changeText(chordChange(played('C'), played('C', 'first')), true)).toBe(
      'Nota do baixo: a mesma. Cama: as mesmas notas, em outra ordem.',
    );
    expect(['1P', '3m', '5d', '7M'].map(bassLabel)).toEqual([
      'tônica no baixo',
      '3ª no baixo',
      '5ª no baixo',
      '7ª no baixo',
    ]);
  });
});
