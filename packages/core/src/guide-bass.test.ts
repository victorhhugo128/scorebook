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
  it('begins with the bass written after the slash', () => {
    const chart = ['C', 'G/B', 'Am', 'C/G', 'F'];
    const firstOf = (mode: GuideBassMode) =>
      guide(mode, backing(chart)).filter((ev) => ev.startBeat === 0).map((ev) => ev.pitch);
    expect(firstOf('roots')).toEqual(['C2', 'B1', 'A1', 'G1', 'F1']);
    for (const mode of ['root_fifth', 'arpeggio', 'walking'] as const) {
      expect(firstOf(mode).map((pitch) => pitch!.slice(0, -1)), mode).toEqual(['C', 'B', 'A', 'G', 'F']);
    }

    // The bass takes the place of the root, and the root that of a 5th already in the bass
    expect(pitches('roots', ['C/E'])).toEqual(['E2', 'E2']);
    expect(pitches('root_fifth', ['C/E'])).toEqual(['E2', 'G1']);
    expect(pitches('root_fifth', ['C/G'])).toEqual(['G1', 'C2']);
  });

  it('goes up the chord from the written bass', () => {
    expect(pitches('arpeggio', ['C/E'])).toEqual(['E2', 'G2', 'C3', 'G2']);
    expect(pitches('arpeggio', ['Am/C'])).toEqual(['C2', 'E2', 'A2', 'C3']);
    expect(pitches('arpeggio', ['E7/B'])).toEqual(['B1', 'D2', 'E2', 'G#2']);
    // A bass from outside the chord comes before the whole of it
    expect(pitches('arpeggio', ['Dm7/G'])).toEqual(['G1', 'D2', 'F2', 'A1']);
  });

  it('leads the walking bass to the bass written in the next chord', () => {
    const [, , , last] = pitches('walking', ['C', 'G/B']);
    expect(['A#1', 'C2']).toContain(last);
  });

  it('names the written bass as it was written, and only takes notes for one', () => {
    expect(pitches('roots', ['C/Bb'])).toEqual(['Bb1', 'Bb1']);
    expect(pitches('roots', ['Fm/Ab'])[0]).toMatch(/^Ab/);
    expect(pitches('roots', ['C7/9'])).toEqual(['C2', 'C2']);
    expect(pitches('arpeggio', ['C/C'])).toEqual(pitches('arpeggio', ['C']));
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
    const plain = qualities.flatMap((quality) => MUSICAL_KEYS.map((root) => `${root}${quality}`));
    // Over a 9th, a 3rd, a 4th, a 5th and a 7th
    const slashed = [2, 3, 5, 7, 10].flatMap((up) =>
      MUSICAL_KEYS.map((root, i) => `${root}m7/${MUSICAL_KEYS[(i + up) % 12]}`),
    );
    const chords = [...plain, ...slashed];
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
