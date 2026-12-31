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

/** Complete triplet groups, of three equal notes or uneven as in a shuffle, as event indices. */
export function findTriplets(
  events: ReadonlyArray<Pick<ResolvedNoteEvent, 'duration'>>,
): number[][] {
  const groups: number[][] = [];
  let from = 0;
  while (from < events.length) {
    let ticks = 0;
    let to = from;
    while (events[to]?.duration.triplet && !TRIPLET_GROUPS.includes(ticks)) {
      ticks += toTicks(events[to].duration.beats);
      to++;
    }
    if (TRIPLET_GROUPS.includes(ticks)) {
      groups.push(Array.from({ length: to - from }, (_, i) => from + i));
      from = to;
    } else {
      from++;
    }
  }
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

/** Splits the music in rows that fit the width; the busier the measures, the fewer per row. */
export function layoutScoreRows(doc: EpartDocument, availableWidth: number): PlacedMeasure[][] {
  const maxEvents = Math.max(
    4,
    ...doc.measures.map((m) => Math.max(m.events.length, m.leftEvents?.length ?? 0)),
  );
  const minWidth = maxEvents >= 12 ? 360 : maxEvents >= 8 ? 270 : 220;
  const perRow = Math.max(1, Math.min(4, Math.floor(availableWidth / minWidth)));

  const rows: PlacedMeasure[][] = [];
  for (let i = 0; i < doc.measures.length; i += perRow) {
    const measures = doc.measures.slice(i, i + perRow);
    const bonus = measures.length > 1 ? ROW_START_BONUS : 0;
    const width = Math.floor((availableWidth - bonus) / measures.length);
    rows.push(
      measures.map((measure, column) => ({
        measure,
        width: Math.max(MIN_MEASURE_WIDTH, column === 0 ? width + bonus : width),
      })),
    );
  }
  return rows;
}
