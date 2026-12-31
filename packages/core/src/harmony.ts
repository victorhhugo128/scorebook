import { Chord, Interval, Note, Scale } from 'tonal';
import { midiToPitch, resolveInstrument } from './instruments.js';
import type {
  FretboardHighlight,
  HarmonicFunctionInfo,
  InstrumentId,
  InstrumentProfile,
  IntervalRole,
  VoicingNote,
} from './types.js';

export interface ParsedChordSpec {
  symbol: string;
  /** Duration in time-signature beats (if explicitly written e.g. Dm7(2)), or null to split evenly. */
  explicitBeats: number | null;
}

export interface ChordResolution {
  valid: boolean;
  symbol: string;
  root: string;
  notes: string[];
  intervals: string[];
}

export interface ScaleResolution {
  valid: boolean;
  name: string;
  tonic: string;
  notes: string[];
  intervals: string[];
}

/** Numbers in parentheses that are chord tensions, as in "C7(9)", and never a duration. */
const TENSION_NUMBERS = new Set(['9', '11', '13']);

/**
 * Parses a measure's chord string such as:
 *   "Dm7"
 *   "Dm7(2) G7(2)"
 *   "Cmaj7 G7"
 *   "C7(9)" or "C7(9)(2)", where the 9 is a tension
 */
export function parseChordSpecs(chordStr: string): ParsedChordSpec[] {
  const trimmed = chordStr.trim();
  if (!trimmed) return [];

  const parts = trimmed.split(/\s+/);
  return parts.map((part) => {
    const match = /^(.+?)\((\d+(?:\.\d+)?)\)$/.exec(part);
    if (match && !TENSION_NUMBERS.has(match[2])) {
      return {
        symbol: match[1],
        explicitBeats: Number.parseFloat(match[2]),
      };
    }
    return {
      symbol: part,
      explicitBeats: null,
    };
  });
}

/** Splits "C7(9)/E" into root, quality and bass; a slash before a number is not a bass. */
const CHORD_PARTS = /^([A-G](?:#|b)?)(.*?)(\/[A-G](?:#|b)?)?$/;

const tensionDegree = (tension: string) => Number(tension.replace(/\D/g, ''));

/**
 * Rewrites chord symbol aliases the way tonal spells them, including the notation used in
 * Brazil: "C7M" -> "Cmaj7", "Cº" -> "Cdim7", "C7/4(9)" -> "C7sus4(9)", "C7(5+)" -> "C7(#5)".
 */
export function normalizeChordSymbol(symbol: string): string {
  const parts = CHORD_PARTS.exec(symbol.trim());
  if (!parts) return symbol.trim();
  const [, root, rawQuality, bass = ''] = parts;

  const plain = rawQuality
    // The triangle alone already means the major 7th; another number takes the place of the 7
    .replace(/Δ7?(?!\d)/g, 'maj7')
    .replace(/Δ/g, 'maj')
    .replace(/ø7?/g, 'm7b5')
    .replace(/[°º]7?/g, 'dim7')
    .replace(/^4$/, 'sus4');
  // What tonal already understands keeps its meaning
  if (!Chord.get(`${root}${plain}`).empty) return `${root}${plain}${bass}`;

  let quality = plain
    .replace(/7M/g, 'maj7')
    // Everything added to the chord goes in parentheses: "7/9" and "7(b9/b13)"
    .replace(/\(([^)]*)\)/g, (_, inner: string) => `(${inner.replace(/\//g, ',')})`)
    .replace(/\/([#b]?\d+[+-]?)/g, '($1)')
    .replace(/(^|[^#b\d(,])(5|9|11|13)([+-])/g, '$1($2$3)')
    .replace(/(5|9|11|13)\+/g, '#$1')
    .replace(/(5|9|11|13)-/g, 'b$1')
    .replace(/\)\(/g, ',')
    .replace(/^4\(7/, '7(4')
    .replace(/^4(?=\(|$)/, 'sus4');

  const added = /^([^(]*)\(([^)]*)\)$/.exec(quality);
  if (added) {
    const tensions = added[2].split(',').map((t) => t.trim());
    const others = tensions
      .filter((t) => t !== '4')
      .sort((a, b) => tensionDegree(a) - tensionDegree(b));
    const suspended = others.length < tensions.length ? 'sus4' : '';
    quality = `${added[1]}${suspended}${others.length > 0 ? `(${others.join(',')})` : ''}`;
  }
  return `${root}${quality}${bass}`;
}

/**
 * Resolves a chord symbol via tonal.
 */
export function resolveChord(symbol: string): ChordResolution {
  const normalized = normalizeChordSymbol(symbol);
  const chord = Chord.get(normalized);
  if (chord.empty || !chord.tonic || chord.notes.length === 0) {
    return {
      valid: false,
      symbol,
      root: '',
      notes: [],
      intervals: [],
    };
  }
  return {
    valid: true,
    symbol,
    root: chord.tonic,
    notes: chord.notes,
    intervals: chord.intervals,
  };
}

/** The chord without the bass written after the slash, which tonal puts first in its notes. */
export function resolveChordOverRoot(symbol: string): ChordResolution {
  return resolveChord(normalizeChordSymbol(symbol).replace(/\/[A-G][#b]?$/, ''));
}

/**
 * Resolves a scale name (e.g. "D dorian", "C ionian", "G mixolydian", "F# locrian") via tonal.
 */
export function resolveScale(scaleName: string): ScaleResolution {
  const scale = Scale.get(scaleName.trim());
  if (scale.empty || !scale.tonic || scale.notes.length === 0) {
    return {
      valid: false,
      name: scaleName,
      tonic: '',
      notes: [],
      intervals: [],
    };
  }
  return {
    valid: true,
    name: scaleName,
    tonic: scale.tonic,
    notes: scale.notes,
    intervals: scale.intervals,
  };
}

const SEMITONE_TO_DEGREE: readonly string[] = [
  'R',
  'b2',
  '2',
  'b3',
  '3',
  '4',
  'b5',
  '5',
  'b6',
  '6',
  'b7',
  '7',
];

/**
 * Computes human-readable interval label (R, b3, 3, 5, b7, 7, etc.) relative to a root pitch class.
 */
export function computeDegreeLabel(
  rootPitchClass: string,
  notePitchOrClass: string,
  chordNotes?: string[],
  chordIntervals?: string[],
): string {
  const rootChroma = Note.chroma(rootPitchClass);
  const noteChroma = Note.chroma(notePitchOrClass);
  if (rootChroma === undefined || noteChroma === undefined) {
    return '?';
  }

  // Prefer the exact chord interval spelling when the pitch class belongs to the chord
  if (chordNotes && chordIntervals) {
    const idx = chordNotes.findIndex((n) => Note.chroma(n) === noteChroma);
    if (idx >= 0 && chordIntervals[idx]) {
      return formatIntervalAsDegree(chordIntervals[idx]);
    }
  }

  const semitones = (noteChroma - rootChroma + 12) % 12;
  return SEMITONE_TO_DEGREE[semitones];
}

function formatIntervalAsDegree(tonalInterval: string): string {
  switch (tonalInterval) {
    case '1P':
      return 'R';
    case '2m':
      return 'b2';
    case '2M':
      return '2';
    case '2A':
      return '#2';
    case '3m':
      return 'b3';
    case '3M':
      return '3';
    case '4P':
      return '4';
    case '4A':
      return '#4';
    case '5d':
      return 'b5';
    case '5P':
      return '5';
    case '5A':
      return '#5';
    case '6m':
      return 'b6';
    case '6M':
      return '6';
    case '7d':
      return 'bb7';
    case '7m':
      return 'b7';
    case '7M':
      return '7';
    case '9m':
      return 'b9';
    case '9M':
      return '9';
    case '9A':
      return '#9';
    case '11P':
      return '11';
    case '11A':
      return '#11';
    case '13m':
      return 'b13';
    case '13M':
      return '13';
    default: {
      const semitones = Interval.semitones(tonalInterval);
      if (semitones === undefined) return tonalInterval;
      return SEMITONE_TO_DEGREE[((semitones % 12) + 12) % 12];
    }
  }
}

/**
 * Classifies a pitch class relative to chord + scale into a visual color role.
 */
export function classifyNoteRole(
  notePitchOrClass: string,
  rootPitchClass: string,
  chordNotes: string[],
  chordIntervals: string[],
  scaleNotes: string[],
): { degree: string; role: IntervalRole } {
  const noteChroma = Note.chroma(notePitchOrClass);
  const rootChroma = Note.chroma(rootPitchClass);
  if (noteChroma === undefined || rootChroma === undefined) {
    return { degree: '?', role: 'outside' };
  }

  const degree = computeDegreeLabel(rootPitchClass, notePitchOrClass, chordNotes, chordIntervals);

  if (noteChroma === rootChroma) {
    return { degree: 'R', role: 'root' };
  }

  const chordIdx = chordNotes.findIndex((n) => Note.chroma(n) === noteChroma);
  if (chordIdx >= 0) {
    const iv = chordIntervals[chordIdx] ?? '';
    if (iv.startsWith('3')) return { degree, role: 'third' };
    if (iv.startsWith('5')) return { degree, role: 'fifth' };
    if (iv.startsWith('7')) return { degree, role: 'seventh' };
    // Extensions (9, 11, 13, 6, sus4, etc.)
    const semitones = (noteChroma - rootChroma + 12) % 12;
    if (semitones === 3 || semitones === 4) return { degree, role: 'third' };
    if (semitones === 6 || semitones === 7 || semitones === 8) return { degree, role: 'fifth' };
    if (semitones === 9 || semitones === 10 || semitones === 11) return { degree, role: 'seventh' };
    return { degree, role: 'scale' };
  }

  const inScale = scaleNotes.some((n) => Note.chroma(n) === noteChroma);
  if (inScale) {
    return { degree, role: 'scale' };
  }

  return { degree, role: 'outside' };
}

/**
 * Generates the fretboard highlight map for a chord + optional scale across frets 0..maxFret.
 */
export function buildFretboardMap(
  inst: InstrumentId | InstrumentProfile,
  chord: ChordResolution,
  scale?: ScaleResolution,
  maxFret?: number,
): FretboardHighlight[] {
  if (!chord.valid) return [];
  const profile = resolveInstrument(inst);
  const fretLimit = Math.min(maxFret ?? profile.frets, profile.frets);
  const scaleNotes = scale && scale.valid ? scale.notes : [];

  // Named by the chord and the scale, because the A7 of D minor has both C# and Bb. Simplified,
  // so that no name belongs to another octave (Cb) or has two accidentals
  const names = new Map(
    [...scaleNotes, ...chord.notes].map((note) => [Note.chroma(note), Note.simplify(note)]),
  );

  const highlights: FretboardHighlight[] = [];

  for (const s of profile.strings) {
    for (let fret = 0; fret <= fretLimit; fret++) {
      const midi = s.openMidi + fret;
      const plain = midiToPitch(midi);
      const pitchClass = names.get(midi % 12) ?? Note.pitchClass(plain);
      const { degree, role } = classifyNoteRole(
        pitchClass,
        chord.root,
        chord.notes,
        chord.intervals,
        scaleNotes,
      );
      if (role !== 'outside') {
        highlights.push({
          string: s.name,
          fret,
          midi,
          pitch: plain.replace(/^\D+(?=-?\d)/, pitchClass),
          pitchClass,
          degree,
          role,
        });
      }
    }
  }

  return highlights;
}

const VOICING_MIN_MIDI = 48; // C3
const VOICING_MAX_MIDI = 67; // G4
const VOICING_MAX_NOTES = 4;

/**
 * Up to four notes that tell what a chord is: when there are more, the bass is left with the
 * written bass and the root, and the 3rd, the 7th and the tensions stay.
 */
function selectVoicingChromas(chord: ChordResolution): number[] {
  const chromasOf = (notes: string[]) => [
    ...new Set(notes.map((note) => Note.chroma(note)).filter((c): c is number => c !== undefined)),
  ];
  const all = chromasOf(chord.notes);
  if (all.length <= VOICING_MAX_NOTES) return all;

  const { notes, intervals } = resolveChordOverRoot(chord.symbol);
  // The root would clash with a b9, and then it goes before the 5th
  const expendable = intervals.includes('9m') ? ['1P', '5P', '9M'] : ['5P', '1P', '9M'];
  let kept = notes.map((note, idx) => ({ note, interval: intervals[idx] }));
  for (const extra of expendable) {
    if (kept.length > VOICING_MAX_NOTES) kept = kept.filter(({ interval }) => interval !== extra);
  }
  return chromasOf(kept.map(({ note }) => note)).slice(0, VOICING_MAX_NOTES);
}

/**
 * Generates a comping voicing confined strictly to the middle register (C3–G4, MIDI 48–67)
 * so it never clashes with the bass frequencies, using smooth voice leading relative to
 * the previous voicing's centroid.
 */
export function generateCompVoicing(
  chord: ChordResolution,
  previousVoicing?: VoicingNote[],
): VoicingNote[] {
  if (!chord.valid || chord.notes.length === 0) return [];

  const preferFlats = chord.root.includes('b') || chord.notes.some((n) => n.includes('b'));

  const selectedChromas = selectVoicingChromas(chord);

  // Target center in MIDI (defaults around F3-C4 = 57, or previous voicing centroid)
  const targetCenter =
    previousVoicing && previousVoicing.length > 0
      ? previousVoicing.reduce((acc, n) => acc + n.midi, 0) / previousVoicing.length
      : 57;

  // Build candidate voicings by picking each chroma's closest MIDI note within [C3..G4]
  const placed: number[] = [];
  for (const chroma of selectedChromas) {
    const candidates: number[] = [];
    for (let m = VOICING_MIN_MIDI; m <= VOICING_MAX_MIDI; m++) {
      if (m % 12 === chroma) {
        candidates.push(m);
      }
    }
    if (candidates.length === 0) continue;

    // Choose candidate closest to targetCenter (or closest to a note in previousVoicing)
    let bestMidi = candidates[0];
    let bestCost = Number.POSITIVE_INFINITY;
    for (const c of candidates) {
      let cost = Math.abs(c - targetCenter);
      if (previousVoicing && previousVoicing.length > 0) {
        const minDistToPrev = Math.min(...previousVoicing.map((p) => Math.abs(c - p.midi)));
        cost = minDistToPrev * 0.7 + cost * 0.3;
      }
      if (cost < bestCost) {
        bestCost = cost;
        bestMidi = c;
      }
    }
    placed.push(bestMidi);
  }

  placed.sort((a, b) => a - b);

  // Deduplicate and keep strictly in [C3..G4]
  const finalMidis = Array.from(new Set(placed)).filter(
    (m) => m >= VOICING_MIN_MIDI && m <= VOICING_MAX_MIDI,
  );

  return finalMidis.map((midi) => ({
    midi,
    pitch: midiToPitch(midi, preferFlats),
  }));
}

export interface ParsedKeyCenter {
  tonic: string;
  chroma: number;
  isMinor: boolean;
}

export function parseKeyCenter(key?: string): ParsedKeyCenter | null {
  if (!key || !key.trim()) return null;
  const match = /^([A-Ga-g][#b]?)\s*(m|min|minor|maj|major)?$/i.exec(key.trim());
  if (!match) return null;
  const tonic = match[1][0].toUpperCase() + match[1].slice(1);
  const chroma = Note.chroma(tonic);
  if (chroma === undefined) return null;
  // "CM" is major: only the letter alone depends on its case
  const isMinor = /^(m|min|minor)$/.test(match[2] === 'M' ? 'maj' : (match[2] ?? '').toLowerCase());
  return { tonic, chroma, isMinor };
}

/** Whether a key is written with flats: a minor one has the signature of its relative major. */
export function keyPrefersFlats(key?: string): boolean {
  const tonic = /^[A-G][#b]?/i.exec(key?.trim() ?? '')?.[0];
  if (!tonic) return false;
  const major = parseKeyCenter(key)?.isMinor ? Note.transpose(tonic, '3m') : tonic;
  return major.toUpperCase() === 'F' || major.slice(1).includes('b');
}

/** Names a note with the accidentals of the key, or with the flats of a chord such as Eb7. */
export function midiToKeyPitch(midi: number, key?: string, chordRoot?: string): string {
  if (chordRoot?.includes('b')) return midiToPitch(midi, true);
  const center = parseKeyCenter(key);
  // The raised 7th of a minor key is a sharp even among flats: C# in D minor
  const isLeadingTone = center?.isMinor && (midi - center.chroma + 12) % 12 === 11;
  return midiToPitch(midi, !isLeadingTone && keyPrefersFlats(key));
}

export type ChordQualityKind =
  | 'maj7'
  | 'maj'
  | 'dom7'
  | 'min7'
  | 'min'
  | 'm7b5'
  | 'dim'
  | 'aug'
  | 'sus'
  /** Only the root and the 5th. */
  | 'power';

/** Reads the quality from the intervals, so that every way to write a chord gives the same one. */
export function classifyChordQuality(symbol: string): ChordQualityKind {
  const { intervals } = resolveChordOverRoot(symbol);
  const has = (...names: string[]) => names.some((name) => intervals.includes(name));

  if (has('3m')) {
    if (has('5d')) return has('7m') ? 'm7b5' : 'dim';
    return has('7m', '7M') ? 'min7' : 'min';
  }
  if (has('7M')) return 'maj7';
  if (!has('3M') && has('2M', '4P')) return 'sus';
  if (has('7m')) return 'dom7';
  if (has('5A')) return 'aug';
  return intervals.length === 0 || has('3M') ? 'maj' : 'power';
}

/** Whether a chord with a minor 3rd has the major 7th of the melodic minor. */
const isMinorMajor = (symbol: string) => {
  const { intervals } = resolveChordOverRoot(symbol);
  return intervals.includes('3m') && intervals.includes('7M');
};

const CHROMATIC_ROMAN_UPPER = ['I', 'bII', 'II', 'bIII', 'III', 'IV', '#IV', 'V', 'bVI', 'VI', 'bVII', 'VII'];
const MAJOR_DIATONIC_TARGETS: Record<number, string> = {
  0: 'I',
  2: 'ii',
  4: 'iii',
  5: 'IV',
  7: 'V',
  9: 'vi',
};
const MINOR_DIATONIC_TARGETS: Record<number, string> = {
  0: 'i',
  3: 'bIII',
  5: 'iv',
  7: 'v',
  8: 'bVI',
  10: 'bVII',
};

/** Borrowed or neighboring degrees that can receive their own dominant ("auxiliary dominant"). */
const MAJOR_BORROWED_TARGETS: Record<number, string> = { 1: 'bII', 3: 'bIII', 8: 'bVI', 10: 'bVII' };
const MINOR_BORROWED_TARGETS: Record<number, string> = { 1: 'bII' };

/** Diminished chords are named after where they go: "#I°" rises to II, "bIII°" falls to II. */
const RISING_ROMAN = ['I', '#I', 'II', '#II', 'III', 'IV', '#IV', 'V', '#V', 'VI', '#VI', 'VII'];
const FALLING_ROMAN = ['I', 'bII', 'II', 'bIII', 'III', 'IV', 'bV', 'V', 'bVI', 'VI', 'bVII', 'VII'];

/** A chord seen from the key center. */
interface KeyChord {
  symbol: string;
  /** Semitones from the tonic to the root and to the bass. */
  semitones: number;
  bass: number;
  kind: ChordQualityKind;
  /** A power chord: `kind` is then the quality its degree has in the key. */
  isPower: boolean;
}

/** Quality of the triad of a degree; borrowed degrees are major. */
const triadOfDegree = (semitones: number, { isMinor }: ParsedKeyCenter): ChordQualityKind =>
  (isMinor ? [0, 5, 7] : [2, 4, 9]).includes(semitones) ? 'min' : 'maj';

function placeInKey(symbol: string | undefined, center: ParsedKeyCenter): KeyChord | undefined {
  const chord = symbol ? resolveChord(symbol) : undefined;
  if (!symbol || !chord?.valid) return undefined;
  const fromTonic = (note: string) => ((Note.chroma(note) ?? 0) - center.chroma + 12) % 12;
  const semitones = fromTonic(chord.root);
  const slash = /\/([A-G][#b]?)$/.exec(symbol.trim());
  const kind = classifyChordQuality(symbol);
  const isPower = kind === 'power';
  return {
    symbol,
    semitones,
    bass: slash ? fromTonic(slash[1]) : semitones,
    kind: isPower ? triadOfDegree(semitones, center) : kind,
    isPower,
  };
}

const isDominantKind = (kind: ChordQualityKind) => kind === 'dom7' || kind === 'sus';
const isMinorKind = (kind: ChordQualityKind) =>
  kind === 'min' || kind === 'min7' || kind === 'm7b5';

function noteInKey(semitones: number, center: ParsedKeyCenter): string {
  const chroma = (center.chroma + semitones) % 12;
  const scale = Scale.get(`${center.tonic} ${center.isMinor ? 'minor' : 'major'}`).notes;
  return scale.find((note) => Note.chroma(note) === chroma) ?? FLAT_PITCH_CLASSES[chroma];
}

/** Name of the chord expected on a degree when the progression does not play it. */
function expectedChord(semitones: number, center: ParsedKeyCenter): string {
  const isMinor = (center.isMinor ? [0, 5] : [2, 4, 9]).includes(semitones);
  return `${noteInKey(semitones, center)}${isMinor ? 'm' : ''}`;
}

/** Diminished chords: dominant when they rise to a root, passing or auxiliary otherwise. */
function analyzeDiminished(
  chord: KeyChord,
  next: KeyChord | undefined,
  center: ParsedKeyCenter,
): HarmonicFunctionInfo | undefined {
  const { semitones } = chord;
  const isLeadingTone = semitones === 11;
  const step = next && (next.semitones - semitones + 12) % 12;
  const bassStep = next && (next.bass - semitones + 12) % 12;

  if (next && (step === 0 || bassStep === 0)) {
    return {
      roman: `${RISING_ROMAN[semitones]}°`,
      category: 'chromatic',
      label: 'Diminuto Auxiliar',
      description: `Mantém o baixo e retarda a chegada em ${next.symbol}, com o mínimo de movimento.`,
      resolvesTo: next.symbol,
    };
  }
  if (next && step === 1 && !isLeadingTone) {
    const dominant = noteInKey((semitones + 8) % 12, center);
    return {
      roman: `${RISING_ROMAN[semitones]}°`,
      category: 'secondary_dominant',
      label: 'Diminuto Ascendente',
      description: `Faz o papel de ${dominant}7(b9): sobe meio-tom e resolve em ${next.symbol}.`,
      resolvesTo: next.symbol,
    };
  }
  if (next && (bassStep === 1 || step === 11 || bassStep === 11) && step !== 1) {
    const rises = bassStep === 1;
    return {
      roman: `${(rises ? RISING_ROMAN : FALLING_ROMAN)[semitones]}°`,
      category: 'chromatic',
      label: rises ? 'Diminuto de Passagem' : 'Diminuto Descendente',
      description: `Liga os baixos por semitom até ${next.symbol}, sem função dominante.`,
      resolvesTo: next.symbol,
    };
  }
  if (isLeadingTone || (center.isMinor && semitones === 2)) return undefined;
  return {
    roman: `${RISING_ROMAN[semitones]}°`,
    category: 'chromatic',
    label: 'Diminuto',
    description: 'Acorde instável e simétrico: costuma resolver por semitom no acorde seguinte.',
  };
}

/** The II of a II–V aimed at a degree other than the tonic, and the chord it is aimed at. */
function findRelatedTwo(
  chord: KeyChord,
  next: KeyChord | undefined,
  afterNext: KeyChord | undefined,
  center: ParsedKeyCenter,
): { info: HarmonicFunctionInfo; isConfirmed: boolean; target: string } | undefined {
  if (!next || !isMinorKind(chord.kind) || !isDominantKind(next.kind)) return undefined;
  const step = (next.semitones - chord.semitones + 12) % 12;
  if (step !== 5 && step !== 11) return undefined;

  // The V7 is a 4th above the II and the subV7 a semitone below it; both aim at the same chord
  const target = (next.semitones + (step === 5 ? 5 : 11)) % 12;
  if (target === 0) return undefined;
  const isConfirmed = afterNext?.semitones === target;
  const diatonic = (center.isMinor ? MINOR_DIATONIC_TARGETS : MAJOR_DIATONIC_TARGETS)[target];
  if (!isConfirmed && (!diatonic || step === 11)) return undefined;

  const targetName = isConfirmed ? afterNext.symbol : expectedChord(target, center);
  const suffix = chord.kind === 'm7b5' ? 'm7b5' : chord.kind === 'min7' ? 'm7' : 'm';
  return {
    isConfirmed,
    target: targetName,
    info: {
      roman: `II${suffix}/${diatonic ?? CHROMATIC_ROMAN_UPPER[target]}`,
      category: 'subdominant',
      label: diatonic ? 'II Cadencial Secundário' : 'II Cadencial Auxiliar',
      description: `Forma um II–V com ${next.symbol} para preparar ${targetName}.`,
      resolvesTo: next.symbol,
    },
  };
}

/** Dominant chords other than the V7 of the key; undefined when the degree explains them better. */
function analyzeAppliedDominant(
  chord: KeyChord,
  next: KeyChord | undefined,
  afterNext: KeyChord | undefined,
  center: ParsedKeyCenter,
): HarmonicFunctionInfo | undefined {
  const { semitones, kind } = chord;
  const { isMinor } = center;
  const step = next && (next.semitones - semitones + 12) % 12;
  const diatonicTargets = isMinor ? MINOR_DIATONIC_TARGETS : MAJOR_DIATONIC_TARGETS;
  const nameTarget = (target: number) => diatonicTargets[target] ?? CHROMATIC_ROMAN_UPPER[target];

  // A triad only counts as a dominant when it is foreign to the key and really resolves
  const isTriad = kind === 'maj' && (isMinor ? [0, 2] : [2, 4, 9, 11]).includes(semitones);
  if (kind !== 'dom7' && !(isTriad && step === 5)) return undefined;

  // Substitutes fall a semitone
  if (semitones === 1 && kind === 'dom7' && step !== 5) {
    const isDeceptive = next && next.semitones !== 0 && afterNext?.semitones !== 0;
    return {
      roman: 'subV7',
      category: 'tritone_sub',
      label: isDeceptive ? 'Substituto Tritonal (Deceptivo)' : 'Substituto Tritonal',
      description: isDeceptive
        ? `Tem o mesmo trítono do V7 e pedia ${center.tonic}, mas segue para ${next.symbol}: resolução deceptiva.`
        : `Substitui o V7 compartilhando o mesmo trítono — resolve descendo meio-tom para ${center.tonic}.`,
      resolvesTo: next?.semitones === 0 ? next.symbol : isDeceptive ? undefined : center.tonic,
    };
  }
  if (next && step === 11 && semitones !== 0 && semitones !== 7) {
    const isChain = next.kind === 'dom7' && !diatonicTargets[next.semitones];
    if (diatonicTargets[next.semitones] || isChain) {
      return {
        roman: `subV7/${nameTarget(next.semitones)}`,
        category: 'tritone_sub',
        label: isChain ? 'Substituto Estendido' : 'Substituto Tritonal',
        description: `Aproximação cromática descendente (trítono) resolvendo em ${next.symbol}.`,
        resolvesTo: next.symbol,
      };
    }
  }

  const target = (semitones + 5) % 12;
  const roman = `${kind === 'dom7' ? 'V7' : 'V'}/${nameTarget(target)}`;
  const isBluesTonic = !isMinor && semitones === 0 && (!next || next.kind === 'dom7');

  if (next && step === 5 && target !== 0 && !isBluesTonic) {
    const isBorrowed = (isMinor ? MINOR_BORROWED_TARGETS : MAJOR_BORROWED_TARGETS)[target];
    const isMajorNext = next.kind === 'maj' || next.kind === 'maj7' || next.kind === 'dom7';
    if (next.kind === 'dom7' && target !== 7) {
      return {
        roman,
        category: 'secondary_dominant',
        label: 'Dominante Estendida',
        description: `Dominante que resolve em outra dominante (${next.symbol}), em cadeia de quartas até voltar ao tom.`,
        resolvesTo: next.symbol,
      };
    }
    if (diatonicTargets[target] || (isBorrowed && isMajorNext)) {
      return {
        roman,
        category: 'secondary_dominant',
        label: diatonicTargets[target] ? 'Dominante Secundária' : 'Dominante Auxiliar',
        description: diatonicTargets[target]
          ? `Cria tensão dominante direta preparando ${next.symbol} (${nameTarget(target)}).`
          : `Dominante de um acorde emprestado: prepara ${next.symbol} (${nameTarget(target)}).`,
        resolvesTo: next.symbol,
      };
    }
  }

  // From here on the chord does not resolve a 4th up
  if ((isMinor ? [0, 2] : [2, 4, 9, 11]).includes(semitones)) {
    const expected = expectedChord(target, center);
    const base = { roman, category: 'secondary_dominant', label: 'Dominante Secundária' } as const;
    if (!next) {
      return { ...base, description: `Dominante secundária que prepara o grau ${nameTarget(target)} do tom.` };
    }
    if (next.semitones !== 0 && afterNext?.semitones === target) {
      return {
        ...base,
        description: `Prepara ${afterNext.symbol} (${nameTarget(target)}), com ${next.symbol} interpolado antes da resolução.`,
        resolvesTo: afterNext.symbol,
      };
    }
    if (!isMinor && next.semitones === 0 && semitones === 2) {
      return {
        roman: 'II7',
        category: 'subdominant',
        label: 'Subdominante Alterada',
        description: `Não prepara o V: é a subdominante com a #4 do tom e volta direto para ${next.symbol}.`,
        resolvesTo: next.symbol,
      };
    }
    if (!isMinor && next.semitones === 0 && semitones === 11) {
      return {
        roman: 'VII7',
        category: 'chromatic',
        label: 'Dominante Especial (VII7)',
        description: `Em vez de preparar ${expected}, sobe meio-tom direto para ${next.symbol}.`,
        resolvesTo: next.symbol,
      };
    }
    return {
      ...base,
      label: 'Dominante Secundária (Deceptiva)',
      description: `Pedia ${expected}, mas segue para ${next.symbol}: resolução deceptiva, com efeito de surpresa.`,
    };
  }

  if (semitones === 8) {
    return {
      roman: 'bVI7',
      category: isMinor ? 'subdominant' : 'modal_interchange',
      label: 'Subdominante Menor Alterada',
      description: 'Tem estrutura de dominante, mas soa como subdominante menor: pode voltar direto à tônica.',
    };
  }
  return undefined;
}

/** The V of the key when it goes somewhere else; undefined when it resolves or stays. */
function analyzeDeceptiveFive(
  chord: KeyChord,
  next: KeyChord | undefined,
  afterNext: KeyChord | undefined,
  center: ParsedKeyCenter,
): HarmonicFunctionInfo | undefined {
  const isFive =
    chord.semitones === 7 && (isDominantKind(chord.kind) || ['maj', 'aug'].includes(chord.kind));
  if (!isFive || !next || next.semitones === 0 || next.semitones === 7) return undefined;

  // Still on its way: V7 subV7 I, V7 #V° VIm, a II–V vamp, or the V7 IV7 I7 of the blues
  const isDelayed = afterNext?.semitones === 0 && next.semitones === 1;
  const isBlues = next.semitones === 5 && next.kind === 'dom7';
  if (isDelayed || isBlues || next.kind === 'dim' || afterNext?.semitones === 7) return undefined;

  return {
    roman:
      chord.kind === 'dom7' ? 'V7' : chord.kind === 'sus' ? 'V7sus' : chord.isPower ? 'V5' : 'V',
    category: 'dominant',
    label: 'Dominante (Deceptiva)',
    description: `Pedia ${expectedChord(0, center)}, mas segue para ${next.symbol}: resolução deceptiva, com efeito de surpresa.`,
  };
}

/**
 * Analyzes a chord's harmonic role (Roman numeral, functional category, and concise Portuguese
 * educational description) relative to the song's key and, optionally, to the next two chords.
 */
export function analyzeChordFunction(
  symbol: string,
  key?: string,
  nextSymbol?: string,
  afterNextSymbol?: string,
): HarmonicFunctionInfo | undefined {
  const center = parseKeyCenter(key);
  if (!center) return undefined;
  let chord = placeInKey(symbol, center);
  if (!chord) return undefined;

  let next = placeInKey(nextSymbol, center);
  let afterNext = placeInKey(afterNextSymbol, center);
  // "G7/4 G7" is a single dominant: what matters is where it goes afterwards
  if (
    next?.semitones === chord.semitones &&
    isDominantKind(chord.kind) &&
    isDominantKind(next.kind)
  ) {
    if (chord.semitones !== 7 && next.kind === 'dom7') chord = { ...chord, kind: 'dom7' };
    next = afterNext;
    afterNext = undefined;
  }

  if (chord.kind === 'dim') {
    const diminished = analyzeDiminished(chord, next, center);
    if (diminished) return diminished;
  }
  const applied =
    analyzeAppliedDominant(chord, next, afterNext, center) ??
    analyzeDeceptiveFive(chord, next, afterNext, center);
  if (applied) return applied;

  const relatedTwo = findRelatedTwo(chord, next, afterNext, center);
  if (!relatedTwo) return analyzeDegree(chord, next, center);
  // Chords of the key keep their own degree and gain the second function
  const ownMinorDegrees = center.isMinor ? [0, 5, 7] : [2, 4, 9];
  const isOwnDegree =
    chord.kind === 'm7b5'
      ? center.isMinor && chord.semitones === 2
      : ownMinorDegrees.includes(chord.semitones);
  if (!isOwnDegree) return relatedTwo.info;
  const degree = analyzeDegree(chord, next, center);
  return relatedTwo.isConfirmed
    ? {
        ...degree,
        description: `${degree.description} Aqui também é o II cadencial de ${relatedTwo.target}.`,
      }
    : degree;
}

/** The next two chords of a looping progression, skipping repetitions of the same symbol. */
export function followingChords(symbols: readonly string[], index: number): string[] {
  const found: string[] = [];
  let current = symbols[index];
  for (let offset = 1; offset < symbols.length && found.length < 2; offset++) {
    const candidate = symbols[(index + offset) % symbols.length];
    if (candidate !== current) found.push((current = candidate));
  }
  // In a two-chord vamp the chord after the next one is the chord itself
  if (found.length === 1) found.push(symbols[index]);
  return found;
}

/**
 * Marks the chords that sound like a new tonic for a moment: foreign to the key, but reached by
 * their own II–V (or by their own V7, when borrowing from the parallel key does not explain them).
 */
export function findLocalTonics(symbols: readonly string[], key?: string): boolean[] {
  const center = parseKeyCenter(key);
  if (!center) return symbols.map(() => false);
  const scale = Scale.get(`${center.tonic} ${center.isMinor ? 'minor' : 'major'}`);
  const keyChromas = scale.notes.map((note) => Note.chroma(note));
  const chords = symbols.map((symbol) => placeInKey(symbol, center));
  const reversed = [...symbols].reverse();
  const isFourthUp = (from: KeyChord | undefined, to: KeyChord | undefined) =>
    from && to && (to.semitones - from.semitones + 12) % 12 === 5;

  const canBeTonic = (index: number): boolean => {
    const chord = chords[index];
    if (!chord || !['maj', 'maj7', 'min', 'min7'].includes(chord.kind)) return false;
    if (chord.semitones === 0 || (center.isMinor && chord.semitones === 7)) return false;
    // Already on its way to somewhere else, as a II or as a V
    const next = placeInKey(followingChords(symbols, index)[0], center);
    if (isFourthUp(chord, next) && (chord.kind === 'maj' || next?.kind === 'dom7')) return false;
    return resolveChord(chord.symbol).notes.some((note) => !keyChromas.includes(Note.chroma(note)));
  };
  const isPrepared = (index: number): boolean => {
    const chord = chords[index]!;
    const [previous, beforeIt] = followingChords(reversed, symbols.length - 1 - index).map((name) =>
      placeInKey(name, center),
    );
    if (previous?.kind !== 'dom7' || !isFourthUp(previous, chord)) return false;
    const hasTwo = beforeIt && isMinorKind(beforeIt.kind) && isFourthUp(beforeIt, previous);
    const isBorrowed = center.isMinor
      ? chord.semitones === 1
      : chord.kind.startsWith('maj')
        ? [1, 3, 8, 10].includes(chord.semitones)
        : [5, 7].includes(chord.semitones);
    return Boolean(hasTwo) || !isBorrowed;
  };

  const found = chords.map((_, index) => canBeTonic(index) && isPrepared(index));
  // The new tonic lasts while the root stays: "Bbm Bbm(maj7)"
  for (let index = 1; index < found.length; index++) {
    found[index] ||=
      found[index - 1] &&
      canBeTonic(index) &&
      chords[index]!.semitones === chords[index - 1]!.semitones;
  }
  return found;
}

/** Analyzes every chord of a progression, each one seen in its context. */
export function analyzeProgression(
  symbols: readonly string[],
  key?: string,
): Array<HarmonicFunctionInfo | undefined> {
  const localTonics = findLocalTonics(symbols, key);
  const center = parseKeyCenter(key);

  // The degree alone does not explain a V7 that prepares a passing tonic ("Db7 Gbmaj7" in C)
  const prepareLocalTonic = (index: number, info: HarmonicFunctionInfo): HarmonicFunctionInfo => {
    let target = (index + 1) % symbols.length;
    while (target !== index && symbols[target] === symbols[index]) {
      target = (target + 1) % symbols.length;
    }
    if (!center || !localTonics[target] || info.category === 'secondary_dominant') return info;
    const chord = placeInKey(symbols[index], center);
    const tonic = placeInKey(symbols[target], center);
    if (chord?.kind !== 'dom7' || !tonic || (tonic.semitones - chord.semitones + 12) % 12 !== 5) {
      return info;
    }
    return {
      roman: `V7/${CHROMATIC_ROMAN_UPPER[tonic.semitones]}`,
      category: 'secondary_dominant',
      label: 'Dominante Auxiliar',
      description: `Prepara ${tonic.symbol}, que soa como um novo centro por um momento.`,
      resolvesTo: tonic.symbol,
    };
  };

  return symbols.map((symbol, index) => {
    const [next, afterNext] = followingChords(symbols, index);
    const info = analyzeChordFunction(symbol, key, next, afterNext);
    if (!info) return info;
    if (!localTonics[index]) return prepareLocalTonic(index, info);
    return {
      roman: isMinorMajor(symbol) ? info.roman.replace(/m7$/, 'm(maj7)') : info.roman,
      category: 'tonic',
      label: 'Tônica Passageira',
      description: `Preparado pela própria dominante, ${symbol} soa como um novo centro por um momento.`,
    };
  });
}

/** Reads the chord from its degree alone; without a 3rd, as the triad the key has there. */
function analyzeDegree(
  chord: KeyChord,
  next: KeyChord | undefined,
  center: ParsedKeyCenter,
): HarmonicFunctionInfo {
  // The V has names of its own for a suspended dominant
  const isSuspended = chord.kind === 'sus' && chord.semitones !== 7;
  if (!isSuspended && !chord.isPower) return analyzeFullChord(chord, next, center);

  const kind = triadOfDegree(chord.semitones, center);
  const info = analyzeFullChord({ ...chord, kind }, next, center);
  const hasSeventh = resolveChordOverRoot(chord.symbol).intervals.includes('7m');
  const suffix = chord.isPower ? '5' : hasSeventh ? '7sus' : 'sus';
  return {
    ...info,
    roman: `${info.roman.replace(/m$/, '')}${suffix}`,
    description: `${info.description} ${
      chord.isPower ? 'Sem a 3ª, não soa maior nem menor.' : 'A 3ª está suspensa.'
    }`,
  };
}

function analyzeFullChord(
  { symbol, semitones, kind }: KeyChord,
  next: KeyChord | undefined,
  center: ParsedKeyCenter,
): HarmonicFunctionInfo {
  const nextSemi = next?.semitones;
  const isSeventh = kind === 'min7';

  if (semitones === 1 && (kind === 'maj' || kind === 'maj7')) {
    return {
      roman: kind === 'maj7' ? 'bIImaj7' : 'bII',
      category: 'modal_interchange',
      label: 'Subdominante Menor (Napolitano)',
      description: 'Emprestado do modo frígio: contém a 6ª menor do tom e desce para a tônica ou vai ao V7.',
    };
  }
  if (semitones === 6 && kind === 'm7b5') {
    return {
      roman: '#IVm7b5',
      category: 'subdominant',
      label: 'Subdominante Alterada',
      description: 'IV com a fundamental elevada — passa entre o IV e o V, ou desce para o IVm.',
    };
  }
  if (center.isMinor && semitones === 9 && kind === 'm7b5') {
    return {
      roman: 'VIm7b5',
      category: 'tonic',
      label: 'Tônica (Menor Melódica)',
      description: `Tem as mesmas notas de ${center.tonic}m6: prolonga a tônica com a 6ª maior no baixo.`,
    };
  }

  if (!center.isMinor) {
    // MAJOR KEY FUNCTIONAL ANALYSIS
    switch (semitones) {
      case 0:
        if (kind === 'dom7') {
          return {
            roman: 'I7',
            category: 'blues',
            label: 'Tônica Blues',
            description: 'Tônica com 7ª menor — centro tonal com sonoridade característica de Blues/Funk.',
          };
        }
        if (kind === 'min' || kind === 'min7') {
          return {
            roman: isSeventh ? 'Im7' : 'Im',
            category: 'modal_interchange',
            label: 'Empréstimo Modal',
            description: 'Tônica menor emprestada do tom homônimo menor — traz cor dramática.',
          };
        }
        return {
          roman: kind === 'maj7' ? 'Imaj7' : 'I',
          category: 'tonic',
          label: 'Tônica',
          description: `Centro tonal de ${center.tonic} maior — sensação de repouso e estabilidade.`,
        };

      case 2:
        if (kind === 'min' || kind === 'min7') {
          return {
            roman: kind === 'min7' ? 'IIm7' : 'IIm',
            category: 'subdominant',
            label: 'Subdominante',
            description: 'Preparação suave — forma a ponte clássica II–V para a dominante.',
            resolvesTo: nextSemi === 7 && next ? next.symbol : undefined,
          };
        }
        if (kind === 'm7b5') {
          return {
            roman: 'IIm7b5',
            category: 'modal_interchange',
            label: 'Subdominante (Empréstimo)',
            description: 'II meio-diminuto emprestado do modo menor — tensão melancólica rumo ao V7.',
          };
        }
        break;

      case 3:
        if (kind === 'maj' || kind === 'maj7') {
          return {
            roman: kind === 'maj7' ? 'bIIImaj7' : 'bIII',
            category: 'modal_interchange',
            label: 'Empréstimo Modal',
            description: 'Acorde emprestado do tom menor paralelo — abre contraste cromático.',
          };
        }
        break;

      case 4:
        if (kind === 'min' || kind === 'min7') {
          return {
            roman: kind === 'min7' ? 'IIIm7' : 'IIIm',
            category: 'tonic',
            label: 'Tônica (Anti-relativo)',
            description: 'Prolonga a estabilidade da tônica com cor suave; costuma ligar I → VI ou IV.',
          };
        }
        break;

      case 5:
        if (kind === 'dom7') {
          return {
            roman: 'IV7',
            category: 'blues',
            label: 'Subdominante Blues',
            description: 'IV grau dominante — movimento clássico de abertura no Blues e Funk.',
          };
        }
        if (kind === 'min' || kind === 'min7') {
          return {
            roman: kind === 'min7' ? 'IVm7' : 'IVm',
            category: 'modal_interchange',
            label: 'Subdominante Menor',
            description: 'Empréstimo modal do tom menor — resolução emotiva de volta à tônica.',
          };
        }
        if (kind === 'maj' || kind === 'maj7') {
          return {
            roman: kind === 'maj7' ? 'IVmaj7' : 'IV',
            category: 'subdominant',
            label: 'Subdominante',
            description: 'Afastamento principal da tônica — abre o movimento harmônico da frase.',
          };
        }
        break;

      case 7:
        if (kind === 'dom7' || kind === 'maj' || kind === 'sus' || kind === 'aug') {
          return {
            roman: kind === 'dom7' ? 'V7' : kind === 'sus' ? 'V7sus' : 'V',
            category: 'dominant',
            label: 'Dominante',
            description: `Tensão principal do tom — puxa fortemente a resolução para ${center.tonic}.`,
            resolvesTo: nextSemi === 0 && next ? next.symbol : center.tonic,
          };
        }
        if (kind === 'min' || kind === 'min7') {
          return {
            roman: kind === 'min7' ? 'Vm7' : 'Vm',
            category: 'modal_interchange',
            label: 'Empréstimo Modal (Mixolídio)',
            description: 'V menor emprestado do modo mixolídio/menor — prepara o IV ou cria cor modal.',
          };
        }
        break;

      case 8:
        if (kind === 'maj' || kind === 'maj7') {
          return {
            roman: kind === 'maj7' ? 'bVImaj7' : 'bVI',
            category: 'modal_interchange',
            label: 'Empréstimo Modal',
            description: 'Subdominante dramática emprestada do menor — típica de cadências épicas e Neo-Soul.',
          };
        }
        break;

      case 9:
        if (kind === 'min' || kind === 'min7') {
          return {
            roman: kind === 'min7' ? 'VIm7' : 'VIm',
            category: 'tonic',
            label: 'Tônica (Relativo Menor)',
            description: 'Relativo menor do tom — repouso melancólico ou ponte natural para o II/IV.',
          };
        }
        break;

      case 10:
        if (kind === 'maj' || kind === 'maj7' || kind === 'dom7') {
          return {
            roman: kind === 'dom7' ? 'bVII7' : kind === 'maj7' ? 'bVIImaj7' : 'bVII',
            category: 'modal_interchange',
            label: 'Empréstimo Modal (Backdoor)',
            description: 'Acorde mixolídio/menor — resolve suavemente na tônica (cadência backdoor / rock).',
          };
        }
        break;

      case 11:
        if (kind === 'm7b5' || kind === 'dim') {
          return {
            roman: kind === 'm7b5' ? 'VIIm7b5' : 'VII°',
            category: 'dominant',
            label: 'Dominante (Sensível)',
            description: `Contém o trítono do V7 — tensão da sensível puxando para ${center.tonic}.`,
            resolvesTo: center.tonic,
          };
        }
        break;
    }
  } else {
    // MINOR KEY FUNCTIONAL ANALYSIS
    switch (semitones) {
      case 0:
        if (kind === 'min' || kind === 'min7') {
          return {
            roman: isMinorMajor(symbol)
              ? 'Im(maj7)'
              : kind === 'min7'
                ? 'Im7'
                : resolveChordOverRoot(symbol).intervals.includes('6M')
                  ? 'Im6'
                  : 'Im',
            category: 'tonic',
            label: 'Tônica Menor',
            description: `Centro tonal de ${center.tonic} menor — repouso e referência do tom.`,
          };
        }
        if (kind === 'maj' || kind === 'maj7') {
          return {
            roman: kind === 'maj7' ? 'Imaj7' : 'I',
            category: 'modal_interchange',
            label: 'Terça de Picardia',
            description: 'Resolução luminosa em tônica maior dentro de um contexto menor.',
          };
        }
        break;

      case 2:
        if (kind === 'm7b5' || kind === 'dim') {
          return {
            roman: kind === 'm7b5' ? 'IIm7b5' : 'II°',
            category: 'subdominant',
            label: 'Subdominante Menor',
            description: 'Meio-diminuto — prepara a dominante V7 no II–V–I menor.',
            resolvesTo: nextSemi === 7 && next ? next.symbol : undefined,
          };
        }
        if (kind === 'min' || kind === 'min7') {
          return {
            roman: kind === 'min7' ? 'IIm7' : 'IIm',
            category: 'modal_interchange',
            label: 'Subdominante (Dórico)',
            description: 'II menor com 6ª maior (modo dórico) — muito usado em Funk, Jazz e MPB.',
          };
        }
        break;

      case 3:
        if (kind === 'maj' || kind === 'maj7') {
          return {
            roman: kind === 'maj7' ? 'bIIImaj7' : 'bIII',
            category: 'tonic',
            label: 'Tônica (Relativo Maior)',
            description: 'Relativo maior do tom menor — traz abertura e luminosidade estável.',
          };
        }
        break;

      case 5:
        if (kind === 'min' || kind === 'min7') {
          return {
            roman: kind === 'min7' ? 'IVm7' : 'IVm',
            category: 'subdominant',
            label: 'Subdominante Menor',
            description: 'Afastamento expressivo da tônica menor — prepara o V7 ou retorna ao Im.',
          };
        }
        if (kind === 'dom7' || kind === 'maj' || kind === 'maj7') {
          return {
            roman: kind === 'dom7' ? 'IV7' : 'IV',
            category: 'modal_interchange',
            label: 'Subdominante Dórica',
            description: 'IV maior/dominante característico do modo dórico — essencial em Funk e Fusion.',
          };
        }
        break;

      case 7:
        if (kind === 'dom7' || kind === 'maj' || kind === 'sus' || kind === 'aug') {
          return {
            roman: kind === 'dom7' ? 'V7' : kind === 'sus' ? 'V7sus' : 'V',
            category: 'dominant',
            label: 'Dominante (Menor Harmônica)',
            description: `Tensão forte com sensível — cria atração direta para resolver em ${center.tonic}m.`,
            resolvesTo: `${center.tonic}m`,
          };
        }
        if (kind === 'min' || kind === 'min7') {
          return {
            roman: kind === 'min7' ? 'Vm7' : 'Vm',
            category: 'dominant',
            label: 'Dominante Modal',
            description: 'V grau da menor natural — tensão mais suave e aberta que o V7.',
          };
        }
        break;

      case 8:
        if (kind === 'maj' || kind === 'maj7') {
          return {
            roman: kind === 'maj7' ? 'bVImaj7' : 'bVI',
            category: 'subdominant',
            label: 'Subdominante (bVI)',
            description: 'Cor dramática da escala menor — frequentemente desce para V7 ou bVII.',
          };
        }
        break;

      case 10:
        if (kind === 'dom7' || kind === 'maj' || kind === 'maj7') {
          return {
            roman: kind === 'dom7' ? 'bVII7' : 'bVII',
            category: 'subdominant',
            label: 'Subtônica (bVII)',
            description: 'Conduz para o relativo maior (bIII) ou resolve direto no Im com peso modal.',
          };
        }
        break;

      case 11:
        if (kind === 'dim' || kind === 'm7b5') {
          return {
            roman: kind === 'dim' ? 'VII°' : 'VIIm7b5',
            category: 'dominant',
            label: 'Dominante (Diminuto)',
            description: `Acorde da sensível — resolve com força meio-tom acima em ${center.tonic}m.`,
            resolvesTo: `${center.tonic}m`,
          };
        }
        break;
    }
  }

  // Fallback for chromatic / altered / passing chords
  const romanBase = CHROMATIC_ROMAN_UPPER[semitones];
  const suffixShort =
    kind === 'min7'
      ? 'm7'
      : kind === 'min'
        ? 'm'
        : kind === 'dom7'
          ? '7'
          : kind === 'maj7'
            ? 'maj7'
            : kind === 'm7b5'
              ? 'm7b5'
              : kind === 'dim'
                ? '°'
                : '';

  return {
    roman: `${romanBase}${suffixShort}`,
    category: 'chromatic',
    label: 'Passagem / Cromático',
    description: `Acorde fora do campo diatônico de ${center.tonic}${center.isMinor ? 'm' : ''} — usado como cor ou passagem harmônica.`,
  };
}

const SHARP_PITCH_CLASSES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const FLAT_PITCH_CLASSES = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'];

/**
 * Transposes a single chord symbol by `semitones` (preserving bass slash chord if present).
 */
export function transposeChordSymbol(
  symbol: string,
  semitones: number,
  preferFlats = false,
): string {
  const trimmed = symbol.trim();
  if (!trimmed || semitones % 12 === 0) return trimmed;

  const beatMatch = /^(.+?)(\(\d+(?:\.\d+)?\))$/.exec(trimmed);
  const core = beatMatch ? beatMatch[1] : trimmed;
  const beatSuffix = beatMatch ? beatMatch[2] : '';

  // Only a note name is a bass: the slash in "C7/9" or "C7(b9/b13)" belongs to the chord
  const slash = /^(.*)\/([A-G][#b]?)$/.exec(core);
  const [mainPart, bassPart] = slash ? [slash[1], slash[2]] : [core, undefined];
  const rootMatch = /^([A-G][#b]?)(.*)$/.exec(mainPart);
  if (!rootMatch) return trimmed;

  const rootChroma = Note.chroma(rootMatch[1]);
  if (rootChroma === undefined) return trimmed;

  const table = preferFlats ? FLAT_PITCH_CLASSES : SHARP_PITCH_CLASSES;
  const newRoot = table[((rootChroma + semitones) % 12 + 12) % 12];
  let result = `${newRoot}${rootMatch[2]}`;

  if (bassPart) {
    const bassChroma = Note.chroma(bassPart);
    if (bassChroma !== undefined) {
      const newBass = table[((bassChroma + semitones) % 12 + 12) % 12];
      result += `/${newBass}`;
    } else {
      result += `/${bassPart}`;
    }
  }

  return `${result}${beatSuffix}`;
}

/** Changes the chords of a chart, preserving barlines, `%`, and `[Section]` tags. */
function mapChords(
  progressionText: string,
  change: (chord: string, next: string | undefined) => string,
): string {
  const chunks = progressionText.split(/(\s+|\|+|\[[^\]]+\])/);
  const withoutBeats = (chunk: string) => chunk.replace(/\(\d+(?:\.\d+)?\)$/, '');
  const isChord = (chunk: string) =>
    /^[A-G]/.test(chunk) && resolveChord(withoutBeats(chunk)).valid;
  return chunks
    .map((chunk, idx) => {
      if (!isChord(chunk)) return chunk;
      const next = chunks.slice(idx + 1).find(isChord);
      return change(chunk, next && withoutBeats(next));
    })
    .join('');
}

/** Intervals from the tonic; a degree outside the major scale is either raised or lowered. */
const DEGREE_INTERVALS: ReadonlyArray<readonly [raised: string, lowered?: string]> = [
  ['1P'],
  ['1A', '2m'],
  ['2M'],
  ['2A', '3m'],
  ['3M'],
  ['4P'],
  ['4A', '5d'],
  ['5P'],
  ['5A', '6m'],
  ['6M'],
  ['6A', '7m'],
  ['7M'],
];

const CHORD_TO_TRANSPOSE = /^([A-G][#b]?)(.*?)(?:\/([A-G][#b]?))?(\(\d+(?:\.\d+)?\))?$/;

/** A note at an interval, without names such as Cb, E# or F##. */
const nameAbove = (note: string, interval: string) =>
  Note.simplify(Note.transpose(note, interval));

/**
 * Takes a chord chart from a key to another (e.g. "Am" to "Dm"). Chords are spelled by their
 * degree: the subV7 is a bII in every key, as Db7 in C and Eb7 in D.
 */
export function transposeProgressionToKey(
  progressionText: string,
  fromKey: string,
  toKey: string,
): string {
  const from = parseKeyCenter(fromKey)?.tonic;
  const to = parseKeyCenter(toKey)?.tonic;
  if (!from || !to || from === to) return progressionText;
  const above = (low: string, high: string) =>
    ((Note.chroma(high) ?? 0) - (Note.chroma(low) ?? 0) + 12) % 12;

  const move = (note: string, isRaisedByDefault: boolean) => {
    const [raised, lowered] = DEGREE_INTERVALS[above(from, note)];
    if (!lowered) return nameAbove(to, raised);
    // As it was written, unless both names became the same: in Db, E is the #II and the bIII
    const isRaised = nameAbove(from, raised) === note;
    const isLowered = nameAbove(from, lowered) === note;
    return nameAbove(to, (isRaised === isLowered ? isRaisedByDefault : isRaised) ? raised : lowered);
  };

  return mapChords(progressionText, (symbol, next) => {
    const [, root, quality, bass, beats = ''] = CHORD_TO_TRANSPOSE.exec(symbol)!;
    const chord = resolveChord(`${root}${quality}`);
    // Diminished chords rise to the next one, except when it is a semitone below
    const falls = next !== undefined && above(resolveChord(next).root, root) === 1;
    const isDiminished = ['dim', 'm7b5'].includes(classifyChordQuality(chord.symbol));
    const newRoot = move(root, isDiminished && !falls);
    if (!bass) return `${newRoot}${quality}${beats}`;
    const tone = chord.intervals[chord.notes.findIndex((note) => above(note, bass) === 0)];
    return `${newRoot}${quality}/${tone ? nameAbove(newRoot, tone) : move(bass, false)}${beats}`;
  });
}

/**
 * Transposes an entire chord chart progression string (preserving barlines, `%`, and `[Section]` tags).
 */
export function transposeChordProgressionText(
  progressionText: string,
  semitones: number,
  preferFlats = false,
): string {
  if (semitones % 12 === 0) return progressionText;
  return progressionText
    .split(/\r?\n/)
    .map((line) =>
      line
        .split(/(\s+|\|+|\[[^\]]+\])/)
        .map((chunk) => {
          if (!chunk || /^\s+$/.test(chunk) || /^\|+$/.test(chunk) || /^\[[^\]]+\]$/.test(chunk) || chunk === '%' || chunk === '/') {
            return chunk;
          }
          const core = chunk.replace(/\(\d+(?:\.\d+)?\)$/, '');
          if (!resolveChord(core).valid) return chunk;
          return transposeChordSymbol(chunk, semitones, preferFlats);
        })
        .join(''),
    )
    .join('\n');
}
