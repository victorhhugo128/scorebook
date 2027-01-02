import { describe, expect, it } from 'vitest';
import { validateEpartYaml, type EpartDocument } from '@epart/core';
import {
  beatLabel,
  chordIndexAt,
  cursorX,
  findTriplets,
  layoutScoreRows,
  rowScale,
  showsAsChart,
  tickAtX,
  xAtTick,
} from './score-layout';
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
  showChordDetails: true,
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

  const widths = (rows: ReturnType<typeof layoutScoreRows>) =>
    rows.map((row) => row.map(({ width }) => width));

  it('leaves the measures alone while their notes fit', () => {
    const doc = study('bass_4_eadg', QUARTERS, 6);
    const rows = layoutScoreRows(doc, 1000, (_, isFirst) => (isFirst ? 290 : 230));
    expect(rows).toEqual(layoutScoreRows(doc, 1000));
  });

  it('gives a measure the width it needs, and shares the rest', () => {
    const doc = study('bass_4_eadg', QUARTERS, 4);
    const needs = [0, 370, 0, 0];
    expect(widths(layoutScoreRows(doc, 1000, ({ index }) => needs[index]))).toEqual([
      [248, 370, 190, 190],
    ]);
  });

  it('puts fewer measures in the rows where they need more width', () => {
    const doc = study('bass_4_eadg', QUARTERS, 7);
    const needs = [600, 500, 300, 300, 300, 100, 100];
    const rows = layoutScoreRows(doc, 1000, ({ index }) => needs[index]);
    expect(rows.map((row) => row.map(({ measure }) => measure.number))).toEqual([
      [1],
      [2, 3],
      [4, 5, 6, 7],
    ]);
    for (const { measure, width } of rows.flat()) {
      expect(width).toBeGreaterThanOrEqual(needs[measure.index]);
    }
    for (const row of rows) expect(rowScale(row, 1000)).toBe(1);
  });

  it('shrinks a measure that does not fit by itself', () => {
    const doc = study('bass_4_eadg', QUARTERS, 2);
    const rows = layoutScoreRows(doc, 1000, ({ index }) => (index === 0 ? 1250 : 0));
    expect(widths(rows)).toEqual([[1250], [1000]]);
    expect(rows.map((row) => rowScale(row, 1000))).toEqual([0.8, 1]);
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

describe('places of a measure', () => {
  const points = [
    { tick: 0, x: 20 },
    { tick: 24, x: 60 },
    { tick: 96, x: 100 },
    { tick: 192, x: 200 },
  ];

  it('goes from pixels to ticks and back, between the notes', () => {
    expect(tickAtX(points, 40)).toBe(12);
    expect(tickAtX(points, 60)).toBe(24);
    expect(tickAtX(points, 150)).toBe(144);
    for (const tick of [0, 12, 24, 60, 144, 192]) {
      expect(tickAtX(points, xAtTick(points, tick))).toBeCloseTo(tick);
    }
  });

  it('stays inside the measure', () => {
    expect(tickAtX(points, -10)).toBe(0);
    expect(tickAtX(points, 500)).toBe(192);
    expect(xAtTick(points, 192)).toBe(200);
  });

  it('names the beats', () => {
    expect([0, 24, 84, 112, 64].map((tick) => beatLabel(tick, 1))).toEqual(['1', '1½', '2¾', '3⅓', '2⅓']);
    // In 6/8, each eighth is a beat
    expect(beatLabel(36, 0.5)).toBe('2½');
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

  it('does not take a dotted note for a whole group', () => {
    expect(groups('C2/8.t@A3 C2/16t@A3 C2/8t@A3 C2/4@A3 C2/2@A3')).toEqual([[0, 1, 2]]);
    expect(groups('C2/8t@A3 C2/8.t@A3 C2/16t@A3 C2/4@A3 C2/2@A3')).toEqual([[0, 1, 2]]);
    expect(groups('C2/8.t@A3 C2@A3 C2/4@A3 C2/2@A3')).toEqual([[0, 1]]);
  });

  it('marks the notes of a broken group too, and no plain ones', () => {
    expect(groups('C2/8t@A3 C2@A3 C2/4@A3 C2/8t@A3 r/2')).toEqual([[0, 1], [3]]);
    expect(groups('C2/4@A3 C2@A3 C2/2@A3')).toEqual([]);
  });
});

describe('what the music points at in a measure', () => {
  const drawn = { noteStartX: 50, noteEndX: 250, eventPositions: { right: 120, left: 90 } };
  const { measures } = study('piano_88', 'C3/1', 1);
  const now = {
    status: 'playing' as const,
    currentBeat: 1,
    activeEventId: null as string | null,
    activeLeftEvent: null as (typeof measures)[0]['events'][0] | null,
  };

  it('is the note being played, or the place of the beat when there is none', () => {
    expect(cursorX(now, drawn, 4)).toBe(100);
    expect(cursorX({ ...now, currentBeat: 9 }, drawn, 4)).toBe(250);
    // It waits on the note, instead of moving on every frame
    expect(cursorX({ ...now, activeEventId: 'right' }, drawn, 4)).toBe(120);
    expect(cursorX({ ...now, currentBeat: 3, activeEventId: 'right' }, drawn, 4)).toBe(120);
    expect(cursorX({ ...now, activeEventId: 'elsewhere' }, drawn, 4)).toBe(100);
    // With two hands, the one furthest ahead
    const activeLeftEvent = { ...measures[0].events[0], id: 'left' };
    expect(cursorX({ ...now, activeLeftEvent }, drawn, 4)).toBe(90);
    expect(cursorX({ ...now, activeEventId: 'right', activeLeftEvent }, drawn, 4)).toBe(120);
  });

  it('is only a note that was picked while the music is not playing', () => {
    expect(cursorX({ ...now, status: 'stopped' }, drawn, 4)).toBeNull();
    expect(cursorX({ ...now, status: 'paused', activeEventId: 'right' }, drawn, 4)).toBe(120);
  });

  it('is the chord of the beat', () => {
    const chords = [0, 2].map((startBeat) => ({
      ...measures[0].chords[0],
      startBeat,
      durationBeats: 2,
    }));
    expect([0, 1.9, 2, 3.9, 4].map((beat) => chordIndexAt(chords, beat))).toEqual([0, 0, 1, 1, -1]);
    expect(chordIndexAt([], 0)).toBe(-1);
  });
});
