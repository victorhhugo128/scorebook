import { Note } from 'tonal';
import type { FretPosition, InstrumentId, InstrumentProfile, StringName } from './types.js';

const SHARP_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'] as const;
const FLAT_NAMES = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'] as const;

export const INSTRUMENTS: Record<InstrumentId, InstrumentProfile> = {
  bass_5_beadg: {
    id: 'bass_5_beadg',
    name: '5-String Bass (BEADG)',
    strings: [
      { name: 'B', openPitch: 'B0', openMidi: 23 },
      { name: 'E', openPitch: 'E1', openMidi: 28 },
      { name: 'A', openPitch: 'A1', openMidi: 33 },
      { name: 'D', openPitch: 'D2', openMidi: 38 },
      { name: 'G', openPitch: 'G2', openMidi: 43 },
    ],
    frets: 24,
    clef: 'bass',
    displayOctaveShift: 1,
  },
  bass_4_eadg: {
    id: 'bass_4_eadg',
    name: '4-String Bass (EADG)',
    strings: [
      { name: 'E', openPitch: 'E1', openMidi: 28 },
      { name: 'A', openPitch: 'A1', openMidi: 33 },
      { name: 'D', openPitch: 'D2', openMidi: 38 },
      { name: 'G', openPitch: 'G2', openMidi: 43 },
    ],
    frets: 24,
    clef: 'bass',
    displayOctaveShift: 1,
  },
};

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
