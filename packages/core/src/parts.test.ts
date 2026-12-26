import { describe, expect, it } from 'vitest';
import { pastePart, removeMeasures } from './note-edit.js';
import { readParts, setPart } from './parts.js';
import { validateEpartYaml } from './validator.js';

/** A piece with these marks; undefined for the measures that have none. */
const piece = (...sections: Array<string | undefined>) =>
  [
    'title: "T" # titulo',
    'instrument: bass_4_eadg',
    'measures:',
    ...sections.map((s) =>
      s === undefined ? '  - notes: "D2/1@A5"' : `  - section: "${s}"\n    notes: "D2/1@A5"`,
    ),
    '',
  ].join('\n');

function read(yaml: string) {
  const { document, errors } = validateEpartYaml(yaml);
  expect(errors).toEqual([]);
  return document!;
}

/** As in `A1-2 B3-4`, counting from one. */
const partsOf = (yaml: string) =>
  readParts(read(yaml))
    .map(({ name, start, end }) => `${name}${start + 1}-${end + 1}`)
    .join(' ');

const mark = (yaml: string, from: number, to: number, name: string | null) =>
  setPart(yaml, read(yaml), { start: from - 1, end: to - 1 }, name);

describe('parts', () => {
  const none = undefined;

  it('go up to the next mark, which may have no name', () => {
    expect(partsOf(piece(none, none))).toBe('');
    expect(partsOf(piece(none, 'A', none, 'B', none))).toBe('A2-3 B4-5');
    expect(partsOf(piece('A', none, '', none, 'A', 'A'))).toBe('A1-2 A5-5 A6-6');
  });

  it('are marked where asked, and end there', () => {
    const one = mark(piece(none, none, none, none, none), 2, 3, ' A ');
    expect(one).toBe(piece(none, 'A', none, '', none));
    expect(mark(one, 4, 5, 'B')).toBe(piece(none, 'A', none, 'B', none));
    // Up to the end there is nothing to close
    expect(mark(piece(none, none), 1, 2, 'A')).toBe(piece('A', none));
  });

  it('take the place of the ones that were there', () => {
    const two = piece('A', none, none, 'B', none, none);
    expect(partsOf(mark(two, 1, 4, 'A'))).toBe('A1-4 B5-6');
    expect(partsOf(mark(two, 3, 6, 'B'))).toBe('A1-2 B3-6');
    expect(partsOf(mark(two, 1, 6, 'C'))).toBe('C1-6');
    // The end of the one cut in the middle is not another of it
    expect(partsOf(mark(two, 2, 2, 'C'))).toBe('A1-1 C2-2 B4-6');
  });

  it('are renamed and taken out without touching the others', () => {
    const three = piece('A', none, 'B', none, 'A', none);
    expect(mark(three, 3, 4, 'Refrão')).toBe(piece('A', none, 'Refrão', none, 'A', none));
    expect(mark(three, 3, 4, null)).toBe(piece('A', none, '', none, 'A', none));
    expect(mark(three, 1, 2, null)).toBe(piece(none, none, 'B', none, 'A', none));
    // The last one leaves no marks behind
    expect(mark(mark(piece(none, none, none), 2, 2, 'A'), 2, 2, null)).toBe(piece(none, none, none));
  });

  it('are pasted with their notes and their name', () => {
    const line = piece('A', none, '', none, none, 'B', none).replace(
      '"D2/1@A5"\n  - notes: "D2/1@A5"',
      '"E2/1@A7"\n  - notes: "G2/1@D5"',
    );
    const paste = (start: number) => {
      const doc = read(line);
      return pastePart(line, doc, readParts(doc)[0], start - 1);
    };
    const notes = (yaml: string) => read(yaml).measures.map((m) => m.notesRaw?.slice(0, 2)).join(' ');
    expect(partsOf(paste(4))).toBe('A1-2 A4-5 B6-7');
    expect(notes(paste(4))).toBe('E2 G2 D2 E2 G2 D2 D2');
    // Over the beginning of another part, which starts later
    expect(partsOf(paste(5))).toBe('A1-2 A5-6 B7-7');
    // Right after itself it is still another one
    expect(partsOf(paste(3))).toBe('A1-2 A3-4 B6-7');
    expect(() => paste(2)).toThrow('sobre ela mesma');
    expect(() => paste(7)).toThrow('não cabe');
  });

  it('go on when their first measure is taken out of the music', () => {
    const remove = (yaml: string, ...measures: number[]) =>
      removeMeasures(yaml, read(yaml), measures.map((m) => m - 1)).yaml;
    const two = piece('A', none, none, 'B', none);
    expect(remove(two, 1)).toBe(piece('A', none, 'B', none));
    expect(remove(two, 3, 4)).toBe(piece('A', none, 'B'));
    expect(remove(two, 1, 2, 3)).toBe(piece('B', none));
    expect(remove(two, 4, 5)).toBe(piece('A', none, none));
    expect(remove(piece('A', '', none, 'B'), 2)).toBe(piece('A', '', 'B'));
    // With the part goes the mark that closed it
    expect(remove(piece(none, 'A', '', none), 2)).toBe(piece(none, none, none));
  });
});
