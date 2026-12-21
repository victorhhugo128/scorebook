import { Chord, Interval, Note, Scale } from 'tonal';
import { midiToPitch, resolveInstrument } from './instruments.js';
import type {
  FretboardHighlight,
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

/**
 * Parses a measure's chord string such as:
 *   "Dm7"
 *   "Dm7(2) G7(2)"
 *   "Cmaj7 G7"
 */
export function parseChordSpecs(chordStr: string): ParsedChordSpec[] {
  const trimmed = chordStr.trim();
  if (!trimmed) return [];

  const parts = trimmed.split(/\s+/);
  return parts.map((part) => {
    const match = /^(.+?)\((\d+(?:\.\d+)?)\)$/.exec(part);
    if (match) {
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

/**
 * Normalizes common chord symbol aliases (e.g., "CΔ7" -> "Cmaj7", "F#ø" -> "F#m7b5").
 */
export function normalizeChordSymbol(symbol: string): string {
  return symbol
    .trim()
    .replace(/Δ/g, 'maj')
    .replace(/ø7?/g, 'm7b5')
    .replace(/°/g, 'dim');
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

/**
 * Infers a default scale for a chord symbol when the user/AI does not specify one explicitly.
 */
export function inferScaleForChord(symbol: string, key?: string): string | undefined {
  const resolved = resolveChord(symbol);
  if (!resolved.valid) return undefined;

  const normalized = normalizeChordSymbol(symbol);
  const suffix = normalized.slice(resolved.root.length);

  // If key is given and chord fits cleanly into the major scale of key, prefer diatonic mode
  if (key) {
    const majorKey = Scale.get(`${key.replace(/m$/, '')} major`);
    if (!majorKey.empty) {
      const rootChroma = Note.chroma(resolved.root);
      const scaleChromas = majorKey.notes.map((n) => Note.chroma(n));
      const modeIndex = scaleChromas.indexOf(rootChroma);
      const chordFitsKey = resolved.notes.every((n) => scaleChromas.includes(Note.chroma(n)));
      if (modeIndex >= 0 && chordFitsKey) {
        const modes = ['ionian', 'dorian', 'phrygian', 'lydian', 'mixolydian', 'aeolian', 'locrian'];
        return `${resolved.root} ${modes[modeIndex]}`;
      }
    }
  }

  if (/^(m7b5|min7b5)/.test(suffix)) return `${resolved.root} locrian`;
  if (/^(dim|o)/.test(suffix)) return `${resolved.root} diminished`;
  if (/^(m|min)(?!aj)/.test(suffix)) return `${resolved.root} dorian`;
  if (/^(maj|M)/.test(suffix)) return `${resolved.root} ionian`;
  if (/^(7|9|13)/.test(suffix)) return `${resolved.root} mixolydian`;
  return `${resolved.root} major`;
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

  const preferFlats =
    chord.root.includes('b') ||
    chord.notes.some((n) => n.includes('b')) ||
    scaleNotes.some((n) => n.includes('b'));

  const highlights: FretboardHighlight[] = [];

  for (const s of profile.strings) {
    for (let fret = 0; fret <= fretLimit; fret++) {
      const midi = s.openMidi + fret;
      const pitch = midiToPitch(midi, preferFlats);
      const pitchClass = Note.pitchClass(pitch);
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
          pitch,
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

  // Select up to 4 most important chord tones (prefer root, 3rd, 7th, 5th/extensions)
  const uniqueChromas: number[] = [];
  for (const note of chord.notes) {
    const chroma = Note.chroma(note);
    if (chroma !== undefined && !uniqueChromas.includes(chroma)) {
      uniqueChromas.push(chroma);
    }
  }
  const selectedChromas = uniqueChromas.slice(0, 4);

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
