import {
  TICKS_PER_QUARTER,
  toTicks,
  type ChordSegment,
  type EpartDocument,
  type ResolvedMeasure,
  type ResolvedNoteEvent,
} from '@epart/core';
import type { PlaybackSnapshot } from './audio/playback-snapshot';
import type { ScaffoldingSettings } from './types/studies';

export interface PlacedMeasure {
  measure: ResolvedMeasure;
  width: number;
}

/** Room for the clef, key and time signature, which only the first measure of a row carries. */
const ROW_START_BONUS = 58;
const MIN_MEASURE_WIDTH = 180;

/** Whether the music is shown as a chord chart instead of staves. */
export function showsAsChart(doc: EpartDocument, scaffolding: ScaffoldingSettings): boolean {
  const hasWrittenNotes = doc.measures.some((m) => m.events.length > 0);
  const showTab = scaffolding.showTab && doc.instrumentProfile.strings.length > 0;
  return !hasWrittenNotes || (!scaffolding.showScore && !showTab);
}

/** What three equal triplet notes add up to, from 32nds to half notes, in ticks. */
const TRIPLET_GROUPS = [12, 24, 48, 96, 192];

type Figure = Pick<ResolvedNoteEvent, 'duration'>;

/** Where the triplet that begins at an event ends; null when it is not complete. */
function endOfTriplet(events: readonly Figure[], from: number): number | null {
  let ticks = 0;
  for (let to = from; events[to]?.duration.triplet; to++) {
    ticks += toTicks(events[to].duration.beats);
    // A dotted one is as long as three shorter ones, but does not make a group by itself
    if (to > from && TRIPLET_GROUPS.includes(ticks)) return to + 1;
  }
  return null;
}

/**
 * The notes to write a "3" over, as event indices: groups of three equal notes or uneven ones, as in
 * a shuffle, and the triplet notes left out of them, which would read as plain ones.
 */
export function findTriplets(events: readonly Figure[]): number[][] {
  const groups: number[][] = [];
  let loose: number[] = [];
  const closeLoose = () => {
    if (loose.length > 0) groups.push(loose);
    loose = [];
  };
  let from = 0;
  while (from < events.length) {
    const to = endOfTriplet(events, from);
    if (to === null && events[from].duration.triplet) {
      loose.push(from++);
      continue;
    }
    closeLoose();
    if (to === null) {
      from++;
    } else {
      const start = from;
      groups.push(Array.from({ length: to - start }, (_, i) => start + i));
      from = to;
    }
  }
  closeLoose();
  return groups;
}

/** Where a place of a measure is drawn: ticks since the barline, and pixels. */
export interface PlacedTick {
  tick: number;
  x: number;
}

/** Reads a line drawn through some points, which go up on both axes. */
function follow(points: readonly PlacedTick[], from: 'tick' | 'x', value: number): number {
  const to = from === 'tick' ? 'x' : 'tick';
  if (points.length === 0) return 0;
  if (value <= points[0][from]) return points[0][to];
  for (let i = 1; i < points.length; i++) {
    const [a, b] = [points[i - 1], points[i]];
    if (value > b[from] || b[from] <= a[from]) continue;
    return a[to] + ((value - a[from]) / (b[from] - a[from])) * (b[to] - a[to]);
  }
  return points[points.length - 1][to];
}

/** The place of the measure under a pixel. Figures are not spaced by time, only between them. */
export const tickAtX = (points: readonly PlacedTick[], x: number) => follow(points, 'x', x);

/** Where a place of the measure would be drawn. */
export const xAtTick = (points: readonly PlacedTick[], tick: number) => follow(points, 'tick', tick);

/** Where the notes of a measure were drawn, in pixels. */
export interface DrawnNotes {
  noteStartX: number;
  noteEndX: number;
  /** By event id. */
  eventPositions: Readonly<Record<string, number>>;
}

/** Where the cursor goes in the measure being played; null when there is nothing to point at. */
export function cursorX(
  {
    status,
    currentBeat,
    activeEventId,
    activeLeftEvent,
  }: Pick<PlaybackSnapshot, 'status' | 'currentBeat' | 'activeEventId' | 'activeLeftEvent'>,
  { noteStartX, noteEndX, eventPositions }: DrawnNotes,
  measureBeats: number,
): number | null {
  if (status !== 'playing' && activeEventId === null) return null;
  // With two hands, the cursor follows the one that played last
  const activeX = [activeEventId, activeLeftEvent?.id].flatMap((id) =>
    id && eventPositions[id] !== undefined ? [eventPositions[id]] : [],
  );
  if (activeX.length > 0) return Math.max(...activeX);
  const totalBeats = measureBeats || 4;
  const beat = Math.max(0, Math.min(totalBeats, currentBeat));
  return noteStartX + (beat / totalBeats) * Math.max(20, noteEndX - noteStartX);
}

/** Which chord of a measure sounds at a beat; -1 when none does. */
export const chordIndexAt = (chords: readonly ChordSegment[], beat: number) =>
  chords.findIndex(
    ({ startBeat, durationBeats }) =>
      beat >= startBeat - 1e-4 && beat < startBeat + durationBeats - 1e-4,
  );

const FRACTIONS: Record<number, string> = {
  0: '',
  0.25: '¼',
  0.33: '⅓',
  0.5: '½',
  0.67: '⅔',
  0.75: '¾',
};

/** The beat of a place of the measure, as in "2½"; without the fraction when it has no sign. */
export function beatLabel(tick: number, beatUnitQuarter: number): string {
  const beats = tick / (beatUnitQuarter * TICKS_PER_QUARTER);
  const whole = Math.floor(beats);
  return `${whole + 1}${FRACTIONS[Number((beats - whole).toFixed(2))] ?? ''}`;
}

/** How wide a measure has to be for its notes to fit. */
export type WidthNeeded = (measure: ResolvedMeasure, isFirstInRow: boolean) => number;

/**
 * Splits the music in rows that fit the width; the busier the measures, the fewer per row. A
 * measure that does not fit even by itself makes a row wider than that: see `rowScale`.
 */
export function layoutScoreRows(
  doc: EpartDocument,
  availableWidth: number,
  widthNeeded: WidthNeeded = () => 0,
): PlacedMeasure[][] {
  const maxEvents = Math.max(
    4,
    ...doc.measures.map((m) => Math.max(m.events.length, m.leftEvents?.length ?? 0)),
  );
  const minWidth = maxEvents >= 12 ? 360 : maxEvents >= 8 ? 270 : 220;
  const perRow = Math.max(1, Math.min(4, Math.floor(availableWidth / minWidth)));

  const rows: PlacedMeasure[][] = [];
  for (let i = 0; i < doc.measures.length; i += rows[rows.length - 1].length) {
    let measures = doc.measures.slice(i, i + perRow);
    const needed = measures.map((measure, column) =>
      Math.max(MIN_MEASURE_WIDTH, widthNeeded(measure, column === 0)),
    );
    while (measures.length > 1 && sum(needed) > availableWidth) {
      measures = measures.slice(0, -1);
      needed.pop();
    }
    const widths = shareWidth(needed, availableWidth);
    rows.push(measures.map((measure, column) => ({ measure, width: widths[column] })));
  }
  return rows;
}

const sum = (values: readonly number[]) => values.reduce((total, value) => total + value, 0);

/** Gives the measures of a row the same room, except to the ones that need more than that. */
function shareWidth(needed: readonly number[], availableWidth: number): number[] {
  const bonus = needed.length > 1 ? ROW_START_BONUS : 0;
  const isBusy = needed.map(() => false);
  for (;;) {
    const taken = sum(needed.filter((_, column) => isBusy[column]));
    const others = isBusy.filter((busy) => !busy).length;
    const free = availableWidth - taken - (isBusy[0] ? 0 : bonus);
    const share = Math.floor(free / Math.max(1, others));
    const widths = needed.map((width, column) =>
      isBusy[column] ? width : column === 0 ? share + bonus : share,
    );
    const short = widths.findIndex((width, column) => width < needed[column]);
    if (short < 0) return widths;
    isBusy[short] = true;
  }
}

/** How much a row has to shrink to fit the width. */
export const rowScale = (row: readonly PlacedMeasure[], availableWidth: number): number =>
  Math.min(1, availableWidth / sum(row.map(({ width }) => width)));
