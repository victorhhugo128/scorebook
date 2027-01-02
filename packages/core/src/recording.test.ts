import { describe, expect, it } from 'vitest';
import {
  EmptySongError,
  songFromRecording,
  type HeardNote,
  type RecordingSongOptions,
} from './importers/recording.js';
import { reviewMarks } from './note-edit.js';
import { validateEpartYaml } from './validator.js';

/** Notes at 120 BPM, a sixteenth every 0.125 s, with the first beat at one second. */
function heard(slot: number, length: number, midi: number, change: Partial<HeardNote> = {}): HeardNote {
  const start = 1 + slot * 0.125;
  return {
    start,
    end: start + length * 0.125,
    midi,
    agreed: true,
    kind: 'attack',
    rise: 8,
    brightness: 8,
    ...change,
  };
}

function write(notes: HeardNote[], time = '4/4', options: Partial<RecordingSongOptions> = {}) {
  const song = songFromRecording(notes, {
    title: 'Música "nova"',
    artist: 'Alguém',
    instrument: 'bass_4_eadg',
    time,
    recording: { file: 'nova.wav', bpm: 120, offset: 1 },
    ...options,
  });
  const { document, errors } = validateEpartYaml(song.yaml);
  expect(errors).toEqual([]);
  // Where to play them is tested apart
  const rows = document!.measures.map((m) => m.notesRaw?.replace(/@[A-G]\d+/g, ''));
  return { ...song, document: document!, rows };
}

const WAVER = { rise: 0.2, brightness: -1 };
const UNSURE = { rise: 2, brightness: 1 };

describe('song from a recording', () => {
  it('describes the song and lines up the recording', () => {
    const { document } = write([heard(0, 4, 38)]);
    expect(document).toMatchObject({
      title: 'Música "nova"',
      artist: 'Alguém',
      status: 'learning',
      recording: { file: 'nova.wav', bpm: 120, offset: 1 },
    });
  });

  it('holds a long note that only wavers, and repeats one that was plucked again', () => {
    expect(write([heard(0, 7, 38), heard(7, 1, 38, WAVER), heard(8, 8, 38, WAVER)]).rows).toEqual([
      'D2/1',
    ]);
    expect(write([heard(0, 8, 38), heard(8, 8, 38)]).rows).toEqual(['D2/2 D2']);
  });

  it('keeps the exact tempo of the recording, and a whole one to practice', () => {
    const recording = { file: 'nova.wav', bpm: 120.1, offset: 1 };
    const { document } = write([heard(0, 4, 38)], '4/4', { recording });
    expect(document.recording?.bpm).toBe(120.1);
    expect(document.tempo.default).toBe(120);
  });

  it('keeps a doubtful second attack, marked, when nothing else can settle it', () => {
    const { document, rows, review } = write([heard(0, 8, 38), heard(8, 8, 38, UNSURE)]);
    expect(rows).toEqual(['D2/2 D2']);
    expect(review).toBe(1);
    expect(reviewMarks(document)).toEqual([96]);
  });

  it('settles the doubt by the other times the same measure was played', () => {
    const plucked = (at: number) => [heard(at, 8, 38), heard(at + 8, 8, 38)];
    const { rows, review } = write([
      ...plucked(0),
      ...plucked(16),
      heard(32, 8, 38),
      heard(40, 8, 38, UNSURE),
    ]);
    expect(rows).toEqual(Array.from({ length: 3 }, () => 'D2/2 D2'));
    expect(review).toBe(0);
  });

  it('reads eighths played loosely as eighths, but keeps the sixteenths between two of them', () => {
    expect(write([heard(0, 2, 38), heard(2.6, 1.4, 40), heard(4, 12, 41)]).rows).toEqual([
      'D2/8 E2 F2/2.',
    ]);
    expect(write([heard(0, 1, 38), heard(1, 1, 40), heard(2, 14, 41)]).rows[0]).toMatch(
      /^D2\/16 E2 F2/,
    );
  });

  it('ignores a delay common to all attacks and what comes before the first beat', () => {
    const late = [0, 4, 8, 12].map((slot) => heard(slot + 0.2, 4, 38 + slot / 4));
    const song = write([heard(-3, 1, 33), ...late]);
    expect(song.document.recording?.offset).toBeCloseTo(1.025);
    expect(song.rows).toEqual(['D2/4 D#2 E2 F2']);
  });

  it('keeps a repeated note in one place of the neck', () => {
    const riff = [31, 38, 42, 43, 42, 38].map((midi, i) => heard(i * 2, 2, midi));
    const { document } = write(riff);
    const places = document.measures[0].events.flatMap((e) =>
      e.pitch === 'D2' ? [`${e.position?.string}${e.position?.fret}`] : [],
    );
    expect(new Set(places).size).toBe(1);
  });

  it('plays in the part of the neck that was chosen', () => {
    const riff = [45, 40, 42, 38, 33, 35, 38].map((midi, i) => heard(i * 2, 2, midi));
    const frets = (range?: [number, number]) =>
      write(riff, '4/4', { frets: range }).document.measures[0].events.flatMap(({ position }) =>
        position ? [position.fret] : [],
      );
    expect(Math.min(...frets([4, 9]))).toBeGreaterThanOrEqual(4);
    expect(Math.max(...frets([4, 9]))).toBeLessThanOrEqual(9);
    expect(Math.max(...frets([0, 5]))).toBeLessThanOrEqual(5);
    // What is not there is played where it is
    const low = write([heard(0, 4, 28)], '4/4', { frets: [4, 9] });
    expect(low.document.measures[0].events[0].position).toEqual({ string: 'E', fret: 0 });
  });

  describe('notes that were not plucked', () => {
    const LEGATO = { kind: 'legato', rise: 0, brightness: -1 } as const;
    const notesOf = (notes: HeardNote[], options?: Partial<RecordingSongOptions>) => {
      const song = write(notes, '4/4', options);
      return { ...song, notes: song.document.measures.map((m) => m.notesRaw) };
    };

    it('are hammered when the pitch jumped and slid when it passed over the frets, always to be checked', () => {
      const song = write([
        heard(0, 4, 38),
        heard(4, 4, 40, { ...LEGATO, glided: false }),
        heard(8, 4, 43, { ...LEGATO, glided: true }),
        heard(12, 2, 40, { ...LEGATO, glided: true }),
        heard(14, 2, 38, { ...LEGATO, glided: false }),
      ]);
      expect(song.rows).toEqual(['D2/4 E2[h] G2[/] E2/8[\\] D2[p]']);
      expect(song.review).toBe(4);
      expect(reviewMarks(song.document)).toEqual([48, 96, 144, 168]);
    });

    it('stay on the string of the one before, wherever that is', () => {
      const { notes } = notesOf(
        [heard(0, 4, 38), heard(4, 4, 43, LEGATO), heard(8, 8, 45, LEGATO)],
        { frets: [4, 9] },
      );
      const strings = [...notes[0]!.matchAll(/@([A-G])/g)].map((m) => m[1]);
      expect(new Set(strings).size).toBe(1);
      expect(notes[0]).toMatch(/\[h\].*\[h\]/);
    });

    it('are hammered in the results from before slides were told apart', () => {
      expect(write([heard(0, 8, 38), heard(8, 8, 40, LEGATO)]).rows).toEqual(['D2/2 E2[h]']);
    });

    it('do not slide out of an open string, nor come out of a rest', () => {
      const open = write([heard(0, 8, 28), heard(8, 8, 30, { ...LEGATO, glided: true })]);
      expect(open.rows).toEqual(['E1/2 F#1[h]']);
      const rest = write([heard(0, 4, 38), heard(8, 8, 40, { ...LEGATO, glided: true })]);
      expect(rest.rows).toEqual(['D2/4 r E2/2']);
    });
  });

  it('writes two notes struck together on strings within reach, to be checked', () => {
    const song = write([
      heard(0, 4, 31, { second: 47 }),
      heard(4, 4, 33, { second: 40 }),
      heard(8, 8, 38),
    ]);
    expect(song.rows).toEqual(['G1/4+B2 A1+E2 D2/2']);
    expect(reviewMarks(song.document)).toEqual([0, 48]);
    for (const { chordNotes, position } of song.document.measures[0].events.slice(0, 2)) {
      const [other] = chordNotes!;
      expect(other.position!.string).not.toBe(position!.string);
      const frets = [position!.fret, other.position!.fret].filter((fret) => fret > 0);
      expect(Math.max(...frets) - Math.min(...frets)).toBeLessThanOrEqual(4);
    }
    // No hand could play these two, so the lower one stays, still in doubt
    const far = write([heard(0, 16, 29, { second: 50 })]);
    expect(far.rows).toEqual(['F1/1']);
    expect(far.review).toBe(1);
  });

  it('names the notes as the key they seem to be in', () => {
    const rowsOf = (...pitches: number[]) => write(pitches.map((midi, i) => heard(i * 4, 4, midi))).rows;
    expect(rowsOf(36, 39, 43, 46)).toEqual(['C2/4 Eb2 G2 Bb2']);
    expect(rowsOf(33, 37, 40, 42)).toEqual(['A1/4 C#2 E2 F#2']);
  });

  it('counts the notes the instrument does not have, but not the noise before the first beat', () => {
    // B0, D1 and C5 around an E1 and an A1
    const notes = [heard(-4, 2, 23), heard(0, 4, 28), heard(4, 4, 26), heard(8, 4, 23)];
    const four = write([...notes, heard(12, 2, 33), heard(14, 2, 72)]);
    expect(four).toMatchObject({ notes: 2, tooLow: 2, tooHigh: 1 });
    expect(write(notes, '4/4', { instrument: 'bass_5_beadg' })).toMatchObject({
      notes: 3,
      tooLow: 0,
      tooHigh: 0,
    });
  });

  it('works in other time signatures and refuses silence', () => {
    expect(write([heard(0, 12, 38), heard(12, 12, 40)], '3/4').rows).toEqual(['D2/2.', 'E2/2.']);
    expect(() => write([])).toThrow(EmptySongError);
  });
});
