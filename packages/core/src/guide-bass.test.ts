import { describe, expect, it } from 'vitest';
import {
  generateGuideBassEvents,
  INSTRUMENT_LIST,
  MUSICAL_KEYS,
  pitchToMidi,
  resolveChord,
  validateEpartYaml,
  type EpartDocument,
  type GuideBassMode,
} from './index.js';

function backing(chords: string[], { instrument = 'bass_5_beadg', time = '4/4', key = 'C' } = {}) {
  const { document, errors } = validateEpartYaml(
    `title: T\nmode: backing\ninstrument: ${instrument}\nkey: ${key}\ntime: ${time}\nmeasures:\n` +
      chords.map((chord) => `  - chord: "${chord}"\n`).join(''),
  );
  expect(errors).toEqual([]);
  return document!;
}

const guide = (mode: GuideBassMode, document: EpartDocument) =>
  [...generateGuideBassEvents(document, mode).values()].flat();

const pitches = (mode: GuideBassMode, ...args: Parameters<typeof backing>) =>
  guide(mode, backing(...args)).map((ev) => ev.pitch);

describe('guide bass', () => {
  it('finds the degrees of a chord written over another bass', () => {
    expect(pitches('root_fifth', ['C/E'])).toEqual(['C2', 'G2']);
    expect(pitches('root_fifth', ['Am/C'])).toEqual(['A1', 'E2']);
    expect(pitches('arpeggio', ['C7/E'])).toEqual(['C2', 'E2', 'G2', 'A#2']);
    expect(pitches('arpeggio', ['Dm7/G'])).toEqual(['D2', 'F2', 'A2', 'C3']);
  });

  it('names the notes as the key does', () => {
    expect(pitches('arpeggio', ['Cm7'], { key: 'Cm' })).toEqual(['C2', 'Eb2', 'G2', 'Bb2']);
    expect(pitches('arpeggio', ['A7'], { key: 'Dm' })).toEqual(['A1', 'C#2', 'E2', 'G2']);
    expect(pitches('arpeggio', ['B7'], { key: 'Em' })).toEqual(['B1', 'D#2', 'F#2', 'A2']);
  });

  it('plays only notes of the chord, whatever its size and wherever its root falls', () => {
    expect(pitches('arpeggio', ['C', 'F'])).toEqual(['C2', 'E2', 'G2', 'C3', 'F2', 'A2', 'C3', 'A2']);
    expect(pitches('arpeggio', ['Fmaj7'])).toEqual(['F2', 'A2', 'C3', 'E2']);

    const qualities = ['', 'dim', 'maj7', 'm6', '7/4', '7(#5)', '5', '11'];
    const chords = qualities.flatMap((quality) => MUSICAL_KEYS.map((root) => `${root}${quality}`));
    const chromasOf = new Map(
      chords.map((chord) => [chord, resolveChord(chord).notes.map((n) => pitchToMidi(`${n}4`)! % 12)]),
    );
    for (const { id, range } of INSTRUMENT_LIST) {
      const document = backing(chords, { instrument: id, time: '5/4' });
      const events = [
        ...guide('arpeggio', document),
        ...guide('root_fifth', document),
        // The last beat of a walking measure leads to the next chord, from outside this one
        ...guide('walking', document).filter((_, i) => i % 5 < 4),
      ];
      const wrong = events
        .filter(({ chordSymbol, midi }) => {
          const tones = chromasOf.get(chordSymbol!)!;
          return !tones.includes(midi! % 12) || midi! < range.low;
        })
        .map(({ chordSymbol, pitch }) => `${pitch} in ${chordSymbol}`);
      expect(wrong, id).toEqual([]);
    }
    // Hundreds of measures are read here, which may take longer than the default limit
  }, 20_000);
});
