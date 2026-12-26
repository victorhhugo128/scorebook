import { describe, expect, it } from 'vitest';
import { copyMeasures, previewCopy, reviewMarks, type MeasureCopy } from './note-edit.js';
import { validateEpartYaml } from './validator.js';

const song = (...measures: string[]) =>
  ['title: T', 'instrument: bass_4_eadg', 'measures:', ...measures.map((m) => `  - { ${m} }`), ''].join('\n');

function read(yaml: string) {
  const { document, errors } = validateEpartYaml(yaml);
  expect(errors).toEqual([]);
  return document!;
}

/** Counting from one: `[1, 5, 2]` takes two measures from the first to the fifth. */
const pairs = (from: number, to: number, count = 1): MeasureCopy[] =>
  Array.from({ length: count }, (_, i) => ({ from: from - 1 + i, to: to - 1 + i }));
const copy = (yaml: string, copies: MeasureCopy[]) => copyMeasures(yaml, read(yaml), copies);
const notesOf = (yaml: string) => read(yaml).measures.map((m) => m.notesRaw);
const marksOf = (yaml: string) => read(yaml).measures.map((m) => m.review);

describe('copying measures', () => {
  it('takes only the notes, and leaves the others as they were written', () => {
    const line = song(
      'section: "A", notes: "D2/4@A5 E2/4@A7[h] r/2"',
      'section: "B", chord: "G", notes: "G1/4@E3 G1/4@E3 r/2"',
      'section: "A", tip: "leve", notes: "D2/1@A5"',
    );
    const next = copy(line, pairs(1, 3));
    expect(notesOf(next)).toEqual([
      'D2/4@A5 E2/4@A7[h] r/2',
      'G1/4@E3 G1/4@E3 r/2',
      'D2/4@A5 E2@A7[h] r/2',
    ]);
    expect(read(next).measures[2]).toMatchObject({ section: 'A', tip: 'leve' });
  });

  it('keeps what is held inside the stretch', () => {
    const line = song('notes: "D2/1@A5_"', 'notes: "D2/2@A5 r"', 'notes: "r/1"', 'notes: "r/1"');
    expect(notesOf(copy(line, pairs(1, 3, 2))).slice(2)).toEqual(['D2/1@A5_', 'D2/2@A5 r']);
  });

  it('cuts at the end a note that the next measure does not go on with', () => {
    const line = song('notes: "D2/1@A5_"', 'notes: "D2/1@A5"', 'notes: "r/1"', 'notes: "E2/1@A7"');
    const next = copy(line, pairs(1, 3));
    expect(notesOf(next).slice(2)).toEqual(['D2/1@A5', 'E2/1@A7']);
    expect(reviewMarks(read(next))).toEqual([]);
  });

  it('goes on holding into the next measure, with the pitch of the copy', () => {
    const line = song('notes: "D2/1@A5_"', 'notes: "D2/1@A5"', 'notes: "E2/1@A7_"', 'notes: "E2/2@A7 r"');
    const next = copy(line, pairs(1, 3));
    expect(notesOf(next).slice(2)).toEqual(['D2/1@A5_', 'D2/2@A5 r']);
    expect(reviewMarks(read(next))).toEqual([]);
  });

  it('gives an attack, to be checked, to what is left without one', () => {
    // What was held out of the measure no longer comes from it
    const out = song('notes: "D2/2@A5 r"', 'notes: "E2/1@A7_"', 'notes: "E2/2@A7 r"');
    const first = copy(out, pairs(1, 2));
    expect(notesOf(first).slice(1)).toEqual(['D2/2@A5 r', 'E2/2@A7 r']);
    expect(marksOf(first)).toEqual([undefined, undefined, [0]]);

    // And what is held into the source has nothing to come from
    const into = song('notes: "D2/1@A5_"', 'notes: "D2/2@A5 r"', 'notes: "E2/1@A7"', 'notes: "r/1"');
    const second = copy(into, pairs(2, 4));
    expect(notesOf(second).slice(2)).toEqual(['E2/1@A7', 'D2/2@A5 r']);
    expect(marksOf(second)[3]).toEqual([0]);
  });

  it('holds the note before when it is the same one as in the source', () => {
    const line = song('notes: "D2/1@A5_"', 'notes: "D2/2@A5 r"', 'notes: "D2/1@A5"', 'notes: "D2/1@A5"');
    const next = copy(line, pairs(2, 4));
    expect(notesOf(next).slice(2)).toEqual(['D2/1@A5_', 'D2/2@A5 r']);
    expect(marksOf(next)[3]).toBeUndefined();
  });

  it('takes the marks along, but does not doubt what was already checked', () => {
    const line = song(
      'notes: "D2/2@A5 E2@A7", review: [2]',
      'notes: "D2/2@A5 E2@A7", review: [0, 2]',
      'notes: "D2/2@A5 E2@A7"',
      'notes: "D2/2@A5 F2@A8", review: [0]',
    );
    const next = copy(line, [...pairs(1, 2), ...pairs(1, 3), ...pairs(1, 4)]);
    expect(marksOf(next)).toEqual([[2], [2], undefined, [2]]);
  });

  it('tells beforehand what would change', () => {
    const line = song(
      'notes: "D2/2@A5 E2@A7"',
      'notes: "D2/2@A5 E2@A7"',
      'notes: "D2/2@A5 E2@A7", review: [0]',
      'notes: "D2/1@A5"',
    );
    const copies = [...pairs(1, 2), ...pairs(1, 3), ...pairs(1, 4)];
    expect(previewCopy(read(line), copies)).toEqual([
      { from: 0, to: 2, kind: 'marks', before: 'D2/2@A5 E2@A7', after: 'D2/2@A5 E2@A7' },
      { from: 0, to: 3, kind: 'notes', before: 'D2/1@A5', after: 'D2/2@A5 E2@A7' },
    ]);
    const next = copy(line, copies);
    expect(previewCopy(read(next), copies)).toEqual([]);
    expect(copy(next, copies)).toBe(next);
  });

  it('copies to a stretch right after the source, and to several at once', () => {
    const line = song('notes: "D2/2@A5 E2@A7_"', 'notes: "E2/2@A7 G1@E3"', 'notes: "r/1"', 'notes: "r/1"', 'notes: "r/1"', 'notes: "r/1"');
    const next = copy(line, [...pairs(1, 5, 2), ...pairs(1, 3, 2)]);
    const source = ['D2/2@A5 E2@A7_', 'E2/2@A7 G1@E3'];
    expect(notesOf(next)).toEqual([...source, ...source, ...source]);
  });

  it('refuses measures that are not there', () => {
    const line = song('notes: "D2/1@A5"', 'notes: "r/1"');
    expect(() => copy(line, pairs(1, 3))).toThrow('não existe mais');
  });
});
