import { describe, expect, it } from 'vitest';
import { chordChange, resolveChord, voiceInPosition, type ChordPosition } from './index.js';

const played = (symbol: string, position: ChordPosition = 'root') => ({
  symbol,
  root: resolveChord(symbol).root,
  voicing: voiceInPosition(symbol, position),
});
const names = (pitches: readonly string[]) => pitches.map((p) => p.replace(/\d+$/, '')).join(' ');
const change = (from: string, to: string, ...positions: ChordPosition[]) => {
  const { bass, comping } = chordChange(played(from, positions[0]), played(to, positions[1]));
  return {
    bass: bass?.join('>') ?? null,
    moved: comping.moved.map((pair) => names(pair).replace(' ', '>')).join(' '),
    left: names(comping.left),
    entered: names(comping.entered),
    kept: names(comping.kept),
    shifted: names(comping.shifted),
  };
};

describe('what changes between two chords', () => {
  it('pairs each note that leaves with the closest one that comes', () => {
    // From E3 G3 C4, the comping goes to E3 A3 C4
    expect(change('C', 'Am', 'first', 'second')).toEqual({
      bass: 'C>A',
      moved: 'G>A',
      left: '',
      entered: '',
      kept: 'E C',
      shifted: '',
    });
    expect(change('C', 'Ab')).toMatchObject({ bass: 'C>Ab', moved: 'E>Eb G>Ab' });
    // Around the octave too: from B up to C
    expect(change('G', 'C')).toMatchObject({ moved: 'B>C D>E' });
    expect(change('C', 'Db')).toMatchObject({ moved: 'C>Db E>F G>Ab', kept: '' });
  });

  it('tells apart what has no pair', () => {
    expect(change('C', 'C7')).toMatchObject({ bass: null, moved: '', entered: 'Bb', kept: 'C E G' });
    expect(change('C7', 'C')).toMatchObject({ moved: '', left: 'Bb', kept: 'C E G' });
    // Three notes for two places
    const { moved, left } = change('G7', 'C');
    expect(moved.split(' ')).toHaveLength(2);
    expect(left.split(' ')).toHaveLength(1);
  });

  it('does not say that a note stays when it goes to another octave', () => {
    // From C3 E3 G3 to A3 C4 E4
    expect(change('C', 'Am')).toMatchObject({ moved: 'G>A', kept: '', shifted: 'C E' });
  });

  it('knows when only the bass, the octaves or the names change', () => {
    const slash = chordChange(played('C'), played('C/E'));
    expect(slash.bass).toEqual(['C', 'E']);
    expect(slash.comping.isSame).toBe(true);

    const inverted = chordChange(played('C'), played('C', 'first'));
    expect(inverted.bass).toBeNull();
    expect(inverted.comping).toMatchObject({ moved: [], left: [], entered: [], isSame: false });

    expect(chordChange(played('Ab'), played('G#')).bass).toBeNull();
    expect(change('Ab', 'G#')).toMatchObject({ moved: '', left: '', entered: '' });
  });
});
