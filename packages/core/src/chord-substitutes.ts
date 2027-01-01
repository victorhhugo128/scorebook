import { Note } from 'tonal';
import { isChordSymbol } from './chord-swap.js';
import {
  analyzeChordFunction,
  parseKeyCenter,
  resolveChord,
  resolveChordOverRoot,
} from './harmony.js';

/** The first ones take the chord to another degree; the others keep its root. */
type DegreeGroup = 'diatonic' | 'borrowed' | 'dominant';
export type SubstituteGroup = DegreeGroup | 'color' | 'bass';

export interface ChordSubstitute {
  symbol: string;
  /** Its degree in the key, whatever comes after it: "VIm", "V7/V". */
  roman: string;
  group: SubstituteGroup;
  /** In the group of the bass, the interval from the root to it: "3M", "1P". */
  bass?: string;
}

/** Interval from the tonic, how the triad ends and how the chord with a 7th does. */
type SubstituteRow = readonly [interval: string, triad: string, seventh: string];

const SUBSTITUTES: Record<'major' | 'minor', Record<DegreeGroup, readonly SubstituteRow[]>> = {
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

/** The kinds of chord to hear over the same root. */
const COLORS = ['', 'maj7', '7', '6', 'sus4', 'm', 'm7'];

/** The notes that tell two chords apart: "Ab" and "G#" are the same. */
const soundOf = (symbol: string) => {
  const { root, notes } = resolveChord(symbol);
  const chromas = [...new Set(notes.map((note) => Note.chroma(note)))].sort();
  return `${Note.chroma(root)}:${chromas.join(',')}`;
};

/** The chord over its other notes, up to the 7th, and over the root if it is not there. */
function otherBasses(symbol: string, key?: string): ChordSubstitute[] {
  const { root, notes, intervals } = resolveChordOverRoot(symbol);
  const [, chord, written = root] = /^(.*?)(?:\/([A-G][#b]?))?$/.exec(symbol.trim())!;
  return intervals.flatMap((interval, idx) => {
    if (!/^[1357]/.test(interval)) return [];
    // Without names such as Cb and E#
    const bass = Note.simplify(notes[idx]);
    if (Note.chroma(bass) === Note.chroma(written)) return [];
    const found = interval === '1P' ? chord : `${chord}/${bass}`;
    // Without the bass, the end of "C7(4)/E" would become a duration
    if (!isChordSymbol(found)) return [];
    const roman = analyzeChordFunction(found, key)?.roman ?? '';
    return [{ symbol: found, roman, group: 'bass' as const, bass: interval }];
  });
}

/**
 * Chords to try in the place of another: in other degrees, as triads or with the 7th, as it is,
 * and on the same root, with another color or over another bass.
 */
export function suggestSubstitutes(symbol: string, key?: string): ChordSubstitute[] {
  const center = parseKeyCenter(key);
  const chord = resolveChord(symbol);
  if (!center || !chord.valid) return [];
  const hasSeventh = chord.intervals.some((interval) => /^7/.test(interval));

  const seen = new Set([soundOf(resolveChordOverRoot(symbol).symbol)]);
  const roman = (found: string) => analyzeChordFunction(found, key)?.roman ?? '';
  const groups = SUBSTITUTES[center.isMinor ? 'minor' : 'major'];
  const degrees = (Object.keys(groups) as DegreeGroup[]).flatMap((group) =>
    groups[group].flatMap(([interval, triad, seventh]) => {
      const root = Note.simplify(Note.transpose(center.tonic, interval));
      const found = `${root}${hasSeventh ? seventh : triad}`;
      // On the same root, it is another color
      if (Note.chroma(root) === Note.chroma(chord.root) || seen.has(soundOf(found))) return [];
      seen.add(soundOf(found));
      return [{ symbol: found, roman: roman(found), group }];
    }),
  );
  const colors = COLORS.map((quality) => `${chord.root}${quality}`)
    .filter((found) => !seen.has(soundOf(found)))
    .map((found) => ({ symbol: found, roman: roman(found), group: 'color' as const }));
  return [...degrees, ...colors, ...otherBasses(symbol, key)];
}
