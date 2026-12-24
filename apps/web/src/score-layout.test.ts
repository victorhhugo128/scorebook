import { describe, expect, it } from 'vitest';
import { validateEpartYaml, type EpartDocument } from '@epart/core';
import { findTriplets, layoutScoreRows, showsAsChart } from './score-layout';
import type { ScaffoldingSettings } from './types/studies';

const SHOW_ALL: ScaffoldingSettings = {
  showScore: true,
  showTab: true,
  showFretboard: true,
  showNoteNames: true,
  showDegrees: true,
  showFingering: true,
  showChordsAndTips: true,
  showHarmonicFunction: true,
};

function study(instrument: string, notes: string | null, count: number): EpartDocument {
  const measures = Array.from({ length: count }, () =>
    ['  - chord: "C"', ...(notes ? [`    notes: "${notes}"`] : [])].join('\n'),
  );
  const yaml = [
    'title: "Teste"',
    `mode: ${notes ? 'study' : 'backing'}`,
    `instrument: ${instrument}`,
    'key: C',
    'time: "4/4"',
    'tempo: { default: 80, min: 60, max: 100 }',
    'measures:',
    ...measures,
  ].join('\n');
  const { document, errors } = validateEpartYaml(yaml);
  expect(errors).toEqual([]);
  return document!;
}

const QUARTERS = 'C2/4 C2 C2 C2';
const SIXTEENTHS = `C2/16${' C2'.repeat(15)}`;

describe('score layout', () => {
  it('keeps every measure in order and fills the width', () => {
    const rows = layoutScoreRows(study('bass_4_eadg', QUARTERS, 6), 1000);
    expect(rows.map((row) => row.length)).toEqual([4, 2]);
    expect(rows.flat().map(({ measure }) => measure.number)).toEqual([1, 2, 3, 4, 5, 6]);
    for (const row of rows) {
      const total = row.reduce((sum, { width }) => sum + width, 0);
      expect(total).toBeLessThanOrEqual(1000);
      expect(total).toBeGreaterThan(1000 - row.length);
      expect(row[0].width).toBeGreaterThan(row[1].width);
    }
  });

  it('puts fewer measures in a row when they are busy or the width is small', () => {
    expect(layoutScoreRows(study('bass_4_eadg', SIXTEENTHS, 4), 1000)[0]).toHaveLength(2);
    expect(layoutScoreRows(study('bass_4_eadg', QUARTERS, 4), 480)[0]).toHaveLength(2);
  });

  it('shows a chart when there is no staff to draw', () => {
    const bass = study('bass_4_eadg', QUARTERS, 1);
    expect(showsAsChart(bass, SHOW_ALL)).toBe(false);
    expect(showsAsChart(bass, { ...SHOW_ALL, showScore: false })).toBe(false);
    expect(showsAsChart(bass, { ...SHOW_ALL, showScore: false, showTab: false })).toBe(true);
    expect(showsAsChart(study('bass_4_eadg', null, 1), SHOW_ALL)).toBe(true);
    // The piano has no tab to fall back to
    expect(showsAsChart(study('piano_88', 'C4/1', 1), { ...SHOW_ALL, showScore: false })).toBe(true);
  });
});

describe('findTriplets', () => {
  const groups = (notes: string) =>
    findTriplets(study('bass_4_eadg', notes, 1).measures[0].events);

  it('groups three equal notes, rests included', () => {
    expect(groups('C2/8t@A3 r C2@A3 C2/4t@A3 C2@A3 C2@A3 C2/4@A3')).toEqual([
      [0, 1, 2],
      [3, 4, 5],
    ]);
  });

  it('groups the uneven notes of a shuffle', () => {
    expect(groups('C2/4t@A3 C2/8t@A3 C2/8t@A3 C2/4t@A3 C2/2@A3')).toEqual([
      [0, 1],
      [2, 3],
    ]);
  });

  it('leaves incomplete groups alone', () => {
    expect(findTriplets(study('bass_4_eadg', 'C2/4@A3 C2@A3 C2/2@A3', 1).measures[0].events)).toEqual([]);
    const triplet = { denom: 8, dotted: false, triplet: true, beats: 1 / 3, raw: '/8t' } as const;
    expect(findTriplets([{ duration: triplet }, { duration: triplet }])).toEqual([]);
  });
});
