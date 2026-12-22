import { describe, expect, it } from 'vitest';
import { generateGuideBassEvents } from './guide-bass.js';
import { eventTones, INSTRUMENT_LIST } from './instruments.js';
import { MUSICAL_KEYS } from './importers/presets.js';
import type { InstrumentId } from './types.js';
import { validateEpartYaml } from './validator.js';

const study = (instrument: InstrumentId, measure: string) =>
  validateEpartYaml(`title: T
mode: study
instrument: ${instrument}
key: C
measures:
  - chord: C
${measure
  .split('\n')
  .map((line) => `    ${line}`)
  .join('\n')}
`);

const codes = (instrument: InstrumentId, measure: string) =>
  study(instrument, measure).errors.map((e) => e.code);

const tonesOf = (instrument: InstrumentId, measure: string) => {
  const result = study(instrument, measure);
  expect(result.errors).toEqual([]);
  return eventTones(result.document!.measures[0].events[0]);
};

describe('guitar', () => {
  it('tells the high e string from the low E string', () => {
    const tones = tonesOf('electric_guitar_6', 'notes: "E2/1@E0+E4@e0"');
    expect(tones.map((t) => t.position)).toEqual([
      { string: 'E', fret: 0 },
      { string: 'e', fret: 0 },
    ]);
    expect(tones.map((t) => t.displayPitch)).toEqual(['E3', 'E5']);
  });

  it('resolves a full chord with fingers, degrees, techniques and tie', () => {
    const result = study(
      'acoustic_guitar_6',
      'notes: "C3/2@A3:3+E3@D2:2+G3@G0+C4@B1:1+E4@e0[.]_ @A3:3+@D2:2+@G0+@B1:1+@e0"',
    );
    expect(result.errors).toEqual([]);
    const [first, second] = result.document!.measures[0].events;
    expect(first).toMatchObject({ techniques: ['.'], tie: true, durationBeats: 2 });
    expect(eventTones(first).map((t) => t.degree)).toEqual(['R', '3', '5', 'R', '3']);
    expect(eventTones(first).map((t) => t.finger)).toEqual([3, 2, undefined, 1, undefined]);
    expect(eventTones(second).map((t) => t.midi)).toEqual(eventTones(first).map((t) => t.midi));
  });

  it('places a chord written without positions on separate strings, within reach', () => {
    const tones = tonesOf('electric_guitar_6', 'notes: "C3/1+E3+G3+C4"');
    expect(new Set(tones.map((t) => t.position!.string)).size).toBe(4);
    const fretted = tones.map((t) => t.position!.fret).filter((f) => f > 0);
    expect(Math.max(...fretted) - Math.min(...fretted)).toBeLessThanOrEqual(4);
    tones.forEach((t) => expect(t.pitch).toMatch(/^[CEG][34]$/));
  });

  it('rejects impossible chords and warns about wide ones', () => {
    expect(codes('electric_guitar_6', 'notes: "C3/1@A3+D3@A5"')).toContain('CHORD_UNPLAYABLE');
    expect(codes('electric_guitar_6', 'notes: "E2/1+F2"')).toContain('CHORD_UNPLAYABLE');
    expect(codes('electric_guitar_6', 'notes: "C3/1@A3+F3@D2"')).toContain('PITCH_FRET_MISMATCH');
    expect(codes('electric_guitar_6', 'notes: "D2/1"')).toContain('PITCH_OUT_OF_RANGE');
    expect(codes('electric_guitar_6', 'notes: "C3/4+E3/4 r/2."')).toContain('TOKEN_SYNTAX');
    const wide = study('electric_guitar_6', 'notes: "F2/1@E1+D3@A5+A3@D7"');
    expect(wide.warnings.map((w) => w.code)).toEqual(['ERGONOMIC_CHORD']);
  });
});

describe('bass compatibility', () => {
  it('still reads a lowercase string name as the E string', () => {
    expect(tonesOf('bass_4_eadg', 'notes: "@e5/1"')[0]).toMatchObject({
      pitch: 'A1',
      position: { string: 'E', fret: 5 },
    });
  });

  it('accepts double stops', () => {
    expect(tonesOf('bass_4_eadg', 'notes: "C2/1@A3:1+G2@D5:3"')).toHaveLength(2);
  });
});

describe('piano', () => {
  it('resolves both hands, at written pitch and with five fingers', () => {
    const result = study('piano_88', 'notes: "E4/2:1+G4:3+C5:5 r/2"\nleft: "C2/2:5+C3:1 G2"');
    expect(result.errors).toEqual([]);
    expect(result.warnings).toEqual([]);
    const measure = result.document!.measures[0];
    expect(eventTones(measure.events[0]).map((t) => t.displayPitch)).toEqual(['E4', 'G4', 'C5']);
    expect(eventTones(measure.events[0])[2].finger).toBe(5);
    expect(measure.leftEvents?.map((e) => e.id)).toEqual(['m1-l0', 'm1-l1']);
    expect(measure.leftEvents?.[1].position).toBeUndefined();
  });

  it('checks the rhythm of the left hand on its own', () => {
    const result = study('piano_88', 'notes: "C4/1"\nleft: "C3/2"');
    expect(result.errors[0]).toMatchObject({ code: 'MEASURE_DURATION_MISMATCH' });
    expect(result.errors[0].message).toContain('left hand');
  });

  it('rejects what only strings can do, and warns about unreachable chords', () => {
    expect(codes('piano_88', 'notes: "C4/1@A3"')).toEqual(['UNSUPPORTED_ON_INSTRUMENT']);
    expect(codes('piano_88', 'notes: "x/1"')).toEqual(['UNSUPPORTED_ON_INSTRUMENT']);
    expect(codes('piano_88', 'notes: "C4/1[h]"')).toEqual(['UNSUPPORTED_ON_INSTRUMENT']);
    expect(codes('bass_4_eadg', 'notes: "C2/1"\nleft: "C2/1"')).toEqual([
      'UNSUPPORTED_ON_INSTRUMENT',
    ]);
    expect(study('piano_88', 'notes: "C4/1+E5"').warnings.map((w) => w.code)).toEqual([
      'ERGONOMIC_CHORD',
    ]);
  });
});

describe('guide line', () => {
  it('stays inside the range of every instrument, in every key', () => {
    for (const profile of INSTRUMENT_LIST) {
      for (const key of MUSICAL_KEYS) {
        const doc = validateEpartYaml(
          `title: T\nmode: backing\ninstrument: ${profile.id}\nmeasures:\n  - chord: ${key}7\n  - chord: ${key}m7`,
        ).document!;
        for (const mode of ['roots', 'root_fifth', 'arpeggio', 'walking'] as const) {
          for (const ev of [...generateGuideBassEvents(doc, mode).values()].flat()) {
            expect(ev.midi).toBeGreaterThanOrEqual(profile.range.low);
            expect(ev.midi).toBeLessThanOrEqual(profile.range.high);
            if (profile.strings.length > 0) expect(ev.position).toBeDefined();
          }
        }
        const root = generateGuideBassEvents(doc, 'roots').get(0)![0];
        expect(root.degree).toBe('R');
      }
    }
  });
});
