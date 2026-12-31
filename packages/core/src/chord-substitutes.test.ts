import { describe, expect, it } from 'vitest';
import { isChordSymbol, suggestSubstitutes } from './index.js';

describe('chords to try', () => {
  const suggest = (symbol: string, key: string) => {
    const found = suggestSubstitutes(symbol, key);
    const of = (group: string) =>
      found.filter((s) => s.group === group).map((s) => `${s.symbol} ${s.roman}`);
    return [of('diatonic'), of('borrowed'), of('dominant')];
  };

  it('suggests triads for a triad in a major key', () => {
    expect(suggest('C', 'C')).toEqual([
      ['Dm IIm', 'Em IIIm', 'F IV', 'G V', 'Am VIm', 'Bdim VII°'],
      ['Cm Im', 'Eb bIII', 'Fm IVm', 'Ab bVI', 'Bb bVII'],
      ['A7 V7/ii', 'D7 V7/V', 'E7 V7/vi', 'C7 I7', 'Db7 subV7'],
    ]);
  });

  it('suggests chords with a 7th for one that has it, in a minor key', () => {
    expect(suggest('Am7', 'Am')).toEqual([
      ['Bm7b5 IIm7b5', 'Cmaj7 bIIImaj7', 'Dm7 IVm7', 'Em7 Vm7', 'Fmaj7 bVImaj7', 'G7 bVII7'],
      ['Amaj7 Imaj7', 'Bbmaj7 bIImaj7', 'D7 IV7'],
      ['E7 V7', 'A7 V7/iv', 'B7 V7/v', 'Bb7 subV7'],
    ]);
  });

  it('never suggests the chord itself, nor anything without a key', () => {
    expect(suggest('G#', 'C').flat()).not.toContain('Ab bVI');
    expect(suggest('Dbmaj7', 'Db').flat().some((s) => s.startsWith('Dbmaj7'))).toBe(false);
    expect(suggestSubstitutes('C')).toEqual([]);
    expect(suggestSubstitutes('Xyz', 'C')).toEqual([]);
    for (const { symbol } of suggestSubstitutes('Ebm', 'Ebm')) expect(isChordSymbol(symbol)).toBe(true);
  });
});
