import { Note } from 'tonal';
import { analyzeChordFunction, parseKeyCenter, resolveChord } from './harmony.js';

export type SubstituteGroup = 'diatonic' | 'borrowed' | 'dominant';

export interface ChordSubstitute {
  symbol: string;
  /** Its degree in the key, whatever comes after it: "VIm", "V7/V". */
  roman: string;
  group: SubstituteGroup;
}

/** Interval from the tonic, how the triad ends and how the chord with a 7th does. */
type SubstituteRow = readonly [interval: string, triad: string, seventh: string];

const SUBSTITUTES: Record<'major' | 'minor', Record<SubstituteGroup, readonly SubstituteRow[]>> = {
  major: {
    diatonic: [
      ['1P', '', 'maj7'],
      ['2M', 'm', 'm7'],
      ['3M', 'm', 'm7'],
      ['4P', '', 'maj7'],
      ['5P', '', '7'],
      ['6M', 'm', 'm7'],
      ['7M', 'dim', 'm7b5'],
    ],
    // From the minor key on the same tonic
    borrowed: [
      ['1P', 'm', 'm7'],
      ['3m', '', 'maj7'],
      ['4P', 'm', 'm7'],
      ['6m', '', 'maj7'],
      ['7m', '', '7'],
    ],
    // To the IIm, the V, the VIm and the IV, and the tritone substitute of the V7
    dominant: [
      ['6M', '7', '7'],
      ['2M', '7', '7'],
      ['3M', '7', '7'],
      ['1P', '7', '7'],
      ['2m', '7', '7'],
    ],
  },
  minor: {
    diatonic: [
      ['1P', 'm', 'm7'],
      ['2M', 'dim', 'm7b5'],
      ['3m', '', 'maj7'],
      ['4P', 'm', 'm7'],
      ['5P', 'm', 'm7'],
      ['6m', '', 'maj7'],
      ['7m', '', '7'],
    ],
    // From the major key on the same tonic and, the bII, from the phrygian mode
    borrowed: [
      ['1P', '', 'maj7'],
      ['2m', '', 'maj7'],
      ['4P', '', '7'],
    ],
    // The V7, the ones to the IVm and to the V, and the tritone substitute of the V7
    dominant: [
      ['5P', '7', '7'],
      ['1P', '7', '7'],
      ['2M', '7', '7'],
      ['2m', '7', '7'],
    ],
  },
};

/** The notes that tell two chords apart: "Ab" and "G#" are the same. */
const soundOf = (symbol: string) => {
  const { root, notes } = resolveChord(symbol);
  const chromas = [...new Set(notes.map((note) => Note.chroma(note)))].sort();
  return `${Note.chroma(root)}:${chromas.join(',')}`;
};

/** Chords to try in the place of another, as triads or with the 7th, as it is. */
export function suggestSubstitutes(symbol: string, key?: string): ChordSubstitute[] {
  const center = parseKeyCenter(key);
  const chord = resolveChord(symbol);
  if (!center || !chord.valid) return [];
  const hasSeventh = chord.intervals.some((interval) => /^7/.test(interval));

  const seen = new Set([soundOf(symbol)]);
  const groups = SUBSTITUTES[center.isMinor ? 'minor' : 'major'];
  return (Object.keys(groups) as SubstituteGroup[]).flatMap((group) =>
    groups[group].flatMap(([interval, triad, seventh]) => {
      const root = Note.simplify(Note.transpose(center.tonic, interval));
      const found = `${root}${hasSeventh ? seventh : triad}`;
      if (seen.has(soundOf(found))) return [];
      seen.add(soundOf(found));
      return [{ symbol: found, roman: analyzeChordFunction(found, key)?.roman ?? '', group }];
    }),
  );
}
