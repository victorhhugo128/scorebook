import { generateChordProgression } from '../importers/progression-generator.js';
import { getInstrument } from '../instruments.js';
import { pickRandom } from '../random.js';
import type { InstrumentId } from '../types.js';
import {
  clampEarLevel,
  earItemsAt,
  EAR_HARMONIES,
  EAR_STEPS,
  getEarChord,
  getEarHarmony,
  melodyMove,
  parseDegreeItem,
  parseIntervalItem,
  type EarMode,
  type EarSkill,
  type IntervalDirection,
} from './items.js';

interface BaseQuestion {
  /**
   * The right answer: ids of items, one for each thing asked. In phrases, the notes after the
   * first, as MIDI numbers.
   */
  answer: readonly string[];
  /** Ids to choose from; empty in phrases, which are answered with notes. */
  options: readonly string[];
}

export type EarQuestion = BaseQuestion &
  (
    | { skill: 'intervals'; direction: IntervalDirection; root: number }
    | { skill: 'degrees'; mode: EarMode; tonic: number }
    | { skill: 'chords'; root: number; broken: boolean }
    | { skill: 'progressions'; mode: EarMode; tonic: number }
    /** `first` is the note given to the player. */
    | { skill: 'phrases'; first: number; preferFlats: boolean }
    /** One item for each beat, all of them struck on the same note. */
    | { skill: 'rhythm'; midi: number; bpm: number }
  );

/** How chords are played. */
export type EarChordStyle = 'block' | 'broken' | 'random';

export interface EarQuestionOptions {
  skill: EarSkill;
  level: number;
  /** Item that has to be in the question. */
  item: string;
  rng: () => number;
  /** Where phrases are answered, so that they fit it. */
  instrument: InstrumentId;
  chordStyle?: EarChordStyle;
}

const between = (low: number, high: number, rng: () => number) =>
  low + Math.min(high - low, Math.floor(rng() * (high - low + 1)));

/** Notes sound around middle C, where small speakers still tell them apart. */
const LOWEST = 48;
const HIGHEST = 76;

/** Chords in each progression. */
export const PROGRESSION_LENGTH = 4;
const PROGRESSION_TRIES = 2500;

const HARMONY_BY_SYMBOL: Record<EarMode, ReadonlyMap<string, string>> = {
  major: new Map(EAR_HARMONIES.filter((h) => h.mode === 'major').map((h) => [h.symbol, h.id])),
  minor: new Map(EAR_HARMONIES.filter((h) => h.mode === 'minor').map((h) => [h.symbol, h.id])),
};

/** Chords that the generator only writes beyond the plain diatonic progressions. */
const BORROWED = new Set([
  'major:bVII',
  'major:iv',
  'major:V/V',
  'major:V/ii',
  'major:V/vi',
  'major:bVI',
]);

function drawProgression(item: string, items: readonly string[], rng: () => number): string[] {
  const { mode } = getEarHarmony(item);
  const known = new Set(items);
  const complexity = BORROWED.has(item) ? 'intermediate' : 'diatonic';
  for (let i = 0; i < PROGRESSION_TRIES; i++) {
    const { progression } = generateChordProgression({
      key: 'C',
      mode,
      bars: 4,
      complexity,
      seed: Math.floor(rng() * 2 ** 32),
    });
    const chords = progression
      .split('|')
      .map((bar) => HARMONY_BY_SYMBOL[mode].get(bar.trim()))
      .filter((id): id is string => id !== undefined && known.has(id));
    // Fewer means that a chord is not known yet, or that a measure had two
    if (chords.length !== PROGRESSION_LENGTH || !chords.includes(item)) continue;
    if (new Set(chords).size > 1) return chords;
  }
  // The tonic goes with anything
  const tonic = mode === 'major' ? 'major:I' : 'minor:i';
  const other = item === tonic ? (mode === 'major' ? 'major:V' : 'minor:V') : item;
  return [tonic, other, tonic, other];
}

/** Comfortable notes to answer with: the first twelve frets, away from the muddiest ones. */
export function phraseRange(instrument: InstrumentId): { low: number; high: number } {
  switch (getInstrument(instrument).family) {
    case 'bass':
      return { low: 33, high: 55 };
    case 'guitar':
      return { low: 45, high: 72 };
    case 'piano':
      return { low: 55, high: 79 };
  }
}

const PHRASE_SCALES: Record<EarMode, readonly number[]> = {
  major: [0, 2, 4, 5, 7, 9, 11],
  minor: [0, 2, 3, 5, 7, 8, 10],
};
/** Tonics whose major scale is written with flats: F, Bb, Eb, Ab and Db. */
const FLAT_TONICS = new Set([5, 10, 3, 8, 1]);
/** A phrase stays under one hand position. */
const PHRASE_SPAN = 12;

function drawPhrase(
  item: string,
  moves: readonly number[],
  length: number,
  { low, high }: { low: number; high: number },
  rng: () => number,
): { notes: number[]; preferFlats: boolean } {
  const target = Number(item);
  for (;;) {
    const mode: EarMode = rng() < 0.5 ? 'major' : 'minor';
    const tonic = between(0, 11, rng);
    const inScale = (midi: number) => PHRASE_SCALES[mode].includes((midi - tonic + 120) % 12);
    const targetAt = between(1, length - 1, rng);
    const notes = [between(low, high, rng)];
    while (notes.length < length && inScale(notes[notes.length - 1])) {
      const from = notes[notes.length - 1];
      const fits = (move: number) => {
        const all = [...notes, from + move];
        return (
          inScale(from + move) &&
          from + move >= low &&
          from + move <= high &&
          Math.max(...all) - Math.min(...all) <= PHRASE_SPAN
        );
      };
      const choices = (notes.length === targetAt ? [target] : moves).filter(fits);
      if (choices.length === 0) break;
      notes.push(from + pickRandom(choices, rng));
    }
    if (notes.length === length) {
      return { notes, preferFlats: FLAT_TONICS.has((tonic + (mode === 'minor' ? 3 : 0)) % 12) };
    }
  }
}

/** Beats in each measure of the rhythm exercise. */
export const RHYTHM_BEATS = 4;

/** Fills a measure around the item. At most one beat is silent, and they are never all the same. */
function drawRhythm(item: string, items: readonly string[], rng: () => number): string[] {
  const at = between(0, RHYTHM_BEATS - 1, rng);
  for (;;) {
    const beats = Array.from({ length: RHYTHM_BEATS }, (_, i) =>
      i === at ? item : pickRandom(items, rng),
    );
    if (beats.filter((id) => id === 'rest').length > 1) continue;
    if (new Set(beats).size > 1) return beats;
  }
}

/** Draws a question about the given item, using only what the level already brought in. */
export function createEarQuestion(options: EarQuestionOptions): EarQuestion {
  const { skill, item, rng } = options;
  const level = clampEarLevel(skill, options.level);
  const items = earItemsAt(skill, level);
  switch (skill) {
    case 'intervals': {
      const { direction, semitones } = parseIntervalItem(item);
      return {
        skill,
        direction,
        // In descending ones the first note is the higher one
        root:
          direction === 'down'
            ? between(LOWEST + semitones, HIGHEST, rng)
            : between(LOWEST, HIGHEST - semitones, rng),
        answer: [item],
        options: items
          .filter((id) => parseIntervalItem(id).direction === direction)
          .sort((a, b) => parseIntervalItem(a).semitones - parseIntervalItem(b).semitones),
      };
    }
    case 'degrees': {
      const { mode } = parseDegreeItem(item);
      return {
        skill,
        mode,
        tonic: between(55, 66, rng),
        answer: [item],
        options: items
          .filter((id) => parseDegreeItem(id).mode === mode)
          .sort((a, b) => parseDegreeItem(a).semitones - parseDegreeItem(b).semitones),
      };
    }
    case 'chords': {
      const { chordStyle = 'block' } = options;
      const { tones } = getEarChord(item);
      return {
        skill,
        root: between(LOWEST + 2, HIGHEST - tones[tones.length - 1], rng),
        broken: chordStyle === 'random' ? rng() < 0.5 : chordStyle === 'broken',
        answer: [item],
        options: items,
      };
    }
    case 'progressions': {
      const { mode } = getEarHarmony(item);
      const known = new Set(items);
      return {
        skill,
        mode,
        tonic: between(0, 11, rng),
        answer: drawProgression(item, items, rng),
        options: EAR_HARMONIES.filter((h) => h.mode === mode && known.has(h.id)).map((h) => h.id),
      };
    }
    case 'phrases': {
      const length = EAR_STEPS.phrases[level - 1].length ?? 2;
      const { notes, preferFlats } = drawPhrase(
        item,
        items.map(Number),
        length,
        phraseRange(options.instrument),
        rng,
      );
      return {
        skill,
        first: notes[0],
        preferFlats,
        answer: notes.slice(1).map(String),
        options: [],
      };
    }
    case 'rhythm':
      return {
        skill,
        midi: between(55, 67, rng),
        bpm: between(76, 92, rng),
        answer: drawRhythm(item, items, rng),
        options: items,
      };
  }
}

/** What became of one item of a question. */
export interface EarOutcome {
  item: string;
  right: boolean;
  /** What it was taken for, when wrong. */
  chosen?: string;
}

export interface EarGrade {
  right: boolean;
  outcomes: EarOutcome[];
  /** Whether each part of the answer was right. */
  marks: boolean[];
}

/** The melodic moves of a phrase, which are its items. */
function phraseMoves(first: number, notes: readonly string[]): string[] {
  return notes.map((note, i) => melodyMove(i === 0 ? first : Number(notes[i - 1]), Number(note)));
}

export function gradeEarAnswer(question: EarQuestion, given: readonly string[]): EarGrade {
  const { answer } = question;
  const marks = answer.map((id, i) => id === given[i]);
  const right = marks.every(Boolean) && given.length === answer.length;
  if (question.skill !== 'phrases') {
    return {
      right,
      marks,
      outcomes: answer.map((item, i) => ({
        item,
        right: marks[i],
        ...(marks[i] || given[i] === undefined ? {} : { chosen: given[i] }),
      })),
    };
  }
  const moves = phraseMoves(question.first, answer);
  const played = phraseMoves(question.first, given);
  // After a wrong note, the next ones say nothing about what was heard
  const heard = marks.indexOf(false);
  return {
    right,
    marks,
    outcomes: moves.slice(0, heard < 0 ? moves.length : heard + 1).map((item, i) => ({
      item,
      right: marks[i],
      ...(marks[i] || played[i] === undefined ? {} : { chosen: played[i] }),
    })),
  };
}
