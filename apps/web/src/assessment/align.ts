import type { HeardNote } from './listener';
import { isHarmonic } from './pitch-profile';
import { MAX_TOGETHER, type ExpectedNote } from './score-notes';

/** What became of a note of the score; of two struck together, `partial` when one is missing. */
export type Verdict = 'right' | 'early' | 'late' | 'wrong' | 'partial' | 'missed';

export interface Judgement {
  note: ExpectedNote;
  /** Null when nothing was played for it. */
  heard: HeardNote | null;
  /** Null while it may still be played. */
  verdict: Verdict | null;
  /** How late it was played, in seconds; negative when early. */
  delay: number | null;
  /** The pitches that did not sound, of a `partial` one. */
  missing?: number[];
  /** Plucked, though the score has it coming out of the note before. It is no mistake. */
  struck?: boolean;
}

export interface Alignment {
  judgements: Judgement[];
  /** Notes played that are not in the score. */
  extras: HeardNote[];
}

export interface AlignOptions {
  /** How far from its time a note is still on time, in seconds. */
  tolerance: number;
  /** Until when the player was heard, for a take under way. */
  now?: number;
  /** While the music sounds. What is played too much before or after it is no mistake. */
  during?: { start: number; end: number };
}

/** Farther than this from its time, a note played was meant to be another one. */
export const REACH_SEC = 0.28;
/** Notes without an attack of their own have no exact beginning. */
const LEGATO_TOLERANCE = 1.6;
/** A hammer also makes a small noise; only a pluck makes the string this much louder, in dB. */
const STRUCK_RISE = 8;

// What each way of explaining the performance costs; the cheapest explanation wins
const MISSED = 1;
const EXTRA = 0.7;
const DOUBTFUL_EXTRA = 0.05;
const WRONG = 0.8;
const UNCLEAR = 0.45;
const PARTIAL = 0.25;
const FULL_REACH = 0.6;

interface PitchMatch {
  isRight: boolean;
  /** Written, but surely not in the sound. */
  missing: number[];
}

/** Compares notes struck together, of which the listener names one, or none. */
function matchTogether(midis: readonly number[], { midi, profile }: HeardNote): PitchMatch {
  const isNamed = midi !== null && midis.includes(midi);
  // Heard as one, they repeat at a pitch below them all, of which they are harmonics
  const isBlend = midi !== null && midis.every((m) => isHarmonic(midi, m));
  if (!profile) return { isRight: isNamed || isBlend, missing: [] };
  // What sounds is really another note, whose harmonics may be the ones that were written
  if (midi !== null && !isNamed && profile.hears(midi, midis)) return { isRight: false, missing: [] };

  const found = midis.map(
    (wanted) => wanted === midi || profile.hears(wanted, midis.filter((m) => m !== wanted)),
  );
  if (!found.includes(true) && !(isBlend && found.includes(null))) return { isRight: false, missing: [] };
  // The notes of a full chord hide one another, and only the lowest is sure to be told apart
  const checked = midis.length > MAX_TOGETHER ? [Math.min(...midis)] : midis;
  return { isRight: true, missing: checked.filter((m) => found[midis.indexOf(m)] === false) };
}

function matchPitch({ midis }: ExpectedNote, heard: HeardNote): PitchMatch {
  if (midis.length > 1) return matchTogether(midis, heard);
  return { isRight: midis.length === 0 || midis[0] === heard.midi, missing: [] };
}

function matchCost(note: ExpectedNote, heard: HeardNote): number {
  const distance = Math.abs(heard.time - note.time) / REACH_SEC;
  if (distance > 1) return Infinity;
  const { isRight, missing } = matchPitch(note, heard);
  if (heard.harmonic && !(note.linked && isRight)) return Infinity;
  const away = distance * FULL_REACH;
  if (isRight) return away + (missing.length > 0 ? PARTIAL : 0);
  return away + (heard.midi === null ? UNCLEAR : WRONG);
}

/** The finger that touches the string just before plucking it is heard as a much softer note. */
const TOUCH_SEC = 0.14;
const TOUCH_DB = 12;

const isTouch = (note: HeardNote, next: HeardNote | undefined) =>
  next !== undefined && next.time - note.time < TOUCH_SEC && next.level - note.level > TOUCH_DB;

/**
 * Tells which note of the score each note played stands for, keeping both in order: some of the
 * score may be missing and some of what was played may be extra. Both lists are sorted by time.
 */
export function align(
  expected: readonly ExpectedNote[],
  heard: readonly HeardNote[],
  { tolerance, now = Infinity, during }: AlignOptions,
): Alignment {
  // cost[i][j]: cheapest way to explain the first i notes of the score with the first j played.
  // Only the notes within reach can be paired, so each row covers just those, from `from[i]` on,
  // and beyond its end everything is extra.
  const isDoubtful = heard.map((note, j) => note.doubtful || isTouch(note, heard[j + 1]));
  const extraCost = (j: number) => (isDoubtful[j] ? DOUBTFUL_EXTRA : EXTRA);
  const extrasUntil = [0];
  heard.forEach((_, j) => extrasUntil.push(extrasUntil[j] + extraCost(j)));
  const from: number[] = [0];
  const cost: number[][] = [[0]];
  const at = (i: number, j: number): number => {
    const row = cost[i];
    const k = j - from[i];
    if (k < 0) return Infinity;
    if (k < row.length) return row[k];
    const last = from[i] + row.length - 1;
    return row[row.length - 1] + extrasUntil[j] - extrasUntil[last];
  };

  let first = 0;
  for (let i = 1; i <= expected.length; i++) {
    const note = expected[i - 1];
    while (first < heard.length && heard[first].time < note.time - REACH_SEC) first += 1;
    let last = first;
    while (last < heard.length && heard[last].time <= note.time + REACH_SEC) last += 1;
    from.push(first);
    const row: number[] = [];
    for (let j = first; j <= last; j++) {
      let best = at(i - 1, j) + MISSED;
      if (j > first) {
        best = Math.min(
          best,
          row[row.length - 1] + extraCost(j - 1),
          at(i - 1, j - 1) + matchCost(note, heard[j - 1]),
        );
      }
      row.push(best);
    }
    cost.push(row);
  }

  const judgements: Judgement[] = [];
  const extras: HeardNote[] = [];
  let j = heard.length;
  const same = (a: number, b: number) => Math.abs(a - b) < 1e-9;
  for (let i = expected.length; i > 0; i--) {
    const note = expected[i - 1];
    // Beyond the reach of this note, everything is extra
    for (;;) {
      const here = at(i, j);
      if (j > from[i]) {
        const pair = matchCost(note, heard[j - 1]);
        if (same(here, at(i - 1, j - 1) + pair)) {
          j -= 1;
          judgements.push(judge(note, heard[j], tolerance));
          break;
        }
        if (same(here, at(i, j - 1) + extraCost(j - 1))) {
          j -= 1;
          if (!isDoubtful[j]) extras.push(heard[j]);
          continue;
        }
      }
      const verdict = note.time + REACH_SEC > now ? null : 'missed';
      judgements.push({ note, heard: null, verdict, delay: null });
      break;
    }
  }
  while (j > 0) {
    j -= 1;
    if (!isDoubtful[j]) extras.push(heard[j]);
  }
  const isDuring = ({ time }: HeardNote) =>
    // One that lands on the beat after the end may come a little before it
    !during || (time >= during.start && time < during.end - tolerance);
  return { judgements: judgements.reverse(), extras: extras.reverse().filter(isDuring) };
}

function judge(note: ExpectedNote, heard: HeardNote, tolerance: number): Judgement {
  const delay = heard.time - note.time;
  const { isRight, missing } = matchPitch(note, heard);
  // An unclear pitch is given the benefit of the doubt
  if (!isRight && heard.midi !== null) return { note, heard, verdict: 'wrong', delay };
  if (missing.length > 0) return { note, heard, verdict: 'partial', delay, missing };
  const slack = note.legato || heard.kind === 'legato' ? tolerance * LEGATO_TOLERANCE : tolerance;
  const verdict = delay < -slack ? 'early' : delay > slack ? 'late' : 'right';
  const struck = note.linked && heard.kind === 'attack' && (heard.rise ?? 0) >= STRUCK_RISE;
  return { note, heard, verdict, delay, ...(struck ? { struck } : {}) };
}
