import { Interval, Note } from 'tonal';
import { resolveChordOverRoot, selectVoicingTones } from './harmony.js';
import { midiToPitch } from './instruments.js';
import type { ChordPosition, VoicingNote } from './types.js';

/** What can be at the bottom in each position; suspended chords have no 3rd, and a 6th is a 7th. */
const BOTTOM_TONES: Record<ChordPosition, RegExp[]> = {
  root: [/^1/],
  first: [/^3/, /^(2|4|11)/],
  second: [/^5/],
  third: [/^[67]/],
};

/** The middle of the comping, where the chords are kept around (A3), and its lowest note (A2). */
const CENTER_MIDI = 57;
const LOWEST_MIDI = 45;

function bottomTone(intervals: readonly string[], position: ChordPosition): string | undefined {
  for (const degree of BOTTOM_TONES[position]) {
    const found = intervals.find((interval) => degree.test(interval));
    if (found) return found;
  }
  return undefined;
}

/**
 * The notes of a chord from the one that gives the position its name up, always the same whatever
 * came before. A position the chord does not have, as the 3rd inversion of a triad, becomes the
 * root one. A written bass is left to the bass.
 */
export function voiceInPosition(symbol: string, position: ChordPosition): VoicingNote[] {
  const chord = resolveChordOverRoot(symbol);
  if (!chord.valid) return [];
  const bottom = bottomTone(chord.intervals, position) ?? '1P';
  const bottomSteps = Interval.semitones(bottom);

  // What was below the bottom goes up by octaves; tensions stay over the chord
  const steps = selectVoicingTones(symbol, bottom)
    .map(({ interval }) => {
      let above = Interval.semitones(interval) - bottomSteps;
      while (above < 0) above += 12;
      return above;
    })
    .sort((a, b) => a - b);

  const middle = steps.reduce((sum, step) => sum + step, 0) / steps.length;
  const chroma = ((Note.chroma(chord.root) ?? 0) + bottomSteps) % 12;
  let lowest = LOWEST_MIDI;
  for (let midi = LOWEST_MIDI; midi <= CENTER_MIDI + 6; midi++) {
    if (midi % 12 !== chroma) continue;
    const distance = Math.abs(midi + middle - CENTER_MIDI);
    if (lowest % 12 !== chroma || distance < Math.abs(lowest + middle - CENTER_MIDI)) lowest = midi;
  }

  const preferFlats = chord.notes.some((note) => note.includes('b'));
  return steps.map((step) => ({
    midi: lowest + step,
    pitch: midiToPitch(lowest + step, preferFlats),
  }));
}

export interface VoicingDescription {
  /** Null when the lowest note is a tension or a written bass that is not of the chord. */
  position: ChordPosition | null;
  hasRoot: boolean;
}

/** In which position the notes of a voicing are, by the lowest one. Null when there are none. */
export function describeVoicing(
  symbol: string,
  voicing: readonly VoicingNote[],
): VoicingDescription | null {
  const chord = resolveChordOverRoot(symbol);
  if (!chord.valid || voicing.length === 0) return null;
  const root = Note.chroma(chord.root) ?? 0;
  const lowest = Math.min(...voicing.map(({ midi }) => midi));
  const isAt = (midi: number, interval: string) =>
    (((midi - root - Interval.semitones(interval)) % 12) + 12) % 12 === 0;

  const position = (Object.keys(BOTTOM_TONES) as ChordPosition[]).find((name) => {
    const tone = bottomTone(chord.intervals, name);
    return tone !== undefined && isAt(lowest, tone);
  });
  return { position: position ?? null, hasRoot: voicing.some(({ midi }) => isAt(midi, '1P')) };
}
