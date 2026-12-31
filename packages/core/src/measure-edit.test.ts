import { describe, expect, it } from 'vitest';
import { deleteMeasures, MeasureEditError, replaceMeasures } from './measure-edit.js';
import { validateEpartYaml } from './validator.js';

const SOURCE = `title: "Teste" # titulo
mode: study
instrument: bass_4_eadg
measures:
  - chord: C
    notes: "C2/1@A3"

  # o compasso do meio
  - chord: F
    notes: "F1/1@E1"

  - chord: G
    notes: "G1/1@E3"
`;

describe('replaceMeasures', () => {
  it('changes only the chosen measure', () => {
    const next = replaceMeasures(SOURCE, 1, 1, '- chord: Fmaj7\n  tip: "Leve: respire"\n  notes: "F1/2@E1 A1@E5"');
    const block = '  - chord: "Fmaj7"\n    tip: "Leve: respire"\n    notes: "F1/2@E1 A1@E5"\n';
    expect(next).toBe(SOURCE.replace('  - chord: F\n    notes: "F1/1@E1"\n', block));
    expect(validateEpartYaml(next).valid).toBe(true);
  });

  it('replaces a range up to the last measure and accepts a `measures` key', () => {
    const next = replaceMeasures(
      SOURCE,
      1,
      2,
      'measures:\n  - { chord: Dm, notes: "D2/1@A5" }\n  - { chord: G7, notes: "G1/1@E3" }',
    );
    const { document, valid } = validateEpartYaml(next);
    expect(valid).toBe(true);
    expect(document?.measures.map((m) => m.chordRaw)).toEqual(['C', 'Dm', 'G7']);
    expect(next).toContain('# o compasso do meio');
  });

  it('keeps flow style and CRLF line endings', () => {
    const flow = 'title: "T"\r\nmode: backing\r\nmeasures:\r\n  - { chord: C }\r\n  - { chord: G }\r\n';
    const tip = 'x'.repeat(120);
    expect(replaceMeasures(flow, 0, 0, `- chord: Am\n  tip: "${tip}"`)).toBe(
      flow.replace('{ chord: C }', `{ chord: "Am", tip: "${tip}" }`),
    );
    expect(replaceMeasures(SOURCE.replace(/\n/g, '\r\n'), 0, 0, '- chord: C\n  notes: "r/1"')).not.toMatch(
      /[^\r]\n/,
    );
  });

  it('rejects a wrong number of measures, unknown measures and text that is not a list', () => {
    expect(() => replaceMeasures(SOURCE, 0, 1, '- chord: C')).toThrow('exactly 2');
    expect(() => replaceMeasures(SOURCE, 2, 3, '- chord: C\n- chord: C')).toThrow(MeasureEditError);
    expect(() => replaceMeasures(SOURCE, 0, 0, 'chord: C')).toThrow(MeasureEditError);
    expect(() => replaceMeasures(SOURCE, 0, 0, '- "x: [')).toThrow(MeasureEditError);
    expect(() => replaceMeasures(SOURCE, 0, 0, '- chord: C\n  tip: *leve*')).toThrow(MeasureEditError);
  });
});

describe('measures that share something by an alias', () => {
  const SHARED = `title: "R&B"
instrument: bass_4_eadg
measures:
  - chord: &tom "Dm"
    notes: &riff "D2/1@A5" # riff
  - { chord: *tom, notes: *riff } # igual
  - &volta { chord: "G", notes: "G1/1@E3" }
  - *volta
`;
  const read = (yaml: string) => {
    const { document, errors } = validateEpartYaml(yaml);
    expect(errors).toEqual([]);
    return document!.measures.map((m) => `${m.chordRaw} ${m.notesRaw}`);
  };
  const [first, , third] = ['Dm D2/1@A5', '', 'G G1/1@E3'];
  const other = '- { chord: "F", notes: "F1/1@E1" }';

  it('keeps the others as they were when the one with the anchor changes', () => {
    const changed = replaceMeasures(SHARED, 0, 0, other);
    expect(read(changed)).toEqual(['F F1/1@E1', first, third, third]);
    expect(changed).toContain('  - { chord: "Dm", notes: "D2/1@A5" } # igual\n  - &volta');
    expect(read(replaceMeasures(SHARED, 2, 2, other))).toEqual([first, first, 'F F1/1@E1', third]);
    // The one that is only an alias can change too
    expect(read(replaceMeasures(SHARED, 3, 3, other))).toEqual([first, first, third, 'F F1/1@E1']);
    expect(read(replaceMeasures(SHARED, 0, 1, `${other}\n${other}`)).slice(2)).toEqual([third, third]);
  });

  it('keeps the others when the one with the anchor is taken out', () => {
    expect(read(deleteMeasures(SHARED, [0]))).toEqual([first, third, third]);
    expect(read(deleteMeasures(SHARED, [2]))).toEqual([first, first, third]);
    expect(read(deleteMeasures(SHARED, [0, 2]))).toEqual([first, third]);
    expect(read(deleteMeasures(SHARED, [3]))).toEqual([first, first, third]);
    const flow = 'title: T\nmode: backing\nmeasures: [{ chord: &c "C" }, { chord: *c }]\n';
    expect(validateEpartYaml(deleteMeasures(flow, [0])).document?.measures[0].chordRaw).toBe('C');
  });

  it('leaves the text alone when what is shared stays', () => {
    expect(replaceMeasures(SHARED, 1, 1, other)).toBe(
      SHARED.replace('{ chord: *tom, notes: *riff }', '{ chord: "F", notes: "F1/1@E1" }'),
    );
  });
});

describe('deleteMeasures', () => {
  const chords = (yaml: string) => validateEpartYaml(yaml).document?.measures.map((m) => m.chordRaw);

  it('takes out only the chosen measures', () => {
    expect(deleteMeasures(SOURCE, [1])).toBe(SOURCE.replace('  - chord: F\n    notes: "F1/1@E1"\n', ''));
    expect(chords(deleteMeasures(SOURCE, [0, 2]))).toEqual(['F']);
    expect(chords(deleteMeasures(SOURCE.trimEnd(), [2, 1]))).toEqual(['C']);
    expect(deleteMeasures(SOURCE.replace(/\n/g, '\r\n'), [0])).not.toMatch(/[^\r]\n/);
    expect(() => deleteMeasures(SOURCE, [3])).toThrow(MeasureEditError);
  });

  it('works with measures on one line, one by one or all together', () => {
    const lines = 'title: "T"\nmode: backing\nmeasures:\n  - { chord: C } # um\n  - { chord: G }\n  - { chord: F }\n';
    expect(deleteMeasures(lines, [0])).toBe(lines.replace('  - { chord: C } # um\n', ''));
    const flow = 'title: "T"\nmode: backing\nmeasures: [{ chord: C }, { chord: G }, { chord: F }]\n';
    expect(chords(deleteMeasures(flow, [1, 2]))).toEqual(['C']);
  });
});
