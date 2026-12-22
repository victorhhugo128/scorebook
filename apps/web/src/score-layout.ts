import type { EpartDocument, ResolvedMeasure } from '@epart/core';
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
