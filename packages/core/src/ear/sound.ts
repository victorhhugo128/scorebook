import { Note } from 'tonal';
import { findPositionsForPitch, getInstrument, midiToPitch, suggestChordPositions } from '../instruments.js';
import type { InstrumentId, StringName } from '../types.js';
import {
  BEAT_PARTS,
  getEarChord,
  getEarHarmony,
  getEarRhythm,
  INTERVAL_NAMES,
  parseDegreeItem,
  parseIntervalItem,
  type EarMode,
} from './items.js';
import { phraseRange, RHYTHM_BEATS, type EarQuestion } from './question.js';

/** A note to be heard; times in seconds from the start. */
export interface EarNote {
  midi: number;
  start: number;
  duration: number;
  /** The click is not tuned: its number only says whether it is the first beat. */
  part: 'melody' | 'chord' | 'bass' | 'click';
}

/** The wood blocks of General MIDI. */
export const EAR_CLICK = { first: 76, other: 77 } as const;

/**
 * `focus` leaves only what matters most: the note without the cadence, the bass without the
 * chords, the measure without the count before it.
 */
export type EarPlayback = 'normal' | 'slow' | 'focus';

const NOTE_SEC = 0.75;
const CADENCE_SEC = 0.55;
const CHORD_SEC = 1.15;

/** The inversion that moves least from the previous chord, around middle C. */
function voiceChord(
  root: number,
  tones: readonly number[],
  previous: readonly number[] | null,
): number[] {
  const inversions = tones.map((_, first) => {
    const pitches = tones.map((_, i) => {
      const at = first + i;
      return root + tones[at % tones.length] + (at >= tones.length ? 12 : 0);
    });
    // The lowest note goes to the octave that starts at G3
    const shift = (((pitches[0] - 55) % 12) + 12) % 12;
    return pitches.map((p) => p - pitches[0] + 55 + shift);
  });
  const center = previous
    ? previous.reduce((sum, n) => sum + n, 0) / previous.length
    : 62;
  const distance = (notes: readonly number[]) =>
    Math.abs(notes.reduce((sum, n) => sum + n, 0) / notes.length - center);
  return inversions.reduce((best, notes) => (distance(notes) < distance(best) ? notes : best));
}

/** The root in the bass, from A1 to G#2. */
const bassNote = (root: number) => 33 + (((root - 33) % 12) + 12) % 12;

function playChords(
  chords: ReadonlyArray<{ root: number; tones: readonly number[] }>,
  start: number,
  seconds: number,
): EarNote[] {
  let previous: number[] | null = null;
  return chords.flatMap(({ root, tones }, i) => {
    const at = { start: start + i * seconds, duration: seconds * 0.94 };
    const voicing = voiceChord(root, tones, previous);
    previous = voicing;
    return [
      { midi: bassNote(root), part: 'bass' as const, ...at },
      ...voicing.map((midi) => ({ midi, part: 'chord' as const, ...at })),
    ];
  });
}

/** Fixes the key in the ear: I IV V I. */
function cadence(tonic: number, mode: EarMode, seconds: number): EarNote[] {
  const triad = mode === 'major' ? [0, 4, 7] : [0, 3, 7];
  const chords = [
    { root: tonic, tones: triad },
    { root: tonic + 5, tones: triad },
    { root: tonic + 7, tones: [0, 4, 7] },
    { root: tonic, tones: triad },
  ];
  return playChords(chords, 0, seconds);
}

const melody = (midis: readonly number[], start: number, seconds: number): EarNote[] =>
  midis.map((midi, i) => ({
    midi,
    start: start + i * seconds,
    // The last one rings a little longer
    duration: seconds * (i === midis.length - 1 ? 1.6 : 0.96),
    part: 'melody',
  }));

/** A click on each beat of a measure. */
const clicks = (start: number, beat: number): EarNote[] =>
  Array.from({ length: RHYTHM_BEATS }, (_, i) => ({
    midi: i === 0 ? EAR_CLICK.first : EAR_CLICK.other,
    start: start + i * beat,
    duration: 0.06,
    part: 'click',
  }));

/** The notes of each beat, one item after the other. */
function strikes(beats: readonly string[], midi: number, start: number, beat: number): EarNote[] {
  return beats.flatMap((id, i) => {
    let at = i * BEAT_PARTS;
    return getEarRhythm(id).figures.flatMap(({ parts, rest }): EarNote[] => {
      const from = at;
      at += parts;
      if (rest) return [];
      const seconds = (n: number) => (n / BEAT_PARTS) * beat;
      // Let go a little earlier, so that the next one is heard as a new note
      return [{ midi, start: start + seconds(from), duration: seconds(parts) * 0.8, part: 'melody' }];
    });
  });
}

/** Degrees up to the fourth sit above the tonic they lead to; the others, below the next one. */
const LEADS_DOWN = 5;

/**
 * The notes of an answer, right or wrong, from the first to the last one. Progressions have none,
 * as they are made of chords, and neither do rhythms, where the note does not matter.
 */
export function earAnswerNotes(question: EarQuestion, answer: readonly string[]): number[] {
  switch (question.skill) {
    case 'intervals': {
      const { semitones } = parseIntervalItem(answer[0]);
      return [question.root, question.root + (question.direction === 'down' ? -semitones : semitones)];
    }
    case 'degrees':
      return [question.tonic, question.tonic + parseDegreeItem(answer[0]).semitones];
    case 'chords':
      return getEarChord(answer[0]).tones.map((tone) => question.root + tone);
    case 'progressions':
    case 'rhythm':
      return [];
    case 'phrases':
      return [question.first, ...answer.map(Number)];
  }
}

/** What is heard for an answer: the question itself, when it is the right one. */
export function earSound(
  question: EarQuestion,
  answer: readonly string[] = question.answer,
  playback: EarPlayback = 'normal',
): EarNote[] {
  const pace = playback === 'slow' ? 1.7 : 1;
  const notes = earAnswerNotes(question, answer);
  const together = (seconds: number): EarNote[] =>
    notes.map((midi) => ({ midi, start: 0, duration: seconds, part: 'chord' }));

  switch (question.skill) {
    case 'intervals':
      // Slowly, the two notes come one after the other and then together
      if (question.direction !== 'both') return melody(notes, 0, NOTE_SEC * pace);
      if (playback !== 'slow') return together(2);
      return [
        ...melody(notes, 0, NOTE_SEC),
        ...together(2).map((n) => ({ ...n, start: NOTE_SEC * 2.6 })),
      ];
    case 'degrees': {
      const note = [notes[1]];
      if (playback === 'focus') return melody(note, 0, NOTE_SEC * 1.4);
      const seconds = CADENCE_SEC * pace;
      return [
        ...cadence(question.tonic, question.mode, seconds),
        ...melody(note, seconds * 4 + 0.35, NOTE_SEC * 1.4),
      ];
    }
    case 'chords':
      if (question.broken || playback === 'slow') {
        const seconds = question.broken && playback !== 'slow' ? 0.32 : 0.6;
        const end = notes.length * seconds + 1.4;
        // Each note keeps ringing until the whole chord is heard
        return notes.map((midi, i) => ({
          midi,
          start: i * seconds,
          duration: end - i * seconds,
          part: 'chord',
        }));
      }
      return together(2.2);
    case 'progressions': {
      const { tonic, mode } = question;
      const seconds = CHORD_SEC * pace;
      const home = { root: tonic, tones: mode === 'major' ? [0, 4, 7] : [0, 3, 7] };
      const chords = answer.map((id) => {
        const { root, tones } = getEarHarmony(id);
        return { root: tonic + root, tones };
      });
      // The tonic comes first, on its own, to tell the key
      const all = [
        ...playChords([home], 0, 1),
        ...playChords(chords, 1.6, seconds),
      ];
      return playback === 'focus' ? all.filter((n) => n.part === 'bass') : all;
    }
    case 'phrases':
      return melody(notes, 0, 0.6 * pace);
    case 'rhythm': {
      const beat = (60 / question.bpm) * (playback === 'slow' ? 1.5 : 1);
      const count = playback === 'focus' ? 0 : RHYTHM_BEATS * beat;
      return [
        ...(count > 0 ? clicks(0, beat) : []),
        ...clicks(count, beat),
        ...strikes(answer, question.midi, count, beat),
      ];
    }
  }
}

/** The note asked walking home through the scale, to hear where it wants to go. */
export function earResolution(question: EarQuestion): EarNote[] | null {
  if (question.skill !== 'degrees') return null;
  const { semitones } = parseDegreeItem(question.answer[0]);
  if (semitones === 0) return null;
  const scale = question.mode === 'major' ? [0, 2, 4, 5, 7, 9, 11, 12] : [0, 2, 3, 5, 7, 8, 10, 12];
  const path =
    semitones <= LEADS_DOWN
      ? [semitones, ...scale.filter((n) => n < semitones).reverse()]
      : [semitones, ...scale.filter((n) => n > semitones)];
  return melody(path.map((n) => question.tonic + n), 0, 0.5);
}

export function earSoundLength(notes: readonly EarNote[]): number {
  return Math.max(0, ...notes.map((n) => n.start + n.duration));
}

const ROOT_NAMES = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];

/**
 * How chords spell the tones that other questions name differently: a fifth is a fifth even when
 * altered, and the seventh of a diminished chord is not a sixth.
 */
const CHORD_TONES: Readonly<Record<number, string>> = { 6: '5d', 8: '5A', 9: '7d' };

/** Names of the notes of an answer, without octaves, spelled by their distance to the first. */
export function earNoteNames(question: EarQuestion, answer: readonly string[]): string[] {
  const notes = earAnswerNotes(question, answer);
  if (question.skill === 'phrases') {
    return notes.map((midi) => midiToPitch(midi, question.preferFlats).replace(/-?\d+$/, ''));
  }
  if (notes.length === 0) return [];
  const root = ROOT_NAMES[notes[0] % 12];
  return notes.map((midi) => {
    const semitones = midi - notes[0];
    const name =
      (question.skill === 'chords' && CHORD_TONES[semitones]) ||
      INTERVAL_NAMES[Math.abs(semitones)].tonal;
    const spelled = Note.transpose(root, semitones < 0 ? `-${name}` : name);
    // No double accidentals
    return /##|bb/.test(spelled) ? Note.simplify(spelled) : spelled;
  });
}

/** Chord symbols of an answer to a progression, in the key it was played in. */
export function earChordNames(question: EarQuestion, answer: readonly string[]): string[] {
  if (question.skill !== 'progressions') return [];
  const tonic = ROOT_NAMES[question.tonic % 12];
  return answer.map((id) => {
    const { root, tones } = getEarHarmony(id);
    // The tritone never is the root of these chords
    const name = Note.simplify(Note.transpose(tonic, INTERVAL_NAMES[root].tonal));
    const third = tones[1] === 3 ? (tones[2] === 6 ? 'dim' : 'm') : '';
    return `${name}${third}${tones.length > 3 ? '7' : ''}`;
  });
}

export interface PlacedNote {
  midi: number;
  /** Missing on keyboards. */
  position?: { string: StringName; fret: number };
}

/**
 * Where the notes of some answers are on the instrument. All of them move together by octaves to
 * where they can be played, except those of phrases, which were written for it.
 */
export function placeEarNotes(
  question: EarQuestion,
  answers: ReadonlyArray<readonly string[]>,
  instrument: InstrumentId,
): PlacedNote[][] {
  const all = answers.map((answer) => earAnswerNotes(question, answer));
  const profile = getInstrument(instrument);
  const { low, high } = phraseRange(instrument);
  const lowest = Math.min(...all.flat());
  const highest = Math.max(...all.flat());
  let shift = 0;
  if (question.skill !== 'phrases') {
    while (highest + shift > high) shift -= 12;
    while (lowest + shift < low) shift += 12;
  }
  if (profile.strings.length === 0) {
    return all.map((notes) => notes.map((midi) => ({ midi: midi + shift })));
  }
  // The first note leads: the others stay around it
  const anchor = Math.min(
    ...findPositionsForPitch(instrument, all[0][0] + shift)
      .map((p) => p.fret)
      .filter((fret) => fret > 0 && fret <= 12),
    12,
  );
  return all.map((notes) => {
    const chord =
      question.skill === 'chords'
        ? suggestChordPositions(instrument, notes.map((midi) => ({ midi: midi + shift })), anchor)
        : null;
    return notes.map((midi, i) => ({
      midi: midi + shift,
      position: chord?.[i] ?? nearestPosition(instrument, midi + shift, anchor),
    }));
  });
}

function nearestPosition(
  instrument: InstrumentId,
  midi: number,
  anchor: number,
): PlacedNote['position'] {
  const [best] = findPositionsForPitch(instrument, midi).sort(
    (a, b) => Math.abs(a.fret - anchor) - Math.abs(b.fret - anchor),
  );
  return best && { string: best.string, fret: best.fret };
}
