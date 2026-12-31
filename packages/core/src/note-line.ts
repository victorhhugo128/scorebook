import { eventTones } from './instruments.js';
import type {
  EpartDocument,
  Finger,
  ResolvedNoteEvent,
  ResolvedTone,
  Technique,
  TimeSignature,
} from './types.js';

/** Fine enough for every duration of the DSL, dotted 32nds and triplets included. */
export const TICKS_PER_QUARTER = 48;
export const SIXTEENTH = TICKS_PER_QUARTER / 4;

/** A note as it is heard: one attack, however many tied figures it takes to write it. */
export interface LineNote {
  /** Ticks since the beginning of the piece. */
  start: number;
  length: number;
  kind: 'note' | 'ghost';
  /** The first tone and, in chords, the others. Ghost notes have one, maybe without a pitch. */
  tones: Array<Pick<ResolvedTone, 'pitch' | 'midi' | 'position'> & { finger?: Finger }>;
  techniques: Technique[];
}

export const toTicks = (quarterBeats: number) => Math.round(quarterBeats * TICKS_PER_QUARTER);

export const measureTicks = (time: TimeSignature) => toTicks(time.quarterBeats);

const soundOf = (tones: LineNote['tones']) =>
  tones.map((t) => `${t.midi}@${t.position?.string}${t.position?.fret}`).join('+');

function tonesOf(event: ResolvedNoteEvent): LineNote['tones'] {
  const tones = event.kind === 'ghost' ? [event] : eventTones(event);
  return tones.map(({ pitch, midi, position, finger }) => ({ pitch, midi, position, finger }));
}

/** Reads the written notes as one line, joining the tied ones, also across barlines. */
export function readNoteLine(doc: EpartDocument): LineNote[] {
  const line: LineNote[] = [];
  const perMeasure = measureTicks(doc.time);
  let tied = false;
  for (const measure of doc.measures) {
    for (const event of measure.events) {
      if (event.kind === 'rest') {
        tied = false;
        continue;
      }
      const start = measure.index * perMeasure + toTicks(event.startBeat);
      const length = toTicks(event.durationBeats);
      const tones = tonesOf(event);
      const previous = line[line.length - 1];
      if (
        tied &&
        previous.start + previous.length === start &&
        soundOf(previous.tones) === soundOf(tones)
      ) {
        previous.length += length;
      } else {
        line.push({ start, length, kind: event.kind, tones, techniques: event.techniques });
      }
      // A dead note does not sound, so nothing holds it
      tied = event.tie && event.kind === 'note';
    }
  }
  return line;
}

const STRAIGHT: ReadonlyArray<readonly [ticks: number, figure: string]> = [
  [192, '1'],
  [144, '2.'],
  [96, '2'],
  [72, '4.'],
  [48, '4'],
  [36, '8.'],
  [24, '8'],
  [18, '16.'],
  [12, '16'],
  [9, '32.'],
  [6, '32'],
];
const TRIPLETS: typeof STRAIGHT = [
  [64, '2t'],
  [32, '4t'],
  [16, '8t'],
  [8, '16t'],
  [4, '32t'],
];

/** How hard to read a figure is at a place of the measure; plain figures cost one. */
function figureCost(at: number, length: number, time: TimeSignature): number {
  const compound = time.denominator === 8 && time.numerator % 3 === 0;
  const beat = toTicks(time.beatUnitQuarter) * (compound ? 3 : 1);
  const half = measureTicks(time) / 2;
  const end = at + length;
  let cost = 1;
  const offBeat = at % beat;
  if (offBeat !== 0 && end > at - offBeat + beat) {
    // The usual syncopation is easier to read than two tied notes
    cost += offBeat === beat / 2 && length === beat ? 0.4 : 1.6;
  }
  if (time.numerator === 4 && at > 0 && at < half && end > half) {
    cost += at === beat && length >= 2 * beat ? 0.4 : 0.8;
  }
  return cost;
}

/** Splits a duration in the figures that are easiest to read; null when no figures add up to it. */
export function splitInFigures(
  at: number,
  length: number,
  time: TimeSignature,
): Array<{ ticks: number; figure: string }> | null {
  const figures = at % 6 === 0 && length % 6 === 0 ? STRAIGHT : [...STRAIGHT, ...TRIPLETS];
  type Best = { cost: number; from: number; figure: string } | undefined;
  const best: Best[] = Array.from({ length: length + 1 });
  best[0] = { cost: 0, from: 0, figure: '' };
  for (let done = 0; done < length; done++) {
    const here = best[done];
    if (!here) continue;
    for (const [ticks, figure] of figures) {
      const next = done + ticks;
      if (next > length) continue;
      const cost = here.cost + figureCost(at + done, ticks, time);
      const known = best[next];
      if (!known || cost < known.cost - 1e-9) best[next] = { cost, from: done, figure };
    }
  }
  const out: Array<{ ticks: number; figure: string }> = [];
  for (let end = length; end > 0; ) {
    const step = best[end];
    if (!step) return null;
    out.unshift({ ticks: end - step.from, figure: step.figure });
    end = step.from;
  }
  return out;
}

/** The only figure of a dead note, as each one is another attack; what is left over is silence. */
function deadFigure(at: number, length: number, time: TimeSignature): ReturnType<typeof splitInFigures> {
  const whole = [...STRAIGHT, ...TRIPLETS].find(([ticks]) => ticks === length);
  if (whole) return [{ ticks: whole[0], figure: whole[1] }];
  return splitInFigures(at, length, time)?.slice(0, 1) ?? null;
}

/**
 * Writes one measure of the line in the DSL. Notes held from the previous measure, or into the
 * next one, are tied. Returns null when a duration has no figure.
 */
export function writeMeasureNotes(
  line: readonly LineNote[],
  measureIndex: number,
  time: TimeSignature,
): string | null {
  const size = measureTicks(time);
  const from = measureIndex * size;
  const to = from + size;
  const tokens: string[] = [];
  let lastFigure = '';
  let failed = false;

  /** Returns where what was written ends. */
  const write = (
    at: number,
    length: number,
    token: (figure: string, first: boolean, last: boolean) => string,
    split = splitInFigures,
  ): number => {
    const figures = split(at - from, length, time);
    if (!figures) {
      failed = true;
      return at + length;
    }
    figures.forEach(({ figure }, idx) => {
      // The DSL repeats the last duration when none is written
      const written = figure === lastFigure ? '' : `/${figure}`;
      lastFigure = figure;
      tokens.push(token(written, idx === 0, idx === figures.length - 1));
    });
    return figures.reduce((end, { ticks }) => end + ticks, at);
  };

  let cursor = from;
  for (const note of line) {
    const end = note.start + note.length;
    if (end <= from) continue;
    if (note.start >= to) break;
    const isDead = note.kind === 'ghost';
    if (isDead && note.start < from) continue;
    const start = Math.max(from, note.start);
    if (start > cursor) write(cursor, start - cursor, (figure) => `r${figure}`);

    const [first, ...others] = note.tones;
    const place = (tone: LineNote['tones'][number]) =>
      (tone.position ? `@${tone.position.string}${tone.position.fret}` : '') +
      (tone.finger === undefined ? '' : `:${tone.finger}`);
    const head = isDead ? 'x' : (first.pitch ?? '');
    const chord = others.map((tone) => `+${tone.pitch}${place(tone)}`).join('');
    const token = (figure: string, isFirst: boolean, isLast: boolean) => {
      const attack = isFirst && start === note.start;
      const techniques = attack ? note.techniques.map((t) => `[${t}]`).join('') : '';
      const held = !isLast || end > to;
      // A dead note cannot be held, and a tie on it would mean nothing
      const tie = held && !isDead ? '_' : '';
      return `${head}${figure}${place(first)}${chord}${techniques}${tie}`;
    };
    cursor = write(start, Math.min(end, to) - start, token, isDead ? deadFigure : splitInFigures);
  }
  if (cursor < to) write(cursor, to - cursor, (figure) => `r${figure}`);
  return failed ? null : tokens.join(' ');
}
