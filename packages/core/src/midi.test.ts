import midiPkg from '@tonejs/midi';
import type { Midi as MidiType } from '@tonejs/midi';
import { describe, expect, it } from 'vitest';
import {
  formatMidiInspectionSummary,
  inspectMidiBuffer,
  type MidiInspectOptions,
} from './importers/midi.js';
import { validateEpartYaml } from './validator.js';

const MidiCtor =
  (midiPkg as unknown as { Midi?: typeof MidiType }).Midi ??
  (midiPkg as unknown as typeof MidiType);

/** Start and length in quarters, and pitch. */
type Note = readonly [beat: number, length: number, midi: number];

interface Track {
  name: string;
  program?: number;
  notes: readonly Note[];
}

const BASS = 33;
const AM = [57, 60, 64];
const C = [60, 64, 67];
const G = [55, 59, 62];
const chord = (beat: number, length: number, pitches: readonly number[]) =>
  pitches.map((midi): Note => [beat, length, midi]);

function makeMidi(tracks: readonly Track[], time: [number, number] = [4, 4]): MidiType {
  const midi = new MidiCtor();
  midi.header.setTempo(120);
  midi.header.timeSignatures.push({ ticks: 0, timeSignature: time });
  const { ppq } = midi.header;
  tracks.forEach(({ name, program = 0, notes }, channel) => {
    const track = midi.addTrack();
    track.name = name;
    track.instrument.number = program;
    track.channel = channel;
    for (const [beat, length, pitch] of notes) {
      track.addNote({
        midi: pitch,
        ticks: Math.round(beat * ppq),
        durationTicks: Math.round(length * ppq),
        velocity: 0.8,
      });
    }
  });
  return midi;
}

function inspect(tracks: readonly Track[], time?: [number, number], options?: MidiInspectOptions) {
  const report = inspectMidiBuffer(makeMidi(tracks, time).toArray(), options);
  const lines = report.measures.map((m) => m.bassTokens);
  // Whatever comes out must be ready for a study
  const yaml = [
    `title: T\ninstrument: bass_5_beadg\ntime: ${report.timeSignature.raw}\nmeasures:`,
    ...lines.map((line) => `  - notes: "${line}"`),
  ].join('\n');
  expect(validateEpartYaml(yaml).errors).toEqual([]);
  return { report, lines, chords: report.measures.map((m) => m.estimatedChord) };
}

describe('MIDI notes and barlines', () => {
  it('ties a note held into the next measure, and its harmony goes along', () => {
    const { report, lines, chords } = inspect([
      { name: 'Bass', program: BASS, notes: [[0, 8, 33]] },
      { name: 'Pad', notes: chord(0, 8, AM) },
    ]);
    expect(lines).toEqual(['A1/1_', 'A1/1']);
    expect(chords).toEqual(['Am', 'Am']);
    expect(report.measures.map((m) => m.bassNotes)).toEqual([
      [{ beat: 0, durationBeats: 4, midi: 33, pitch: 'A1' }],
      [{ beat: 0, durationBeats: 4, midi: 33, pitch: 'A1', held: true }],
    ]);
  });

  it('keeps an anticipation, whose chord belongs to the measure it leads to', () => {
    const { lines, chords } = inspect([
      { name: 'Bass', program: BASS, notes: [[0, 3.5, 33], [3.5, 4.5, 36]] },
      { name: 'Keys', notes: [...chord(0, 3.5, AM), ...chord(3.5, 4.5, C)] },
    ]);
    expect(lines).toEqual(['A1/2_ A1/4. C2/8_', 'C2/1']);
    expect(chords).toEqual(['Am', 'CM']);
  });

  it('puts a chord played a little before the barline in the measure of its bass', () => {
    const early = (measure: number, pitches: readonly number[]) =>
      chord(Math.max(0, measure * 4 - 0.02), 3.9, pitches);
    const { lines, chords } = inspect([
      { name: 'Bass', program: BASS, notes: [...early(0, [33]), ...early(1, [36]), ...early(2, [31])] },
      { name: 'Keys', notes: [...early(0, AM), ...early(1, C), ...early(2, G)] },
    ]);
    expect(lines).toEqual(['A1/1', 'C2/1', 'G1/1']);
    expect(chords).toEqual(['Am', 'CM', 'GM']);
  });

  it('does not add a chord released a little late to the next measure, nor a measure for it', () => {
    const { chords } = inspect([
      { name: 'Bass', program: BASS, notes: [[0, 4, 33], [4, 4.02, 31]] },
      { name: 'Keys', notes: [...chord(0, 4.3, AM), ...chord(4, 4.02, G)] },
    ]);
    expect(chords).toEqual(['Am', 'GM']);
  });

  it('works in compound time and with notes on top of each other', () => {
    expect(
      inspect([{ name: 'Bass', program: BASS, notes: [[0, 1.5, 33], [1.5, 3, 40], [4.5, 1.5, 33]] }], [6, 8])
        .lines,
    ).toEqual(['A1/4. E2_', 'E2/4. A1']);
    expect(
      inspect([{ name: 'Bass', program: BASS, notes: [[0, 4, 40], [0, 4, 28], [2, 2, 33]] }]).lines,
    ).toEqual(['E1/2 A1']);
  });
});

describe('names of the notes of a MIDI file', () => {
  const bass = (...pitches: number[]): Track => ({
    name: 'Bass',
    program: BASS,
    notes: pitches.map((midi, i): Note => [i, 1, midi]),
  });
  const BB = [58, 62, 65];
  const A7 = [57, 61, 64, 67];
  const DM = [57, 62, 65];
  const CM = [60, 63, 67];

  it('follow the key that the notes seem to be in, and so do the chords', () => {
    const minor = inspect([
      bass(34, 34, 34, 34, 33, 37, 40, 33, 38, 38, 38, 38),
      { name: 'Pad', notes: [...chord(0, 4, BB), ...chord(4, 4, A7), ...chord(8, 4, DM)] },
    ]);
    // The flat of the key and the raised 7th, side by side
    expect(minor.lines).toEqual(['Bb1/4 Bb1 Bb1 Bb1', 'A1/4 C#2 E2 A1', 'D2/4 D2 D2 D2']);
    expect(minor.chords[0]).toMatch(/^Bb/);

    const flats = inspect([bass(36, 39, 43, 46), { name: 'Pad', notes: chord(0, 4, CM) }]);
    expect(flats.lines).toEqual(['C2/4 Eb2 G2 Bb2']);
    const sharps = inspect([bass(33, 37, 40, 42, 38, 42, 45, 44)]);
    expect(sharps.lines).toEqual(['A1/4 C#2 E2 F#2', 'D2/4 F#2 A2 G#2']);
    expect(sharps.report.tracks[0].maxPitch).toBe('A2');
  });

  it('follow the key the file gives, unless it is the C major of who did not choose one', () => {
    /** With so many sharps or, below zero, flats. */
    const named = (accidentals: number, scale: 'major' | 'minor', ...pitches: number[]) => {
      const midi = makeMidi([bass(...pitches)]);
      midi.header.keySignatures.push({ ticks: 0, key: 'C', scale });
      const bytes = midi.toArray();
      // The library reads the number of accidentals right, but writes another
      const at = bytes.findIndex((b, i) => b === 0xff && bytes[i + 1] === 0x59);
      bytes[at + 3] = accidentals & 0xff;
      return inspectMidiBuffer(bytes).measures[0].bassTokens;
    };
    expect(named(-4, 'major', 42, 42, 42, 42)).toBe('Gb2/4 Gb2 Gb2 Gb2');
    expect(named(4, 'major', 42, 42, 42, 42)).toBe('F#2/4 F#2 F#2 F#2');
    // D minor
    expect(named(-1, 'minor', 34, 37, 38, 38)).toBe('Bb1/4 C#2 D2 D2');
    expect(named(0, 'minor', 36, 39, 43, 46)).toBe('C2/4 D#2 G2 A#2');
    expect(named(0, 'major', 36, 39, 43, 46)).toBe('C2/4 Eb2 G2 Bb2');
  });
});

describe('the bass track of a MIDI file', () => {
  const line: Note[] = [[0, 1, 40], [1, 1, 43], [2, 1, 45], [3, 1, 47]];
  const low: Note[] = [[0, 0.1, 36], [1, 0.1, 36], [2, 0.1, 36], [3, 0.1, 36]];
  const chosen = (...tracks: Track[]) => {
    const { selectedBassTrackIndex, tracks: found } = inspect(tracks).report;
    return found[selectedBassTrackIndex!].name;
  };

  it('is the one that says so, even when another goes lower', () => {
    const bass = { name: 'Bass', program: BASS, notes: line };
    expect(chosen(bass, { name: 'Kick', notes: low })).toBe('Bass');
    expect(chosen({ name: 'Piano LH', notes: low }, bass)).toBe('Bass');
    expect(chosen({ name: 'Bass Drum', notes: low }, bass)).toBe('Bass');
    expect(chosen({ name: 'Piano LH', notes: low }, { name: 'Baixo', notes: line })).toBe('Baixo');
    expect(chosen({ name: 'Kick', notes: low }, { name: 'Faixa 2', program: BASS, notes: line })).toBe(
      'Faixa 2',
    );
  });

  it('is the lowest one when none says so, or when several do', () => {
    const high = chord(0, 4, C);
    expect(chosen({ name: 'Keys', notes: high }, { name: 'Left', notes: line })).toBe('Left');
    expect(
      chosen(
        { name: 'Bass solo', program: BASS, notes: high },
        { name: 'Bass', program: BASS, notes: line },
      ),
    ).toBe('Bass');
  });
});

describe('the grid of a MIDI file', () => {
  /** Notes that begin at these places, each held until the next one, in a measure of 4/4. */
  const played = (...beats: number[]) => {
    const notes = beats.map((beat, i): Note => [beat, (beats[i + 1] ?? 4) - beat, 33]);
    return inspect([{ name: 'Bass', program: BASS, notes }]).lines;
  };
  const times = (count: number, place: (index: number) => number) =>
    Array.from({ length: count }, (_, i) => place(i));

  it('has triplets where the notes are closer to them', () => {
    expect(played(...times(12, (i) => i / 3))).toEqual([['A1/8t', ...Array(11).fill('A1')].join(' ')]);
    const shuffle = times(8, (i) => Math.floor(i / 2) + (i % 2) * (2 / 3));
    expect(played(...shuffle)).toEqual(['A1/4t A1/8t A1/4t A1/8t A1/4t A1/8t A1/4t A1/8t']);
    // Only in the beat that has them
    expect(played(0, 1, 4 / 3, 5 / 3, 2, 2.75, 3)).toEqual(['A1/4 A1/8t A1 A1 A1/8. A1/16 A1/4']);
  });

  it('has sixteenths for the rest, even when they are not played exactly', () => {
    const loose = times(16, (i) => i / 4 + [0, 0.03, -0.03, 0.02, -0.02][i % 5]);
    expect(played(...times(16, (i) => i / 4))).toEqual([['A1/16', ...Array(15).fill('A1')].join(' ')]);
    expect(played(...loose)).toEqual([['A1/16', ...Array(15).fill('A1')].join(' ')]);
    expect(played(0, 0.72, 1, 1.72, 2, 2.5, 3)).toEqual(['A1/8. A1/16 A1/8. A1/16 A1/8 A1 A1/4']);
    expect(played(...times(12, (i) => i / 3 + [0.02, -0.02][i % 2]))).toEqual([
      ['A1/8t', ...Array(11).fill('A1')].join(' '),
    ]);
  });

  it('keeps rests between triplets that are played short', () => {
    const notes = [0, 2 / 3, 1, 5 / 3].map((beat): Note => [beat, 0.3, 33]);
    expect(inspect([{ name: 'Bass', program: BASS, notes }]).lines).toEqual([
      'A1/8t r A1 A1 r A1 r/2',
    ]);
  });
});

describe('what the report of a MIDI file cannot show', () => {
  const steady = (): MidiType =>
    makeMidi([{ name: 'Bass', program: BASS, notes: Array.from({ length: 14 }, (_, i) => [i, 1, 33]) }]);
  const read = (midi: MidiType) => {
    const report = inspectMidiBuffer(midi.toArray());
    return { report, summary: formatMidiInspectionSummary(report) };
  };

  it('is said when the time signature or the tempo changes along the way', () => {
    const midi = steady();
    const { ppq } = midi.header;
    midi.header.timeSignatures.push({ ticks: 8 * ppq, timeSignature: [3, 4] });
    midi.header.tempos.push({ ticks: 8 * ppq, bpm: 90 }, { ticks: 12 * ppq, bpm: 100 });
    midi.header.update();
    const { report, summary } = read(midi);
    expect(report).toMatchObject({ bpm: 120, timeSignature: { raw: '4/4' } });
    expect(report.warnings).toEqual([
      'The time signature changes to 3/4 in measure 3, but all measures were read as 4/4: ' +
        'from there on, the barlines are not where they should be.',
      'The tempo changes 2 times (90 BPM in measure 3, 100 BPM in measure 4), but only the first one is given.',
    ]);
    for (const warning of report.warnings) expect(summary).toContain(`**Warning:** ${warning}`);
  });

  it('is nothing when they are only repeated, or change after the last note', () => {
    const midi = steady();
    const { ppq } = midi.header;
    midi.header.timeSignatures.push({ ticks: 4 * ppq, timeSignature: [4, 4] });
    midi.header.tempos.push({ ticks: 4 * ppq, bpm: 120.2 }, { ticks: 40 * ppq, bpm: 60 });
    midi.header.update();
    const { report, summary } = read(midi);
    expect(report.warnings).toEqual([]);
    expect(summary).not.toContain('Warning');
  });

  it('does not list every step of a tempo that never stands still', () => {
    const midi = steady();
    const { ppq } = midi.header;
    for (let i = 1; i < 14; i++) midi.header.tempos.push({ ticks: i * ppq, bpm: 120 + i });
    midi.header.update();
    const [warning] = read(midi).report.warnings;
    expect(warning).toContain('changes 13 times (121 BPM in measure 1, 122 BPM in measure 1, 123 BPM');
    expect(warning).toContain('…');
    expect(warning).not.toContain('125 BPM');
  });
});

describe('a MIDI file without notes', () => {
  it('lasts no time at all', () => {
    const report = inspectMidiBuffer(makeMidi([]).toArray());
    expect(report).toMatchObject({ durationSeconds: 0, totalMeasures: 1 });
    expect(formatMidiInspectionSummary(report)).toContain('**Duration:** 0s');
  });
});
