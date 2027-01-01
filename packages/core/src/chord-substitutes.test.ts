import { describe, expect, it } from 'vitest';
import { isChordSymbol, suggestSubstitutes } from './index.js';

describe('chords to try', () => {
  const suggest = (symbol: string, key: string) => {
    const found = suggestSubstitutes(symbol, key);
    const of = (group: string) =>
      found.filter((s) => s.group === group).map((s) => `${s.symbol} ${s.roman}`);
    return [of('diatonic'), of('borrowed'), of('dominant'), of('color')];
  };

  it('suggests triads for a triad in a major key', () => {
    expect(suggest('C', 'C')).toEqual([
      ['Dm IIm', 'Em IIIm', 'F IV', 'G V', 'Am VIm', 'Bdim VII°'],
      ['Eb bIII', 'Fm IVm', 'Ab bVI', 'Bb bVII'],
      ['A7 V7/ii', 'D7 V7/V', 'E7 V7/vi', 'Db7 subV7'],
      // Every one on the same root is here
      ['Cmaj7 Imaj7', 'C7 I7', 'C6 I', 'Csus4 Isus', 'Cm Im', 'Cm7 Im7'],
    ]);
  });

  it('suggests chords with a 7th for one that has it, in a minor key', () => {
    expect(suggest('Am7', 'Am')).toEqual([
      ['Bm7b5 IIm7b5', 'Cmaj7 bIIImaj7', 'Dm7 IVm7', 'Em7 Vm7', 'Fmaj7 bVImaj7', 'G7 bVII7'],
      ['Bbmaj7 bIImaj7', 'D7 IV7'],
      ['E7 V7', 'B7 V7/v', 'Bb7 subV7'],
      ['A I', 'Amaj7 Imaj7', 'A7 V7/iv', 'A6 I', 'Asus4 Isus', 'Am Im'],
    ]);
  });

  it('suggests the other notes of the chord for the bass', () => {
    const basses = (symbol: string, key = 'C') =>
      suggestSubstitutes(symbol, key)
        .filter(({ group }) => group === 'bass')
        .map(({ symbol: found, bass }) => `${found} ${bass}`);
    expect(basses('C')).toEqual(['C/E 3M', 'C/G 5P']);
    expect(basses('Am7')).toEqual(['Am7/C 3m', 'Am7/E 5P', 'Am7/G 7m']);
    // The root can come back, and the bass that is written is not another one
    expect(basses('C/E')).toEqual(['C 1P', 'C/G 5P']);
    expect(basses('C/D')).toEqual(['C 1P', 'C/E 3M', 'C/G 5P']);
    // Tensions are not for the bass, and names such as Cb are avoided
    expect(basses('G7(9)')).toEqual(['G7(9)/B 3M', 'G7(9)/D 5P', 'G7(9)/F 7m']);
    expect(basses('C7/4')).toEqual(['C7/4/G 5P', 'C7/4/Bb 7m']);
    // "C7(4)" alone would be a C7 for four beats
    expect(basses('C7(4)/E')).toEqual(['C7(4)/G 5P', 'C7(4)/Bb 7m']);
    expect(basses('Abm', 'Ab')).toEqual(['Abm/B 3m', 'Abm/Eb 5P']);
  });

  it('never suggests the chord itself, nor anything without a key', () => {
    expect(suggest('G#', 'C').flat()).not.toContain('Ab bVI');
    expect(suggest('C/E', 'C').flat()).not.toContain('C I');
    expect(suggest('Dbmaj7', 'Db').flat().some((s) => s.startsWith('Dbmaj7'))).toBe(false);
    expect(suggestSubstitutes('C')).toEqual([]);
    expect(suggestSubstitutes('Xyz', 'C')).toEqual([]);
    for (const { symbol } of suggestSubstitutes('Ebm', 'Ebm')) {
      expect(isChordSymbol(symbol)).toBe(true);
    }
  });
});
