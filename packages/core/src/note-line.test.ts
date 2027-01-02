import { describe, expect, it } from 'vitest';
import {
  addNote,
  editNotes,
  moveNotes,
  nearestPlace,
  NoteEditError,
  pasteNotes,
  removeMeasures,
  restAt,
  reviewMarks,
  splitCount,
  type NoteEdit,
  type NoteStep,
} from './note-edit.js';
import { readNoteLine, SIXTEENTH, splitInFigures, writeMeasureNotes } from './note-line.js';
import { parseTimeSignature } from './parser.js';
import type { EpartDocument } from './types.js';
import { linkInto } from './techniques.js';
import { validateEpartYaml } from './validator.js';

const FOUR = parseTimeSignature('4/4')!;

function song(measures: string[], time = '4/4'): string {
  return [
    'title: T',
    'instrument: bass_4_eadg',
    `time: ${time}`,
    'tempo: { default: 100 }',
    'measures:',
    ...measures,
    '',
  ].join('\n');
}

function read(yaml: string): EpartDocument {
  const { document, errors } = validateEpartYaml(yaml);
  expect(errors).toEqual([]);
  return document!;
}

const notesOf = (yaml: string) => read(yaml).measures.map((m) => m.notesRaw);

describe('note line', () => {
  it('joins tied notes, also across the barline', () => {
    const doc = read(song(['  - notes: "D2/2@A5 E2/4@A7 F2/4@A8_"', '  - notes: "F2/8@A8 F2/8@A8 r/2."']));
    const line = readNoteLine(doc);
    expect(line.map((n) => [n.tones[0].pitch, n.start / 48, n.length / 48])).toEqual([
      ['D2', 0, 2],
      ['E2', 2, 1],
      ['F2', 3, 1.5],
      ['F2', 4.5, 0.5],
    ]);
  });

  it('writes back what it read, with the same rhythm', () => {
    const measures = [
      '  - notes: "D2/8@A5:1 F2@A8:4[h] x/16@A5 r/16 A2/8@D7 C3/4.@G5_ C3/8@G5"',
      '  - notes: "D2/8t@A5 E2@A7 F2@A8 G2/4t@D5 A2/8t@D7 r/2"',
      '  - notes: "E1/2.@E0[.] C2/4@A3+G2@D5"',
    ];
    const doc = read(song(measures));
    const line = readNoteLine(doc);
    const written = doc.measures.map((_, i) => `  - notes: "${writeMeasureNotes(line, i, doc.time)}"`);
    expect(readNoteLine(read(song(written)))).toEqual(line);
  });

  it('writes a dead note with a single attack, whatever its length', () => {
    for (const notes of [
      'D2/8.@A5 x/8@A5 D2/16@A5 E2/8@A7 r r/4.',
      'D2/8@A5 x/4.@A5 E2/2@A7',
      'D2/8@A5 x/8.@A5 r/16 r/8 E2/2@A7',
      'x/8@A5 x x_ x r/2',
    ]) {
      const doc = read(song([`  - notes: "${notes}"`]));
      const written = read(song([`  - notes: "${writeMeasureNotes(readNoteLine(doc), 0, doc.time)}"`]));
      const attacks = (from: EpartDocument) =>
        from.measures[0].events.filter((e) => e.kind !== 'rest').map((e) => [e.kind, e.startBeat]);
      expect(attacks(written)).toEqual(attacks(doc));
      expect(readNoteLine(written)).toEqual(readNoteLine(doc));
    }
  });

  it('prefers the figures that are easier to read', () => {
    const figures = (at: number, length: number, time = FOUR) =>
      splitInFigures(at * SIXTEENTH, length * SIXTEENTH, time)?.map((f) => f.figure);
    expect(figures(0, 16)).toEqual(['1']);
    expect(figures(2, 4)).toEqual(['4']);
    expect(figures(0, 6)).toEqual(['4.']);
    expect(figures(3, 5)).toEqual(['16', '4']);
    expect(figures(0, 5)).toEqual(['4', '16']);
    expect(figures(0, 12, parseTimeSignature('6/8')!)).toEqual(['2.']);
    expect(splitInFigures(0, 1, FOUR)).toBeNull();
  });
});

describe('note edits', () => {
  const base = song([
    '  - notes: "D2/8@A5 D2/16@A5 D2/16@A5 E2/4@A7 r/2"',
    '    review: [0.5, 1]',
    '  - section: "B"',
    '    tip: "fica"',
    '    notes: "G2/1@D5"',
  ]);
  const editAll = (yaml: string, beats: number[], change: NoteEdit) =>
    editNotes(yaml, read(yaml), beats.map((beat) => beat * 48), change);
  const edit = (yaml: string, beat: number, change: NoteEdit) => {
    const { yaml: changed, starts } = editAll(yaml, [beat], change);
    return { yaml: changed, start: starts[0] };
  };

  it('joins with the previous note and settles its doubt', () => {
    const { yaml, start } = edit(base, 0.5, { type: 'join' });
    expect(notesOf(yaml)[0]).toBe('D2/8.@A5 D2/16@A5 E2/4@A7 r/2');
    expect(start).toBe(0);
    expect(reviewMarks(read(yaml))).toEqual([48]);
  });

  it('holds a note over the barline, leaving the other fields alone', () => {
    const held = edit(base, 4, { type: 'join' }).yaml;
    expect(notesOf(held)).toEqual(['D2/8@A5 D2/16@A5 D2@A5 E2/2.@A7_', 'E2/1@A7']);
    const { section, tip } = read(held).measures[1];
    expect([section, tip]).toEqual(['B', 'fica']);
  });

  it('moves a whole note, leaving a rest instead of holding the one before', () => {
    const line = song([
      '  - { notes: "A1/2.@A0 D2/4@D0" }',
      '  - { notes: "D2/4@D0 r/8 D2/8@D0 E2/4@D2 r/4" }',
    ]);
    const later = edit(line, 4, { type: 'move', steps: 1 });
    expect(later.start).toBe(4.25 * 48);
    expect(notesOf(later.yaml)).toEqual([
      'A1/2.@A0 D2/4@D0',
      'r/16 D2/8.@D0_ D2/16@D0 r D2/8@D0 E2/4@D2 r',
    ]);
    const back = edit(later.yaml, 4.25, { type: 'move', steps: -1 }).yaml;
    expect(readNoteLine(read(back))).toEqual(readNoteLine(read(line)));

    // Over the barline and back in time, what is in the way gets shorter
    const earlier = readNoteLine(read(edit(line, 4, { type: 'move', steps: -1 }).yaml));
    expect(earlier.slice(1, 3).map((n) => [n.start / 48, n.length / 48])).toEqual([
      [3, 0.75],
      [3.75, 1],
    ]);
    const pushed = readNoteLine(read(edit(line, 5.5, { type: 'move', steps: 1 }).yaml));
    expect(pushed.slice(3).map((n) => [n.start / 48, n.length / 48])).toEqual([
      [5.75, 0.5],
      [6.25, 0.75],
    ]);
  });

  it('takes notes as far as the chosen step', () => {
    const line = song(['  - { notes: "D2/8@A5 r/8 r/2." }', '  - { notes: "E2/4@A7 r/2." }']);
    const startAfter = (by?: NoteStep) => edit(line, 0, { type: 'move', steps: 1, by }).start / 48;
    expect([startAfter(), startAfter('eighth'), startAfter('quarter')]).toEqual([0.25, 0.5, 1]);
    expect(notesOf(edit(line, 0, { type: 'end', steps: 1, by: 'quarter' }).yaml)[0]).toMatch(/^D2\/4\.@A5/);
    expect(notesOf(edit(line, 4, { type: 'start', steps: -1, by: 'eighth' }).yaml)[0]).toMatch(/E2\/8@A7_$/);
    expect(() => edit(line, 0, { type: 'end', steps: -1, by: 'eighth' })).toThrow('sem duração');
  });

  it('turns straight notes into triplets and back', () => {
    const eighths = song(['  - { notes: "D2/8@A5 E2/8@A7 r/2." }']);
    // Moved, the pair leaves a complete triplet; with only the attack moved, it is a shuffle
    const moved = edit(eighths, 0.5, { type: 'move', steps: 1, by: 'triplet' });
    expect(moved.start).toBe(32);
    expect(notesOf(moved.yaml)[0]).toBe('D2/8t@A5 r E2@A7 r/2.');
    const shuffle = edit(eighths, 0.5, { type: 'start', steps: 1, by: 'triplet' });
    expect(notesOf(shuffle.yaml)[0]).toBe('D2/4t@A5 E2/8t@A7 r/2.');
    const earlier = edit(eighths, 0.5, { type: 'move', steps: -1, by: 'triplet' });
    expect(notesOf(earlier.yaml)[0]).toBe('D2/8t@A5 E2@A7 r r/2.');

    const straight = edit(moved.yaml, 32 / 48, { type: 'move', steps: -1, by: 'eighth' });
    expect(readNoteLine(read(straight.yaml))[1]).toMatchObject({ start: 24, length: 24 });
  });

  it('never drops the note before the one that goes to triplets', () => {
    const near = song(['  - { notes: "D2/16@A5 E2/16@A7 F2/8@A8 r/2." }']);
    const later = edit(near, 0.25, { type: 'move', steps: 1, by: 'triplet' });
    expect(notesOf(later.yaml)[0]).toBe('D2/8t@A5 E2@A7 F2@A8 r/2.');
    const dragged = moveNotes(near, read(near), [12], 4, 'triplet');
    // The next note stays where it is
    expect(notesOf(dragged.yaml)[0]).toBe('D2/8t@A5 E2/16t@A7 F2/8@A8 r/2.');

    const apart = song(['  - { notes: "D2/16@A5 r/16 E2/8@A7 r/2.", review: [0] }']);
    const earlier = edit(apart, 0.5, { type: 'move', steps: -1, by: 'triplet' });
    expect(notesOf(earlier.yaml)[0]).toBe('D2/8t@A5 E2@A7 r r/2.');
    expect(reviewMarks(read(earlier.yaml))).toEqual([0]);

    // Whole beats away it may not land on the grid, and then the one before stays as it is
    const off = song(['  - { notes: "r/16 E2/16@A7 r/8 D2/32@A5 r r/16 r/8 r/2" }']);
    const beatLater = moveNotes(off, read(off), [12], 48, 'triplet');
    expect(notesOf(beatLater.yaml)[0]).toBe('r/4 D2/32@A5 r E2/16@A7 r/8 r/2');
  });

  it('starts the triplet grid over at each barline', () => {
    const line = song(['  - { notes: "r/2. D2/8@A5" }', '  - { notes: "E2/4@A7 r/2 r/8" }'], '7/8');
    // The last place of a 7/8 measure is half a triplet away from the barline
    expect(edit(line, 3.5, { type: 'start', steps: 1, by: 'triplet' }).start).toBe(168 + 16);
    expect(edit(line, 3.5, { type: 'start', steps: -1, by: 'triplet' }).start).toBe(160);
  });

  it('makes a note of each tied figure, also over the barline', () => {
    const tied = song([
      '  - { notes: "D2/2.@A5 E2/8@A7[S]_ E2@A7_" }',
      '  - { notes: "E2/4@A7 E2/2.@A7" }',
    ]);
    const { yaml, start } = edit(tied, 3, { type: 'untie' });
    expect(start).toBe(3 * 48);
    const notes = readNoteLine(read(yaml)).slice(1);
    expect(notes.map((n) => [n.start / 48, n.length / 48])).toEqual([
      [3, 0.5],
      [3.5, 0.5],
      [4, 1],
      [5, 3],
    ]);
    // Only the first one is attacked as before
    expect(notes.map((n) => n.techniques)).toEqual([['S'], [], [], []]);
    expect(notesOf(yaml).join()).not.toContain('_');
    expect(() => edit(base, 1, { type: 'untie' })).toThrow('ligadura');
  });

  it('takes the doubt of a note along when another one pushes it', () => {
    const pair = song(['  - { notes: "D2/4@A5 E2/4@A7 r/2", review: [1] }']);
    for (const push of [
      { type: 'end', steps: 1 },
      { type: 'length', ticks: 60 },
      { type: 'move', steps: 1 },
    ] satisfies NoteEdit[]) {
      const pushed = edit(pair, 0, push).yaml;
      expect(readNoteLine(read(pushed))[1].start).toBe(60);
      expect(reviewMarks(read(pushed))).toEqual([60]);
    }
    // Even when the one that pushes it, with a doubt of its own, takes its place
    const close = song(['  - { notes: "D2/8@A5 E2/2@A7 r/4.", review: [0, 0.5] }']);
    const after = edit(close, 0, { type: 'move', steps: 1, by: 'eighth' });
    expect(after.start).toBe(24);
    expect(reviewMarks(read(after.yaml))).toEqual([48]);
    // Across the barline it goes to the next measure
    const late = song(['  - { notes: "r/2 D2/4.@A5 E2/8@A7_", review: [3.5] }', '  - { notes: "E2/4@A7 r/2." }']);
    expect(read(edit(late, 2, { type: 'length', ticks: 96 }).yaml).measures.map((m) => m.review)).toEqual([
      undefined,
      [0],
    ]);
  });

  it('does not join two notes by a tie that held nothing', () => {
    const line = song([
      '  - { notes: "r/2. D2/4@A5_" }',
      '  - { notes: "E2/4@A7 r/2." }',
      '  - { notes: "D2/4@A5 r/2." }',
    ]);
    const once = edit(line, 4, { type: 'pitch', semitones: -1 }).yaml;
    const twice = edit(once, 4, { type: 'pitch', semitones: -1 }).yaml;
    expect(notesOf(twice)).toEqual(['r/2. D2/4@A5', 'D2/4@A5 r/2.', 'D2/4@A5 r/2.']);
    const closer = removeMeasures(line, read(line), [1]).yaml;
    expect(notesOf(closer)).toEqual(['r/2. D2/4@A5', 'D2/4@A5 r/2.']);
    // Far from what changes, it stays as it was written
    expect(notesOf(edit(line, 8, { type: 'pitch', semitones: 1 }).yaml)[0]).toBe('r/2. D2/4@A5_');
  });

  it('keeps the text of the measures it does not touch', () => {
    const { yaml } = edit(base, 0.5, { type: 'confirm' });
    expect(yaml).toContain('    tip: "fica"\n    notes: "G2/1@D5"');
    expect(notesOf(yaml)).toEqual(notesOf(base));
    expect(reviewMarks(read(yaml))).toEqual([48]);
  });

  it('leaves alone a measure whose notes are written the same after the change', () => {
    const line = song([
      '  - { notes: "D2/2.@A5 E2/4@A7_" }',
      '  - notes: "E2/2@A7 r/2" # kept',
      '    review: [0]',
    ]);
    const { yaml } = edit(line, 3, { type: 'untie' });
    expect(notesOf(yaml)[0]).toBe('D2/2.@A5 E2/4@A7');
    expect(yaml).toContain('  - notes: "E2/2@A7 r/2" # kept\n    review: [0]');
  });

  it('moves attacks and ends, taking from the neighbours', () => {
    expect(notesOf(edit(base, 1, { type: 'start', steps: 1 }).yaml)[0]).toBe(
      'D2/8@A5 D2/16@A5 D2@A5_ D2@A5 E2/8.@A7 r/2',
    );
    expect(notesOf(edit(base, 0, { type: 'end', steps: -1 }).yaml)[0]).toBe(
      'D2/16@A5 r D2@A5 D2@A5 E2/4@A7 r/2',
    );
    expect(notesOf(edit(base, 1, { type: 'end', steps: 1 }).yaml)[0]).toBe(
      'D2/8@A5 D2/16@A5 D2@A5 E2/4@A7_ E2/16@A7 r/8. r/4',
    );
  });

  it('moves a note by an octave, near where the hand is', () => {
    const base = song(['  - { notes: "G1/4@E3 D2@D0 D2/2@A5" }']);
    const up = edit(base, 0, { type: 'pitch', semitones: 12 }).yaml;
    expect(notesOf(up)[0]).toContain('G2/4@D5');
    expect(notesOf(edit(up, 0, { type: 'pitch', semitones: -12 }).yaml)[0]).toContain('G1/4@E3');
    expect(() => edit(base, 0, { type: 'pitch', semitones: -12 })).toThrow('não existe');
  });

  it('splits, removes and changes pitch and place', () => {
    expect(notesOf(edit(base, 1, { type: 'split' }).yaml)[0]).toContain('E2/8@A7 E2@A7');
    expect(notesOf(edit(base, 1, { type: 'remove' }).yaml)[0]).toBe('D2/8@A5 D2/16@A5 D2@A5 r/2.');
    expect(notesOf(edit(base, 1, { type: 'pitch', semitones: 1 }).yaml)[0]).toContain('F2/4@A8');
    expect(notesOf(edit(base, 1, { type: 'place', string: 'D', fret: 2 }).yaml)[0]).toContain('E2/4@D2');
  });

  it('splits a note in equal ones', () => {
    const line = song([
      '  - { notes: "D2/4.@A5:1[S] E2/16@A7 F2@A8 r/4 C#2/4@A4_", review: [0, 3] }',
      '  - { notes: "C#2/8@A4 G2/4@D5_ G2/16@D5 r/16 r/2" }',
    ]);
    const split = (beats: number[], by: NoteStep) => editAll(line, beats, { type: 'split', by });

    const eighths = split([0], 'eighth');
    expect(notesOf(eighths.yaml)[0]).toBe('D2/8@A5:1[S] D2@A5:1 D2@A5:1 E2/16@A7 F2@A8 r/4 C#2@A4_');
    expect(eighths.starts).toEqual([0, 24, 48]);
    expect(reviewMarks(read(eighths.yaml))).toEqual([144]);

    // Across the barline, and with what is left at the end
    expect(notesOf(split([3], 'eighth').yaml)).toEqual([
      'D2/4.@A5:1[S] E2/16@A7 F2@A8 r/4 C#2/8@A4 C#2@A4',
      'C#2/8@A4 G2/4@D5_ G2/16@D5 r/16 r/2',
    ]);
    const uneven = split([4.5], 'eighth');
    expect(readNoteLine(read(uneven.yaml)).slice(-3).map((n) => n.length)).toEqual([24, 24, 12]);
    expect(notesOf(split([4.5], 'quarter').yaml)[1]).toBe('C#2/8@A4 G2/4@D5 G2/16@D5 r r/2');

    // The short ones stay as they are, unless there is nothing else
    expect(split([0, 1.5], 'eighth').starts).toEqual([0, 24, 48, 72]);
    expect(() => split([1.5], 'eighth')).toThrow('não dá para dividir');
  });

  it('splits in triplets only what they fill', () => {
    const line = song(['  - { notes: "D2/4@A5 E2/8@A7 F2/4@A8 r/8 G2/4t@D5 A2/8t@D7" }']);
    const doc = read(line);
    const counts = (by: NoteStep) => readNoteLine(doc).map((note) => splitCount(doc, note, by));
    expect(counts('triplet')).toEqual([3, 1, 1, 2, 1]);
    expect(counts('sixteenth')).toEqual([4, 2, 4, 1, 1]);
    expect(notesOf(edit(line, 0, { type: 'split', by: 'triplet' }).yaml)[0]).toBe(
      'D2/8t@A5 D2@A5 D2@A5 E2/8@A7 F2@A8_ F2@A8 r G2/4t@D5 A2/8t@D7',
    );
  });

  it('sets how long notes are', () => {
    const line = song(['  - { notes: "D2/8@A5 E2@A7 F2/4@A8 r/2" }', '  - { notes: "G2/4@D5 r/2." }']);
    const set = (beats: number[], ticks: number) =>
      notesOf(editAll(line, beats, { type: 'length', ticks }).yaml);
    expect(set([1], 96)[0]).toBe('D2/8@A5 E2@A7 F2/2@A8 r/4');
    expect(set([1], 24)[0]).toBe('D2/8@A5 E2@A7 F2@A8 r r/2');
    // Longer, it takes from the next one, which still has to sound
    expect(set([0], 36)[0]).toBe('D2/8.@A5 E2/16@A7 F2/4@A8 r/2');
    expect(() => set([0], 48)).toThrow('sem duração');
    expect(() => set([4], 240)).toThrow('A música acaba aqui');
    expect(set([0, 0.5, 4], 12)).toEqual(['D2/16@A5 r E2@A7 r F2/4@A8 r/2', 'G2/16@D5 r/8. r/2.']);
    expect(set([1, 4], 48)).toEqual(notesOf(line));
    // The first would take the start of the second, which would end up shorter than asked
    expect(() => set([0, 0.5], 36)).toThrow('não cabem');
  });

  it('adds a note in place of a rest', () => {
    const line = song([
      '  - { notes: "r/4 D2/8@A5:1[S] r/8 r/2", review: [1] }',
      '  - { notes: "E2/8t@A7 r F2@A8 r/2." }',
    ]);
    const add = (beat: number, by: NoteStep = 'sixteenth') => {
      const { yaml, starts } = addNote(line, read(line), beat * 48, by);
      expect(starts).toEqual([beat * 48]);
      expect(reviewMarks(read(yaml))).toEqual([48]);
      return notesOf(yaml);
    };
    // Like the note before, without what only that one had
    expect(add(1.5)[0]).toBe('r/4 D2/8@A5:1[S] D2/16@A5 r r/2');
    // No longer than what is free
    expect(add(1.5, 'eighth')[0]).toBe('r/4 D2/8@A5:1[S] D2@A5 r/2');
    expect(add(0, 'quarter')[0]).toBe('D2/4@A5 D2/8@A5:1[S] r r/2');
    expect(add(2, 'quarter')[0]).toBe('r/4 D2/8@A5:1[S] r D2/4@A5 r');
    // A triplet stays complete, whatever the step
    expect(add(4 + 1 / 3)[1]).toBe('E2/8t@A7 E2@A7 F2@A8 r/2.');
    expect(() => add(1)).toThrow('pausa');

    const empty = song(['  - { notes: "r/1" }']);
    expect(notesOf(addNote(empty, read(empty), 0, 'quarter').yaml)).toEqual(['E1/4@E0 r/2.']);
  });

  it('takes a backing measure with nothing written for a whole rest', () => {
    const backing = song([
      '  - { notes: "D2/4@A5 r/2." }',
      '  - { chord: Am7 }',
    ]).replace('instrument:', 'mode: backing\ninstrument:');
    const doc = read(backing);
    expect(doc.measures[1].events).toEqual([]);
    expect(restAt(doc, 192)).toEqual({ start: 192, length: 192 });
    expect(restAt(doc, 240)).toBeUndefined();
    const { yaml, starts } = addNote(backing, doc, 192, 'quarter');
    expect(starts).toEqual([192]);
    expect(notesOf(yaml)).toEqual(['D2/4@A5 r/2.', 'D2/4@A5 r/2.']);
  });

  it('pastes notes over what is there, as far apart as they were', () => {
    const yaml = song([
      '  - { notes: "D2/8@A5:1[S] r E2/4@A7 r/2" }',
      '  - { notes: "G2/4@D5 G2@D5 A2/2@D7", review: [0, 1, 2] }',
      '  - { notes: "r/1" }',
    ]);
    const doc = read(yaml);
    const copied = readNoteLine(doc).slice(0, 2);
    const paste = (beat: number, notes = copied) => pasteNotes(yaml, doc, beat * 48, notes);

    const over = paste(4);
    expect(over.starts).toEqual([192, 240]);
    expect(notesOf(over.yaml)[1]).toBe('D2/8@A5:1[S] r E2/4@A7 A2/2@D7');
    expect(reviewMarks(read(over.yaml))).toEqual([288]);

    // On a rest, over a barline, and in any order
    const across = paste(7 + 1, [copied[1], copied[0]]);
    expect(notesOf(across.yaml)[2]).toBe('D2/8@A5:1[S] r E2/4@A7 r/2');
    const held = readNoteLine(read(paste(6).yaml)).slice(4);
    expect(held.map((n) => [n.start / 48, n.length / 48])).toEqual([
      [6, 0.5],
      [7, 1],
    ]);
    // A note that starts under the copies is gone, even if it was longer
    expect(notesOf(paste(5, [copied[0], { ...copied[1], start: 24 }]).yaml)[1]).toBe(
      'G2/4@D5 D2/8@A5:1[S] E2@A7_ E2@A7 r r/4',
    );
    expect(paste(0).yaml).toBe(yaml);
    expect(() => paste(11)).toThrow('acaba antes');
    expect(() => paste(4, [])).toThrow('copiada');
  });

  it('takes notes to any other place, without moving the others', () => {
    const line = song([
      '  - { notes: "D2/4@A5:1[S] E2/8@A7 F2@A8 r/2", review: [0, 1, 1.5] }',
      '  - { notes: "G2/4@D5_ G2/8@D5 A2@D7 r/2", review: [0] }',
    ]);
    const move = (beats: number[], by: number, step: NoteStep = 'sixteenth') =>
      moveNotes(line, read(line), beats.map((b) => b * 48), by * 48, step);

    // Past other notes, to a rest
    const far = move([0], 2.5);
    expect(far.starts).toEqual([120]);
    expect(notesOf(far.yaml)[0]).toBe('r/4 E2/8@A7 F2@A8 r D2/4@A5:1[S] r/8');
    // Only the note that was moved counts as checked
    expect(reviewMarks(read(far.yaml))).toEqual([48, 72, 192]);

    // It ends where the next one starts, and what was sounding ends where it starts
    expect(notesOf(move([0], 1.25).yaml)[0]).toBe('r/4 E2/16@A7 D2@A5:1[S] F2/8@A8 r/2');
    expect(notesOf(move([0], 4.5).yaml)[1]).toBe('G2/8@D5 D2/4@A5:1[S] A2/8@D7 r/2');
    // Into another measure and back
    expect(readNoteLine(read(moveNotes(far.yaml, read(far.yaml), [120], -120, 'sixteenth').yaml))).toEqual(
      readNoteLine(read(line)),
    );

    // Only a note at the very same place gives way, with its mark
    const over = move([0], 1);
    expect(notesOf(over.yaml)[0]).toBe('r/4 D2/8@A5:1[S] F2@A8 r/2');
    expect(reviewMarks(read(over.yaml))).toEqual([72, 192]);

    // Several keep their distance, also when one takes the place another left
    const both = move([1, 1.5], 0.5);
    expect(both.starts).toEqual([72, 96]);
    expect(notesOf(both.yaml)[0]).toBe('D2/4@A5:1[S] r/8 E2@A7 F2@A8 r r/4');

    expect(notesOf(move([5.5], 2.25).yaml)[1]).toBe('G2/4.@D5 r/8 r/4 r/8. A2/16@D7');
    expect(move([1], 0).yaml).toBe(line);
    expect(() => move([0], -1)).toThrow('começa depois');
    expect(() => move([5.5], 2.5)).toThrow('acaba antes');
    expect(() => move([0.5], 1)).toThrow('não existe mais');
  });

  it('takes notes to triplets and out of them', () => {
    const line = song(['  - { notes: "D2/8t@A5 E2@A7 F2@A8 G2/8@D5 r r/2" }']);
    const move = (beats: number[], ticks: number, by: NoteStep) =>
      notesOf(moveNotes(line, read(line), beats.map((b) => Math.round(b * 48)), ticks, by).yaml)[0];
    expect(move([1], 64, 'triplet')).toBe('D2/8t@A5 E2@A7 F2@A8 r/2t G2/8t@D5 r r/4');
    // Whole beats away, triplets are still triplets
    expect(move([0, 1 / 3, 2 / 3], 96, 'sixteenth')).toBe('r/4 G2/8@D5 r D2/8t@A5 E2@A7 F2@A8 r/4');
    expect(move([1 / 3], 80, 'sixteenth')).toBe('D2/8t@A5 r F2@A8 G2/8@D5 r E2@A7 r r/4');
  });

  it('finds the nearest place of the step', () => {
    const doc = read(song(['  - { notes: "r/1" }', '  - { notes: "r/1" }']));
    expect(nearestPlace(doc, 29, 'sixteenth')).toBe(24);
    expect(nearestPlace(doc, 29, 'triplet')).toBe(32);
    expect(nearestPlace(doc, 29, 'quarter')).toBe(48);
    expect(nearestPlace(doc, 190, 'sixteenth')).toBe(192);
    expect(nearestPlace(doc, -20, 'eighth')).toBe(0);
    expect(nearestPlace(doc, 384, 'eighth')).toBe(360);
    const seven = read(song(['  - { notes: "r/2 r/4." }', '  - { notes: "r/2 r/4." }'], '7/8'));
    // The grid starts over at the barline
    expect(nearestPlace(seven, 170, 'quarter')).toBe(168);
    expect(nearestPlace(seven, 336, 'quarter')).toBe(312);
  });

  it('takes whole measures out of the piece', () => {
    const line = song([
      '  - { notes: "D2/2@A5 E2/2@A7_", review: [2] }',
      '  - { notes: "E2/4@A7 F2@A8 r G2@D5_", review: [1, 3] }',
      '  - { notes: "G2/4@D5 A2@D7 r/2", review: [1], tip: "Leve" }',
      '  - { notes: "E2/1@A7" }',
    ]);
    const remove = (yaml: string, ...measures: number[]) => removeMeasures(yaml, read(yaml), measures);

    const one = remove(line, 1);
    // The others stay as they were, only without the ties to what is gone
    expect(notesOf(one.yaml)).toEqual(['D2/2@A5 E2@A7', 'G2/4@D5 A2@D7 r/2', 'E2/1@A7']);
    expect(reviewMarks(read(one.yaml))).toEqual([96, 240]);
    expect(read(one.yaml).measures[1].tip).toBe('Leve');
    expect(one.starts).toEqual([192]);

    // The same pitch on both sides of the gap is still two notes
    expect(readNoteLine(read(remove(line, 1, 2).yaml)).map((n) => n.length)).toEqual([96, 96, 192]);
    expect(remove(line, 3).starts).toEqual([384]);
    expect(() => remove(line, 0, 1, 2, 3)).toThrow('pelo menos um');
    expect(() => remove(line, 4)).toThrow('não existe mais');

    // One long note over the three goes on
    const held = song(['  - { notes: "D2/1@A5_" }', '  - { notes: "D2/1@A5_" }', '  - { notes: "D2/1@A5" }']);
    expect(notesOf(remove(held, 1).yaml)).toEqual(['D2/1@A5_', 'D2/1@A5']);
  });

  it('keeps the recording lined up when measures are taken out', () => {
    const recorded = song(['  - { notes: "D2/1@A5" }', '  - { notes: "E2/1@A7" }', '  - { notes: "F2/1@A8" }', '  - { notes: "G2/1@D5" }'])
      .replace('measures:', 'recording: { file: a.wav, bpm: 120, offset: 1 }\nmeasures:');
    const first = removeMeasures(recorded, read(recorded), [1]).yaml;
    expect(read(first).recording?.skip).toEqual([2]);
    // The second one now is the third of the recording
    const second = removeMeasures(first, read(first), [1]).yaml;
    expect(read(second).recording?.skip).toEqual([2, 3]);
    expect(notesOf(second)).toEqual(['D2/1@A5', 'G2/1@D5']);
  });

  it('takes a note to the next string at the same pitch', () => {
    const line = song(['  - { notes: "D2/4@A5:1 D2@D0 G1@E3 A1@A0" }']);
    const string = (beat: number, steps: 1 | -1) =>
      notesOf(edit(line, beat, { type: 'string', steps }).yaml)[0];
    expect(string(0, 1)).toBe('D2/4@D0 D2@D0 G1@E3 A1@A0');
    expect(string(0, -1)).toBe('D2/4@E10 D2@D0 G1@E3 A1@A0');
    expect(string(3, -1)).toBe('D2/4@A5:1 D2@D0 G1@E3 A1@E5');
    expect(() => string(1, 1)).toThrow('não existe na corda G');
    expect(() => string(2, -1)).toThrow('corda mais grave');
  });

  it('changes several notes at once, or none', () => {
    const line = song([
      '  - { notes: "D2/8@A5 E2@A7 F2/4@A8 r/2", review: [0, 0.5, 1] }',
      '  - { notes: "G2/4@D5 r/2." }',
    ]);
    const higher = editAll(line, [0, 1, 4], { type: 'pitch', semitones: 1 });
    expect(higher.starts).toEqual([0, 48, 192]);
    expect(notesOf(higher.yaml)).toEqual(['D#2/8@A6 E2@A7 F#2/4@A9 r/2', 'G#2/4@D6 r/2.']);
    expect(reviewMarks(read(higher.yaml))).toEqual([24]);

    // Neighbours do not get in each other's way, forwards or backwards
    const later = editAll(line, [0, 0.5, 1], { type: 'move', steps: 1, by: 'eighth' });
    expect(later.starts).toEqual([24, 48, 72]);
    expect(notesOf(later.yaml)[0]).toBe('r/8 D2@A5 E2@A7 F2@A8_ F2@A8 r r/4');
    const back = editAll(later.yaml, [0.5, 1, 1.5], { type: 'move', steps: -1, by: 'eighth' });
    expect(readNoteLine(read(back.yaml))).toEqual(readNoteLine(read(line)));

    expect(notesOf(editAll(line, [0, 4], { type: 'string', steps: 1 }).yaml)).toEqual([
      'D2/8@D0 E2@A7 F2/4@A8 r/2',
      'G2/4@G0 r/2.',
    ]);
    expect(() => editAll(line, [1, 4.5], { type: 'confirm' })).toThrow('não existe mais');
    expect(() => editAll(line, [0, 0.5, 4], { type: 'move', steps: -1 })).toThrow('Compasso 1: ');
  });

  it('joins, removes and unties the selected notes only', () => {
    const line = song([
      '  - { notes: "D2/4@A5 E2/8@A7 F2@A8 G2/4@D5_ G2/8@D5 A2@D7", review: [0, 1, 2] }',
    ]);
    const joined = editAll(line, [1, 1.5], { type: 'join' });
    expect(notesOf(joined.yaml)[0]).toMatch(/^D2\/4@A5 E2@A7 G2/);
    expect(joined.starts).toEqual([48]);
    expect(reviewMarks(read(joined.yaml))).toEqual([0, 96]);
    expect(() => editAll(line, [0, 1.5], { type: 'join' })).toThrow('vizinhas');

    const removed = editAll(line, [1, 2], { type: 'remove' });
    expect(readNoteLine(read(removed.yaml)).map((n) => n.start / 48)).toEqual([0, 1.5, 3.5]);
    expect(removed.starts).toEqual([0]);
    // The neighbour that gets selected is still to be checked
    expect(reviewMarks(read(removed.yaml))).toEqual([0]);

    const untied = editAll(line, [0, 2], { type: 'untie' });
    expect(readNoteLine(read(untied.yaml))).toHaveLength(6);
    expect(untied.starts).toEqual([0, 96]);
    expect(editAll(line, [0, 1, 1.5, 2, 3.5], { type: 'remove' }).starts).toEqual([]);
  });

  describe('techniques', () => {
    const technique = (yaml: string, beats: number[], kind: 'legato' | 'slide' | 'slap' | 'pop' | null) =>
      editAll(yaml, beats, { type: 'technique', technique: kind });
    const swap = (yaml: string, beats: number[]) => editAll(yaml, beats, { type: 'swapLegato' });
    const phrase = song(['  - { notes: "D2/8@A5 E2@A7 D2@A5 r D2@A5 D2@A5 A2/4@D7", review: [0.5] }']);

    it('finds the direction of a link in the note before', () => {
      expect(notesOf(technique(phrase, [0.5], 'legato').yaml)[0]).toMatch(/^D2\/8@A5 E2@A7\[h\] D2@A5 r/);
      expect(notesOf(technique(phrase, [1], 'legato').yaml)[0]).toContain('E2@A7 D2@A5[p] r');
      expect(notesOf(technique(phrase, [0.5], 'slide').yaml)[0]).toContain('E2@A7[/] D2@A5');
      expect(notesOf(technique(phrase, [1], 'slide').yaml)[0]).toContain('D2@A5[\\] r');
    });

    it('refuses a link that the hand cannot make', () => {
      const refused: Array<[string, number, RegExp]> = [
        [phrase, 0, /encostada/],
        [phrase, 2, /encostada/],
        [phrase, 2.5, /mesma altura/],
        [song(['  - { notes: "G2/4@G0 F1@E1 x@E3 G1@E3" }']), 1, /não existe na corda G/],
        [song(['  - { notes: "G2/4@G0 F1@E1 x@E3 G1@E3" }']), 2, /morta/],
        [song(['  - { notes: "G2/4@G0 F1@E1 x@E3 G1@E3" }']), 3, /morta/],
      ];
      for (const [yaml, beat, message] of refused) {
        expect(() => technique(yaml, [beat], 'legato')).toThrow(message);
      }
    });

    it('takes the note to the string of the one before', () => {
      const line = song(['  - { notes: "D2/4@A5:1 E2@D2:2 F#2@D4:4[h] r" }']);
      // The one that was linked to it goes along
      expect(notesOf(technique(line, [1], 'legato').yaml)[0]).toBe('D2/4@A5:1 E2@A7[h] F#2@A9[h] r');
      expect(notesOf(edit(line, 1, { type: 'place', string: 'A', fret: 7 }).yaml)[0]).toBe(
        'D2/4@A5:1 E2@A7 F#2@A9[h] r',
      );
    });

    it('turns a link with the line, and drops it when it makes no sense', () => {
      const line = song(['  - { notes: "D2/4@A5 E2/8@A7[h][.] G2@A10[/] A2/4@A12 r" }']);
      const change = (beats: number[], what: NoteEdit) => notesOf(editAll(line, beats, what).yaml)[0];
      const lower = (semitones: 1 | -1): NoteEdit => ({ type: 'pitch', semitones });
      const same = [1, 2].reduce((yaml) => edit(yaml, 1, lower(-1)).yaml, line);
      expect(notesOf(same)[0]).toContain('D2/8@A5[.] G2@A10[/]');
      // The note before may be the one that changes
      const reached = [1, 2].reduce((yaml) => edit(yaml, 0, lower(1)).yaml, line);
      expect(notesOf(reached)[0]).toContain('E2/4@A7 E2/8@A7[.] G2@A10[/]');
      const low = song(['  - { notes: "G1/4@E3 F2@E13[h][.] r/2" }']);
      const under = edit(low, 1, { type: 'pitch', semitones: -12 }).yaml;
      expect(notesOf(under)[0]).toBe('G1/4@E3 F1@E1[p][.] r/2');
      // Both together keep it
      expect(change([0, 1], lower(1))).toContain('D#2/4@A6 F2/8@A8[h][.]');
      // A rest in between, the note before gone, or another string
      expect(change([0], { type: 'end', steps: -1 })).toContain('r/16 E2/8@A7[.] G2@A10[/]');
      expect(change([0], { type: 'remove' })).toContain('r/4 E2/8@A7[.] G2@A10[/]');
      expect(change([1], { type: 'place', string: 'D', fret: 2 })).toContain('E2/8@D2[.] G2@D5[/]');
      // What it was joined to now is another note
      expect(change([1.5], { type: 'join' })).toBe('D2/4@A5 E2@A7[h][.] A2@A12 r');
    });

    it('leaves alone the links it does not touch, and what was never a link', () => {
      const line = song([
        '  - { notes: "D2/4@A5[/] E2@A7[p] r A2@D7[/]" }',
        '  - { notes: "D2/4@A5 E2@D2[h] r/2" }',
      ]);
      expect(notesOf(edit(line, 4, { type: 'confirm' }).yaml)).toEqual(notesOf(line));
      expect(notesOf(edit(line, 3, { type: 'pitch', semitones: 1 }).yaml)[0]).toBe(
        'D2/4@A5[/] E2@A7[p] r A#2@D8[/]',
      );
    });

    it('swaps hammered and slid notes in both directions, and nothing else', () => {
      const line = song(['  - { notes: "D2/8@A5:1 E2@A7:3[h][.] D2@A5:1[p] r A2/2@D7[S]", review: [0.5] }']);
      const swapped = swap(line, [0.5, 1]);
      expect(notesOf(swapped.yaml)[0]).toBe('D2/8@A5:1 E2@A7:3[/][.] D2@A5:1[\\] r A2/2@D7[S]');
      expect(swapped.starts).toEqual([24, 48]);
      expect(notesOf(swap(swapped.yaml, [0.5, 1]).yaml)).toEqual(notesOf(line));
      // Those that have neither are left as they are, unless there is nothing else
      expect(notesOf(swap(line, [0, 0.5, 2]).yaml)[0]).toContain('E2@A7:3[/][.] D2@A5:1[p] r A2/2@D7[S]');
      expect(() => swap(line, [0])).toThrow('não é ligada');
      expect(() => swap(line, [0, 2])).toThrow('não é ligada');
    });

    it('keeps the doubt of a note until it is confirmed', () => {
      for (const kind of ['legato', 'slap', null] as const) {
        const { yaml } = technique(phrase, [0.5], kind);
        expect(reviewMarks(read(yaml))).toEqual([24]);
      }
      const { yaml } = swap(technique(phrase, [0.5], 'legato').yaml, [0.5]);
      expect(reviewMarks(read(yaml))).toEqual([24]);
      expect(reviewMarks(read(edit(yaml, 0.5, { type: 'confirm' }).yaml))).toEqual([]);
    });

    it('has one way of striking a note at a time, and a staccato with any of them', () => {
      const line = song(['  - { notes: "D2/4@A5 E2@A7[h][.] r/2" }']);
      const slap = technique(line, [1], 'slap').yaml;
      expect(notesOf(slap)[0]).toContain('E2@A7[S][.]');
      expect(notesOf(technique(slap, [1], 'pop').yaml)[0]).toContain('E2@A7[P][.]');
      expect(notesOf(technique(slap, [1], 'slide').yaml)[0]).toContain('E2@A7[/][.]');
      expect(notesOf(technique(slap, [1], null).yaml)[0]).toContain('E2@A7[.]');
    });

    it('links the notes of a phrase that can be linked', () => {
      const line = song(['  - { notes: "D2/8@A5 E2@A7 E2@A7 D2@A5 r/2" }']);
      expect(notesOf(technique(line, [0, 0.5, 1, 1.5], 'legato').yaml)[0]).toBe(
        'D2/8@A5 E2@A7[h] E2@A7 D2@A5[p] r/2',
      );
      expect(() => technique(line, [0, 1], 'legato')).toThrow('Compasso 1: ');
    });

    it('links across the barline, in both tunings', () => {
      for (const id of ['bass_4_eadg', 'bass_5_beadg']) {
        const line = song(['  - { notes: "r/2. E1/4@E0" }', '  - { notes: "G1/4@E3 r/2." }']).replace(
          'bass_4_eadg',
          id,
        );
        const linked = technique(line, [4], 'legato').yaml;
        expect(notesOf(linked)).toEqual(['r/2. E1/4@E0', 'G1/4@E3[h] r/2.']);
        expect(notesOf(edit(linked, 3, { type: 'remove' }).yaml)[1]).toBe('G1/4@E3 r/2.');
      }
      const low = song(['  - { notes: "B0/4@B0 E1@E0 r/2" }']).replace('bass_4_eadg', 'bass_5_beadg');
      expect(notesOf(technique(low, [1], 'legato').yaml)[0]).toBe('B0/4@B0 E1@B5[h] r/2');
    });

    it('copies the techniques, as long as they make sense in the new place', () => {
      const line = song([
        '  - { notes: "D2/8@A5 E2@A7[h] D2@A5[p] A1@A0[S] r/2" }',
        '  - { notes: "G2/8@A10 r r/4 r/2" }',
      ]);
      const doc = read(line);
      const notes = readNoteLine(doc);
      const paste = (beat: number, ...which: number[]) =>
        notesOf(pasteNotes(line, doc, beat * 48, which.map((i) => notes[i])).yaml);
      expect(paste(2, 0, 1, 2, 3)[0]).toBe('D2/8@A5 E2@A7[h] D2@A5[p] A1@A0[S] D2@A5 E2@A7[h] D2@A5[p] A1@A0[S]');
      // After a higher note, what was hammered is pulled; after a rest it is only plucked
      expect(paste(4.5, 1)[1]).toBe('G2/8@A10 E2@A7[p] r/2.');
      expect(paste(5, 1)[1]).toBe('G2/8@A10 r E2@A7 r r/2');
      expect(paste(5, 3)[1]).toBe('G2/8@A10 r A1@A0[S] r r/2');
    });

    it('drops the link of a note that is taken away from the one before', () => {
      const line = song(['  - { notes: "D2/4@A5 E2@A7[h] r/2" }', '  - { notes: "D2/4@A5 E2@A7[h] r/2" }']);
      const move = (beats: number[], by: number) =>
        notesOf(moveNotes(line, read(line), beats.map((b) => b * 48), by * 48, 'quarter').yaml)[0];
      expect(move([1], 1)).toBe('D2/4@A5 r E2@A7 r');
      expect(move([0, 1], 1)).toBe('r/4 D2@A5 E2@A7[h] r');
      const cut = song(['  - { notes: "r/1" }', '  - { notes: "r/2. D2/4@A5" }', '  - { notes: "E2/4@A7[h] r/2." }']);
      expect(notesOf(removeMeasures(cut, read(cut), [1]).yaml)).toEqual(['r/1', 'E2/4@A7 r/2.']);
      expect(notesOf(removeMeasures(cut, read(cut), [0]).yaml)[1]).toBe('E2/4@A7[h] r/2.');
    });
  });

  it('writes a changed note with the accidentals of the key', () => {
    const raised = (key: string) => {
      const line = song(['  - { notes: "D2/2@A5 F2/2@A8" }']).replace('time:', `key: ${key}\ntime:`);
      return notesOf(editAll(line, [0, 2], { type: 'pitch', semitones: 1 }).yaml)[0];
    };
    for (const key of ['Gm', 'Cm', 'Fm']) {
      expect(raised(key), key).toBe(
        key === 'Gm' ? 'Eb2/2@A6 F#2@A9' : 'Eb2/2@A6 Gb2@A9',
      );
    }
    for (const key of ['C', 'Em', 'Bm', 'F#m']) expect(raised(key), key).toBe('D#2/2@A6 F#2@A9');
  });

  it('follows the accidentals already written in a song without a key', () => {
    const raised = (notes: string) =>
      notesOf(editAll(song([`  - { notes: "${notes}" }`]), [0], { type: 'pitch', semitones: 1 }).yaml)[0];
    expect(raised('D2/2@A5 Bb2@G3')).toBe('Eb2/2@A6 Bb2@G3');
    expect(raised('D2/2@A5 F#2@A9')).toBe('D#2/2@A6 F#2@A9');
    expect(raised('D2/2@A5 F2@A8')).toBe('D#2/2@A6 F2@A8');
  });

  it('makes a dead note and gives it back the pitch of its fret', () => {
    const line = song([
      '  - { notes: "D2/8@A5:1[S] E2@A7[h][.] F#2@A9[h] r D2/4@A5_ D2/16@A5 r/8.", review: [0.5] }',
      '  - { notes: "x/4 r/2." }',
    ]).replace('time:', 'key: Bb\ntime:');
    const ghost = (yaml: string, beats: number[], dead: boolean) =>
      editAll(yaml, beats, { type: 'ghost', dead });
    const dead = ghost(line, [0.5], true).yaml;
    // Nothing can be hammered from it, nor on it
    expect(notesOf(dead)[0]).toBe('D2/8@A5:1[S] x@A7[.] F#2@A9 r D2/4@A5_ D2/16@A5 r/8.');
    expect(reviewMarks(read(dead))).toEqual([24]);
    expect(notesOf(ghost(dead, [0.5], false).yaml)[0]).toContain('E2@A7[.] F#2@A9 r');
    // How it is struck stays, and a held one becomes a single short one
    expect(notesOf(ghost(line, [0, 2], true).yaml)[0]).toBe(
      'x/8@A5:1[S] E2@A7[.] F#2@A9[h] r x/4@A5 r',
    );
    // The fret may be spelled in another way, and one without a place gets the one before
    const sharp = ghost(line, [1], true).yaml;
    expect(notesOf(ghost(sharp, [1], false).yaml)[0]).toContain('Gb2@A9');
    expect(notesOf(ghost(line, [4], false).yaml)[1]).toBe('D2/4@A5 r/2.');
    const alone = song(['  - { notes: "x/4 r/2." }']);
    expect(notesOf(ghost(alone, [0], false).yaml)).toEqual(['E1/4@E0 r/2.']);
    // Several at once, some of them already dead
    expect(notesOf(ghost(dead, [0, 0.5], true).yaml)[0]).toMatch(/^x\/8@A5:1\[S\] x@A7\[\.\]/);
    const chord = song(['  - { notes: "D2/4@A5+D3@G7 r/2." }']);
    expect(() => ghost(chord, [0], true)).toThrow('sozinha');
  });

  it('strikes a dead note once when it gets longer than a figure', () => {
    const line = song(['  - { notes: "x/4@A5 D2/8@A5 r r/2" }', '  - { notes: "r/2. x/4@A5" }', '  - { notes: "E2/1@A7" }']);
    expect(notesOf(edit(line, 0, { type: 'end', steps: 1 }).yaml)[0]).toBe('x/4@A5 r/16 D2@A5 r/8 r/2');
    expect(notesOf(edit(line, 1, { type: 'join' }).yaml)[0]).toBe('x/4.@A5 r/8 r/2');
    // Over the barline there is only silence
    expect(notesOf(edit(line, 8, { type: 'join' }).yaml).slice(1)).toEqual(['r/2. x/4@A5', 'r/1']);
    // Another note of the measure changes, and it stays as it was
    const other = song(['  - { notes: "D2/8.@A5 x/8@A5 D2/16@A5 E2/8@A7 r r/4." }']);
    expect(notesOf(edit(other, 0, { type: 'pitch', semitones: 1 }).yaml)[0]).toBe(
      'D#2/8.@A6 x/8@A5 D2/16@A5 E2/8@A7 r/2',
    );
  });

  it('tells which events are linked, and by which tones', () => {
    const doc = read(
      song([
        '  - { notes: "D2/8@A5 E2@A7[h] D2@A5[p][.] r A1@E5[h] C2@A3+E3@G9 D2@A5+F#3@G11[/] E2@D2[h]" }',
        '  - { notes: "D2/4@D0[\\\\] D2[h] x@D4 E2@D2[h]" }',
      ]),
    );
    const events = doc.measures.flatMap((m) => m.events);
    const links = events.map((event, i) => {
      const found = linkInto(events[i - 1], event);
      return found && [found.link, found.direction, found.moves.length];
    });
    expect(links).toEqual([
      null, ['legato', 1, 1], ['legato', -1, 1], null, null, null, ['slide', 1, 2], null,
      // Also across the barline, but not from the same pitch nor from a dead note
      ['slide', -1, 1], null, null, null,
    ]);
  });

  describe('notes struck together', () => {
    const line = song([
      '  - { notes: "D2/4@A5:1[S] A1/4.@A0 F#2/8@D4 r/4", review: [0] }',
      '  - { notes: "G2/4@G0 r/2." }',
    ]);
    const add = (yaml: string, beat: number, at: Extract<NoteEdit, { type: 'addTone' }>['at']) =>
      edit(yaml, beat, { type: 'addTone', at }).yaml;

    it('adds one at an interval, within reach of the hand', () => {
      const octave = add(line, 0, 'octave');
      expect(notesOf(octave)[0]).toContain('D2/4@A5:1+D3@G7[S] A1/4.@A0 F#2');
      expect(reviewMarks(read(octave))).toEqual([]);
      expect(notesOf(add(line, 0, 'fifth'))[0]).toContain('D2/4@A5:1+A2@D7[S]');
      expect(notesOf(add(octave, 0, 'fifth'))[0]).toContain('D2/4@A5:1+A2@D7+D3@G7[S]');
      // A held note goes on being held whole
      const held = song(['  - { notes: "r/2. A1/4@A0_" }', '  - { notes: "A1/4@A0 r/2." }']);
      expect(notesOf(add(held, 3, 'octave'))).toEqual(['r/2. A1/4@A0+A2@G2_', 'A1/4@A0+A2@G2 r/2.']);
      // On the thinnest string, the hand has to go elsewhere
      expect(notesOf(add(line, 4, 'octave'))[1]).toBe('G2/4@A10+G3@G12 r/2.');
      expect(() => add(octave, 0, 'octave')).toThrow('já está tocando');
      const high = song(['  - { notes: "G4/4@G24 r/2." }']);
      expect(() => add(high, 0, 'octave')).toThrow('não alcança');
    });

    it('takes the tenth from the chord, or else from the key', () => {
      const tenth = (yaml: string, beat = 0) => notesOf(add(yaml, beat, 'tenth'))[0];
      // Six frets away on the next strings but one, so the low note goes to the open string
      expect(tenth(line)).toContain('D2/4@D0+F#3@G11[S]');
      expect(tenth(song(['  - { notes: "G1/4@E3 r/2." }']))).toBe('G1/4@E3+B2@G4 r/2.');
      const inKey = (key: string) => line.replace('time:', `key: ${key}\ntime:`);
      expect(tenth(inKey('C'))).toContain('+F3@G10');
      expect(tenth(inKey('Dm'))).toContain('+F3@G10');
      expect(tenth(inKey('D'))).toContain('+F#3@G11');
      const chords = song(['  - { chord: "Dm7(2) D7(2)", notes: "D2/2@A5 D2@A5" }']);
      expect([tenth(chords), tenth(chords, 2)]).toEqual(['D2/2@E10+F3@G10 D2@A5', 'D2/2@A5 D2@D0+F#3@G11']);
    });

    it('adds one at a place, a string for each', () => {
      expect(notesOf(add(line, 0, { string: 'E', fret: 5 }))[0]).toContain('A1/4@E5+D2@A5:1[S]');
      expect(() => add(line, 0, { string: 'A', fret: 7 })).toThrow('corda A já está em uso');
      expect(() => add(line, 0, { string: 'D', fret: 25 })).toThrow('0 a 24');
      expect(() => add(line, 0, { string: 'B', fret: 5 })).toThrow(NoteEditError);
      const five = line.replace('bass_4_eadg', 'bass_5_beadg');
      expect(notesOf(add(five, 0, { string: 'B', fret: 3 }))[0]).toContain('D1/4@B3+D2@A5:1[S]');
      expect(() => add(song(['  - { notes: "x/4@A5 r/2." }']), 0, 'octave')).toThrow('morta');
    });

    it('changes the pitch and the place of only one of them', () => {
      const octave = add(line, 0, 'octave');
      const change = (what: NoteEdit) => notesOf(edit(octave, 0, what).yaml)[0]!.split(' ')[0];
      expect(change({ type: 'pitch', semitones: -1, on: 'G' })).toBe('D2/4@A5:1+C#3@G6[S]');
      expect(change({ type: 'pitch', semitones: 1, on: 'A' })).toBe('D#2/4@A6+D3@G7[S]');
      expect(change({ type: 'pitch', semitones: 12, on: 'A' })).toBe('D3/4@D12+D3@G7[S]');
      expect(change({ type: 'place', string: 'D', fret: 12, on: 'G' })).toBe('D2/4@A5:1+D3@D12[S]');
      expect(change({ type: 'place', string: 'E', fret: 10, on: 'A' })).toBe('D2/4@E10+D3@G7[S]');
      const taken = add(line, 0, { string: 'D', fret: 0 });
      expect(() => edit(taken, 0, { type: 'place', string: 'D', fret: 0, on: 'A' })).toThrow('já está em uso');
      // Without saying which, it is not clear what should change
      expect(() => edit(octave, 0, { type: 'pitch', semitones: 1 })).toThrow('sozinha');
    });

    it('takes one out, but not the last', () => {
      const octave = add(line, 0, 'octave');
      const without = (yaml: string, string: 'A' | 'G' | 'D') =>
        edit(yaml, 0, { type: 'removeTone', string }).yaml;
      expect(notesOf(without(octave, 'G'))).toEqual(notesOf(line));
      expect(notesOf(without(octave, 'A'))[0]).toMatch(/^D3\/4@G7\[S\] A1\/4\./);
      expect(() => without(octave, 'D')).toThrow('Não há nota na corda D');
      expect(() => without(line, 'A')).toThrow('Apagar');
    });

    it('are linked by the ones that move on the same string', () => {
      const tenths = song(['  - { notes: "C2/4@A3+E3@G9 D2@A5+F#3@G11 D2@A5+F#3@G11 r" }']);
      const slide = (beat: number) => edit(tenths, beat, { type: 'technique', technique: 'slide' });
      const slid = slide(1).yaml;
      expect(notesOf(slid)[0]).toContain('D2@A5+F#3@G11[/] D2@A5');
      expect(() => slide(2)).toThrow('mesma altura');
      // One of them is enough
      expect(notesOf(edit(slid, 1, { type: 'removeTone', string: 'A' }).yaml)[0]).toContain('F#3@G11[/]');
    });

    it('are copied, moved and held together', () => {
      const octave = add(line, 0, 'octave');
      const doc = read(octave);
      const copied = readNoteLine(doc).slice(0, 1);
      expect(notesOf(pasteNotes(octave, doc, 5 * 48, copied).yaml)[1]).toBe('G2/4@G0 D2@A5:1+D3@G7[S] r/2');
      expect(notesOf(moveNotes(octave, doc, [0], 5 * 48, 'quarter').yaml)[1]).toBe(
        'G2/4@G0 D2@A5:1+D3@G7[S] r/2',
      );
    });
  });

  it('refuses what cannot be written, without changing anything', () => {
    const refused: Array<[number, NoteEdit]> = [
      [0, { type: 'join' }],
      [0, { type: 'start', steps: -1 }],
      [0, { type: 'move', steps: -1 }],
      [0, { type: 'move', steps: 1 }],
      [0.75, { type: 'move', steps: -1 }],
      [4, { type: 'move', steps: 1 }],
      [0, { type: 'end', steps: 1 }],
      [0.5, { type: 'end', steps: -1 }],
      [4, { type: 'end', steps: 1 }],
      [1, { type: 'place', string: 'G', fret: 1 }],
      [2.5, { type: 'confirm' }],
    ];
    for (const [beat, change] of refused) {
      expect(() => edit(base, beat, change), JSON.stringify(change)).toThrow(NoteEditError);
    }
  });
});
