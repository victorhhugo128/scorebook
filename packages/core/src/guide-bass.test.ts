import { describe, expect, it } from 'vitest';
import { generateGuideBassEvents, validateEpartYaml, type GuideBassMode } from './index.js';

function guide(
  mode: GuideBassMode,
  chords: string[],
  { instrument = 'bass_5_beadg', time = '4/4', key = 'C' } = {},
) {
  const { document, errors } = validateEpartYaml(
    `title: T\nmode: backing\ninstrument: ${instrument}\nkey: ${key}\ntime: ${time}\nmeasures:\n` +
      chords.map((chord) => `  - chord: "${chord}"\n`).join(''),
  );
  expect(errors).toEqual([]);
  return [...generateGuideBassEvents(document!, mode).values()].flat();
}

const pitches = (...args: Parameters<typeof guide>) => guide(...args).map((ev) => ev.pitch);

describe('guide bass', () => {
  it('finds the degrees of a chord written over another bass', () => {
    expect(pitches('root_fifth', ['C/E'])).toEqual(['C2', 'G2']);
    expect(pitches('root_fifth', ['Am/C'])).toEqual(['A1', 'E2']);
    expect(pitches('arpeggio', ['C7/E'])).toEqual(['C2', 'E2', 'G2', 'A#2']);
    expect(pitches('arpeggio', ['Dm7/G'])).toEqual(['D2', 'F2', 'A2', 'C3']);
  });
});
