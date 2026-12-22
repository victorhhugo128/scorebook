import { Note } from 'tonal';
import type {
  FretPosition,
  InstrumentId,
  InstrumentProfile,
  ResolvedNoteEvent,
  ResolvedTone,
  StringName,
  StringSpec,
} from './types.js';

const SHARP_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'] as const;
const FLAT_NAMES = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'] as const;

const GUITAR_STRINGS: readonly StringSpec[] = [
  { name: 'E', openPitch: 'E2', openMidi: 40 },
  { name: 'A', openPitch: 'A2', openMidi: 45 },
  { name: 'D', openPitch: 'D3', openMidi: 50 },
  { name: 'G', openPitch: 'G3', openMidi: 55 },
  { name: 'B', openPitch: 'B3', openMidi: 59 },
  { name: 'e', openPitch: 'E4', openMidi: 64 },
];

export const INSTRUMENTS: Record<InstrumentId, InstrumentProfile> = {
  bass_5_beadg: {
    id: 'bass_5_beadg',
    family: 'bass',
    name: '5-String Bass (BEADG)',
    label: 'Baixo 5 cordas',
    strings: [
      { name: 'B', openPitch: 'B0', openMidi: 23 },
      { name: 'E', openPitch: 'E1', openMidi: 28 },
      { name: 'A', openPitch: 'A1', openMidi: 33 },
      { name: 'D', openPitch: 'D2', openMidi: 38 },
      { name: 'G', openPitch: 'G2', openMidi: 43 },
    ],
    frets: 24,
    range: { low: 23, high: 67 },
    clef: 'bass',
    maxFinger: 4,
    displayOctaveShift: 1,
  },
  bass_4_eadg: {
    id: 'bass_4_eadg',
    family: 'bass',
    name: '4-String Bass (EADG)',
    label: 'Baixo 4 cordas',
    strings: [
      { name: 'E', openPitch: 'E1', openMidi: 28 },
      { name: 'A', openPitch: 'A1', openMidi: 33 },
      { name: 'D', openPitch: 'D2', openMidi: 38 },
      { name: 'G', openPitch: 'G2', openMidi: 43 },
    ],
    frets: 24,
    range: { low: 28, high: 67 },
    clef: 'bass',
    maxFinger: 4,
    displayOctaveShift: 1,
  },
  electric_guitar_6: {
    id: 'electric_guitar_6',
    family: 'guitar',
    name: 'Electric Guitar (EADGBe)',
    label: 'Guitarra',
    strings: GUITAR_STRINGS,
    frets: 22,
    range: { low: 40, high: 86 },
    clef: 'treble',
    maxFinger: 4,
    displayOctaveShift: 1,
  },
  acoustic_guitar_6: {
    id: 'acoustic_guitar_6',
    family: 'guitar',
    name: 'Acoustic Guitar (EADGBe)',
    label: 'Violão',
    strings: GUITAR_STRINGS,
    frets: 19,
    range: { low: 40, high: 83 },
    clef: 'treble',
    maxFinger: 4,
    displayOctaveShift: 1,
  },
  piano_88: {
    id: 'piano_88',
    family: 'piano',
    name: 'Piano (88 keys)',
    label: 'Piano',
    strings: [],
    frets: 0,
    range: { low: 21, high: 108 },
    clef: 'grand',
    maxFinger: 5,
    displayOctaveShift: 0,
  },
};

export const INSTRUMENT_LIST: readonly InstrumentProfile[] = Object.values(INSTRUMENTS);

/** All notes sounding in an event: its own and, for chords, the others. */
export function eventTones(event: ResolvedNoteEvent): ResolvedTone[] {
  return event.kind === 'note' ? [event, ...(event.chordNotes ?? [])] : [];
}

export function getInstrument(id: InstrumentId): InstrumentProfile {
  const profile = INSTRUMENTS[id];
  if (!profile) {
    throw new Error(`Unknown instrument profile: ${String(id)}`);
  }
  return profile;
}

export function resolveInstrument(inst: InstrumentId | InstrumentProfile): InstrumentProfile {
  return typeof inst === 'string' ? getInstrument(inst) : inst;
}

export function hasString(inst: InstrumentId | InstrumentProfile, stringName: string): stringName is StringName {
  const profile = resolveInstrument(inst);
  return profile.strings.some((s) => s.name === stringName);
}

/**
 * Converts a concert pitch string (e.g. "B0", "F#2", "Bb1") to MIDI note number.
 * Returns null if invalid.
 */
export function pitchToMidi(pitch: string): number | null {
  const midi = Note.midi(pitch);
  return typeof midi === 'number' && Number.isFinite(midi) ? midi : null;
}

/**
 * Converts a MIDI note number to a pitch string (e.g. 28 -> "E1").
 */
export function midiToPitch(midi: number, preferFlats = false): string {
  const rounded = Math.round(midi);
  const pc = ((rounded % 12) + 12) % 12;
  const octave = Math.floor(rounded / 12) - 1;
  const name = preferFlats ? FLAT_NAMES[pc] : SHARP_NAMES[pc];
  return `${name}${octave}`;
}

/**
 * Shifts a concert pitch by the instrument's visual octave shift (e.g. +1 octave for bass 8vb).
 */
export function toDisplayPitch(
  inst: InstrumentId | InstrumentProfile,
  pitch: string,
): string {
  const profile = resolveInstrument(inst);
  const match = /^([A-Ga-g][#b]{0,2})(-?\d+)$/.exec(pitch.trim());
  if (!match) {
    const midi = pitchToMidi(pitch);
    if (midi === null) return pitch;
    return midiToPitch(midi + profile.displayOctaveShift * 12, pitch.includes('b'));
  }
  const noteName = match[1][0].toUpperCase() + match[1].slice(1);
  const octave = Number.parseInt(match[2], 10) + profile.displayOctaveShift;
  return `${noteName}${octave}`;
}

/**
 * Returns the MIDI note number for a given instrument, string name, and fret.
 * Throws if string or fret is out of bounds.
 */
export function fretToMidi(
  inst: InstrumentId | InstrumentProfile,
  stringName: StringName,
  fret: number,
): number {
  const profile = resolveInstrument(inst);
  const spec = profile.strings.find((s) => s.name === stringName);
  if (!spec) {
    throw new Error(`String "${stringName}" does not exist on ${profile.id}`);
  }
  if (!Number.isInteger(fret) || fret < 0 || fret > profile.frets) {
    throw new Error(`Fret ${fret} is out of range (0-${profile.frets}) on ${profile.id}`);
  }
  return spec.openMidi + fret;
}

/**
 * Finds all valid fretboard positions for a concert pitch (or MIDI number) on the instrument.
 */
export function findPositionsForPitch(
  inst: InstrumentId | InstrumentProfile,
  pitchOrMidi: string | number,
): FretPosition[] {
  const profile = resolveInstrument(inst);
  const midi = typeof pitchOrMidi === 'number' ? pitchOrMidi : pitchToMidi(pitchOrMidi);
  if (midi === null) return [];

  const preferFlats = typeof pitchOrMidi === 'string' && pitchOrMidi.includes('b');
  const pitch = typeof pitchOrMidi === 'string' ? pitchOrMidi : midiToPitch(midi, preferFlats);

  const positions: FretPosition[] = [];
  for (const s of profile.strings) {
    const fret = midi - s.openMidi;
    if (fret >= 0 && fret <= profile.frets) {
      positions.push({
        string: s.name,
        fret,
        midi,
        pitch,
      });
    }
  }
  return positions;
}

/**
 * Suggests the most ergonomic fretboard position for a given pitch near `anchorFret`.
 * Prefers positions close to the anchor fret (within a 4-fret box) and avoids extreme upper frets when possible.
 */
export function suggestPosition(
  inst: InstrumentId | InstrumentProfile,
  pitchOrMidi: string | number,
  anchorFret = 5,
): FretPosition | null {
  const positions = findPositionsForPitch(inst, pitchOrMidi);
  if (positions.length === 0) return null;

  let best = positions[0];
  let bestScore = Number.POSITIVE_INFINITY;

  for (const pos of positions) {
    let score = Math.abs(pos.fret - anchorFret);
    // Slight preference for fretted notes in mid-neck when anchor > 2,
    // while keeping open strings viable when anchor is near open position.
    if (pos.fret === 0 && anchorFret <= 3) {
      score -= 0.5;
    } else if (pos.fret === 0 && anchorFret > 4) {
      score += 1.5;
    }
    // Discourage very high frets (> 15) unless anchor is also high
    if (pos.fret > 15 && anchorFret < 12) {
      score += (pos.fret - 15) * 0.8;
    }
    if (score < bestScore) {
      bestScore = score;
      best = pos;
    }
  }

  return best;
}

/**
 * Suggests an ergonomic left-hand finger (0..4) for a fret given a position anchor (1-finger-per-fret).
 */
export function suggestFinger(fret: number, anchorFret = 5): 0 | 1 | 2 | 3 | 4 {
  if (fret === 0) return 0;
  const offset = fret - Math.max(1, anchorFret);
  if (offset <= 0) return 1;
  if (offset === 1) return 2;
  if (offset === 2) return 3;
  return 4;
}

/**
 * Places a chord on the neck: one string per note, as compact and as close to `anchorFret` as
 * possible. Notes with a written position keep it. Returns null when it cannot be played.
 */
export function suggestChordPositions(
  inst: InstrumentId | InstrumentProfile,
  notes: ReadonlyArray<{ midi: number; position?: { string: StringName; fret: number } }>,
  anchorFret = 5,
): Array<{ string: StringName; fret: number }> | null {
  type Position = { string: StringName; fret: number };
  const options: Position[][] = notes.map(({ midi, position }) =>
    position ? [position] : findPositionsForPitch(inst, midi),
  );
  let best: Position[] | null = null;
  let bestScore = Number.POSITIVE_INFINITY;

  const place = (chosen: Position[]): void => {
    if (chosen.length === options.length) {
      const fretted = chosen.filter((p) => p.fret > 0).map((p) => p.fret);
      const low = Math.min(...fretted);
      const span = fretted.length > 0 ? Math.max(...fretted) - low : 0;
      const distance = fretted.length > 0 ? Math.abs(low - anchorFret) : 0;
      // A stretch beyond four frets is worse than any change of position
      const score = span + distance * 0.5 + Math.max(0, span - 3) * 20;
      if (score < bestScore) {
        bestScore = score;
        best = chosen;
      }
      return;
    }
    for (const option of options[chosen.length]) {
      if (!chosen.some((p) => p.string === option.string)) place([...chosen, option]);
    }
  };
  place([]);
  return best;
}
