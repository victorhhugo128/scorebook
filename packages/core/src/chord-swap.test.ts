import { describe, expect, it } from 'vitest';
import {
  buildBackingYamlFromChords,
  compareWith,
  describeVoicing,
  generateGuideBassEvents,
  isChordSymbol,
  parseChordProgression,
  swapChord,
  validateEpartYaml,
  type ChordPlace,
  type EpartDocument,
  type GuideBassMode,
} from './index.js';

const documentOf = (text: string): EpartDocument => {
  const { document, errors } = validateEpartYaml(buildBackingYamlFromChords(text, { key: 'C' }).yaml);
  expect(errors).toEqual([]);
  return document!;
};
const chordsOf = (text: string) => parseChordProgression(text).measures.map(({ chord }) => chord);

describe('swapping a chord', () => {
  it('changes only the chord in that place, which keeps its beats', () => {
    const swap = (text: string, measure: number, chord: number, symbol: string) =>
      swapChord(text, { measure, chord }, symbol);
    expect(swap('| F | G | C | F |', 2, 0, 'Am')).toBe('| F | G | Am | F |');
    expect(swap('| Dm7(3) G7(1) | C7(9)(2) F |', 0, 1, 'Db7')).toBe(
      '| Dm7(3) Db7(1) | C7(9)(2) F |',
    );
    expect(swap('| Dm7(3) G7(1) | C7(9)(2) F |', 1, 0, 'Em7')).toBe('| Dm7(3) G7(1) | Em7(2) F |');
    expect(swap('C F G', 1, 0, 'Fm')).toBe('| C | Fm | G |');
  });

  it('leaves the original in the measures that repeated it', () => {
    expect(swapChord('| C | % | F | % |', { measure: 0, chord: 0 }, 'Am')).toBe('| Am | C | F | F |');
    expect(swapChord('| C | % | F | % |', { measure: 1, chord: 0 }, 'Am')).toBe('| C | Am | F | F |');
  });

  it('keeps the sections, and four measures in each line', () => {
    const text = '[A] | C | F | G | C | Am |\n[B] | Dm | G |';
    const swapped = swapChord(text, { measure: 5, chord: 0 }, 'D7');
    expect(swapped).toBe('[A] | C | F | G | C |\n| Am |\n[B] | D7 | G |');
    expect(chordsOf(swapped)).toEqual(['C', 'F', 'G', 'C', 'Am', 'D7', 'G']);
    expect(parseChordProgression(swapped).measures.map((m) => m.section).filter(Boolean)).toEqual([
      'A',
      'B',
    ]);
  });

  it('tells one chord from anything else', () => {
    expect(['C', 'C7(9)', 'Bb7M', 'C/E', 'F#m7b5'].every(isChordSymbol)).toBe(true);
    expect(['', 'C G', 'C(2)', '%', 'Xyz', '| C |'].some(isChordSymbol)).toBe(false);
  });
});

describe('comparing two versions', () => {
  const place: ChordPlace = { measure: 2, chord: 0 };
  const text = '| Fmaj7 | G7 | Cmaj7 | Dm7 |';
  const voicings = (doc: EpartDocument) =>
    doc.measures.map(({ chords }) => chords[0].voicing.map(({ pitch }) => pitch).join(' '));

  it('keeps the notes of every other chord', () => {
    const original = documentOf(text);
    const swapped = documentOf(swapChord(text, place, 'Am7'));
    // By itself, the Dm7 would go after the Am7
    expect(voicings(swapped)[3]).not.toBe(voicings(original)[3]);

    const compared = compareWith(original, swapped, place);
    expect(compared.measures[2].chords[0].symbol).toBe('Am7');
    expect(voicings(compared)).toEqual([
      ...voicings(original).slice(0, 2),
      voicings(swapped)[2],
      voicings(original)[3],
    ]);
  });

  it('plays the same chord in another position', () => {
    const original = documentOf(text);
    const compared = compareWith(original, original, place, 'second');
    const [chord] = compared.measures[2].chords;
    expect(describeVoicing(chord.symbol, chord.voicing)?.position).toBe('second');
    expect(voicings(compared).filter((_, i) => i !== 2)).toEqual(
      voicings(original).filter((_, i) => i !== 2),
    );
    // The original is left as it was
    expect(voicings(original)).toEqual(voicings(documentOf(text)));
  });

  it('keeps the guide bass of every other chord, except on the way to the swapped one', () => {
    const line = (doc: EpartDocument, mode: GuideBassMode) =>
      [...generateGuideBassEvents(doc, mode).values()].map((events) =>
        events.map(({ midi, position }) => `${midi}@${position?.string}${position?.fret}`).join(' '),
      );
    let moved = 0;
    for (const symbol of ['Am', 'Ab', 'Fm', 'D7', 'Db7', 'Bb', 'E7', 'F#dim']) {
      for (const chords of ['| F | G | C | F |', '| C | Bb | C | G | Eb | A |']) {
        const original = documentOf(chords);
        const swapped = documentOf(swapChord(chords, place, symbol));
        const compared = compareWith(original, swapped, place);
        for (const mode of ['roots', 'root_fifth', 'arpeggio', 'walking'] as const) {
          const [before, after] = [line(original, mode), line(compared, mode)];
          if (line(swapped, mode).some((bar, i) => i > 2 && bar !== before[i])) moved += 1;
          before.forEach((bar, i) => {
            if (i === 2 || (mode === 'walking' && i === 1)) return;
            expect(after[i], `${symbol} ${mode} ${i}`).toBe(bar);
          });
        }
      }
    }
    // Without the care above, some would change
    expect(moved).toBeGreaterThan(0);
  });
});
