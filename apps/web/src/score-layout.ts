import { toTicks, type EpartDocument, type ResolvedMeasure, type ResolvedNoteEvent } from '@epart/core';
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
