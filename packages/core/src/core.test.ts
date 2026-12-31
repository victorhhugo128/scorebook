import midiPkg from '@tonejs/midi';
import type { Midi as MidiType } from '@tonejs/midi';
import { describe, expect, it } from 'vitest';
import {
  capitalizeChords,
  analyzeChordFunction,
  analyzeProgression,
  BACKING_STYLE_LIST,
  buildBackingYamlFromChords,
  buildFretboardMap,
  buildPresetBackingYaml,
  buildPresetProgression,
  findPositionsForPitch,
  formatMidiInspectionSummary,
  fretToMidi,
  generateBackingEvents,
  generateChordProgression,
  generateCompVoicing,
  generateGuideBassEvents,
  getInstrument,
  inferProgressionScales,
  inferScaleForChord,
  inspectMidiBuffer,
  midiToPitch,
  MUSICAL_KEYS,
  parseChordProgression,
  parseChordSpecs,
  parseKeyCenter,
  parseNoteTokens,
  pitchToMidi,
  PROGRESSION_PRESETS,
  resolveChord,
  resolveScale,
  suggestPosition,
  toDisplayPitch,
  transposeProgressionToKey,
  validateEpartYaml,
} from './index.js';
import {
  DEGREES,
  PHRASES,
  RELATED_TWO,
  type HarmonyLevel,
  type HarmonyMode,
} from './importers/harmony-vocabulary.js';

const MidiCtor =
  (midiPkg as unknown as { Midi?: typeof MidiType }).Midi ??
  (midiPkg as unknown as typeof MidiType);

describe('instruments', () => {
  it('defines 5-string BEADG and 4-string EADG profiles accurately', () => {
    const bass5 = getInstrument('bass_5_beadg');
    const bass4 = getInstrument('bass_4_eadg');

    expect(bass5.strings.map((s) => `${s.name}:${s.openPitch}`)).toEqual([
      'B:B0',
      'E:E1',
      'A:A1',
      'D:D2',
      'G:G2',
    ]);
    expect(bass4.strings.map((s) => `${s.name}:${s.openPitch}`)).toEqual([
      'E:E1',
      'A:A1',
      'D:D2',
      'G:G2',
    ]);
    expect(bass5.displayOctaveShift).toBe(1);
    expect(bass5.frets).toBe(24);
  });

  it('converts fret <-> MIDI <-> pitch and transposes 8vb display pitch', () => {
    expect(fretToMidi('bass_5_beadg', 'B', 0)).toBe(23);
    expect(fretToMidi('bass_5_beadg', 'B', 5)).toBe(28);
    expect(midiToPitch(28)).toBe('E1');
    expect(fretToMidi('bass_5_beadg', 'A', 5)).toBe(pitchToMidi('D2'));
    expect(toDisplayPitch('bass_5_beadg', 'D2')).toBe('D3');
    expect(toDisplayPitch('bass_5_beadg', 'B0')).toBe('B1');
  });

  it('finds all positions for a pitch and suggests nearest position to anchor', () => {
    const positions5 = findPositionsForPitch('bass_5_beadg', 'D2');
    expect(positions5.map((p) => `${p.string}${p.fret}`)).toEqual(['B15', 'E10', 'A5', 'D0']);

    const positions4 = findPositionsForPitch('bass_4_eadg', 'B0');
    expect(positions4).toEqual([]);

    const suggested = suggestPosition('bass_5_beadg', 'D2', 6);
    expect(suggested).toMatchObject({ string: 'A', fret: 5 });
  });
});

describe('token-parser', () => {
  it('parses pitch-first tokens with duration carry-over, fingers, techniques, and ties', () => {
    const res = parseNoteTokens('D2/8@A5:1 F2@A8:4[h] r/4 x/16@E5[.] C2/8.@E8:4_');
    expect(res.errors).toEqual([]);
    expect(res.tokens).toHaveLength(5);

    expect(res.tokens[0]).toMatchObject({
      kind: 'note',
      pitch: 'D2',
      position: { string: 'A', fret: 5 },
      finger: 1,
      durationInherited: false,
    });
    expect(res.tokens[0].duration.beats).toBeCloseTo(0.5);

    // Carry-over from /8
    expect(res.tokens[1]).toMatchObject({
      kind: 'note',
      pitch: 'F2',
      durationInherited: true,
      techniques: ['h'],
    });
    expect(res.tokens[1].duration.beats).toBeCloseTo(0.5);

    expect(res.tokens[2]).toMatchObject({ kind: 'rest' });
    expect(res.tokens[3]).toMatchObject({ kind: 'ghost', techniques: ['.'] });
    expect(res.tokens[4]).toMatchObject({ kind: 'note', tie: true });
    expect(res.tokens[4].duration.beats).toBeCloseTo(0.75);
  });

  it('parses position-first tokens and triplet durations', () => {
    const res = parseNoteTokens('@B5/8t:1 @B7:3 @B8:4');
    expect(res.errors).toEqual([]);
    expect(res.tokens).toHaveLength(3);
    expect(res.tokens[0].positionFirst).toBe(true);
    expect(res.tokens[0].position).toEqual({ string: 'B', fret: 5 });
    const totalBeats = res.tokens.reduce((acc, t) => acc + t.duration.beats, 0);
    expect(totalBeats).toBeCloseTo(1.0, 5);
  });

  it('reports invalid syntax, duration, finger, and technique', () => {
    const res = parseNoteTokens('D2/7@A5 @Z5/4 D2/4:9 D2/4[bad]');
    expect(res.errors.length).toBe(4);
  });
});

describe('harmony & voicings', () => {
  it('builds fretboard map colored by chord and scale roles', () => {
    const chord = resolveChord('Dm7');
    const scale = resolveScale('D dorian');
    const map = buildFretboardMap('bass_5_beadg', chord, scale, 12);

    const d2AtA5 = map.find((h) => h.string === 'A' && h.fret === 5);
    const f2AtA8 = map.find((h) => h.string === 'A' && h.fret === 8);
    const a2AtD7 = map.find((h) => h.string === 'D' && h.fret === 7);
    const c3AtG5 = map.find((h) => h.string === 'G' && h.fret === 5);
    const e2AtA7 = map.find((h) => h.string === 'A' && h.fret === 7);

    expect(d2AtA5).toMatchObject({ degree: 'R', role: 'root' });
    expect(f2AtA8).toMatchObject({ degree: 'b3', role: 'third' });
    expect(a2AtD7).toMatchObject({ degree: '5', role: 'fifth' });
    expect(c3AtG5).toMatchObject({ degree: 'b7', role: 'seventh' });
    expect(e2AtA7).toMatchObject({ degree: '2', role: 'scale' });
  });

  it('names the notes of the neck as the chord and the scale do', () => {
    const namesOf = (chord: string, scale?: string) => {
      const map = buildFretboardMap(
        'bass_5_beadg',
        resolveChord(chord),
        scale ? resolveScale(scale) : undefined,
      );
      // The name and the place always agree
      for (const { pitch, midi } of map) expect(pitchToMidi(pitch), pitch).toBe(midi);
      return [...new Set(map.map((h) => h.pitchClass))].sort();
    };
    expect(namesOf('A7', 'A phrygian dominant')).toEqual(['A', 'Bb', 'C#', 'D', 'E', 'F', 'G']);
    expect(namesOf('D7', 'D phrygian dominant')).toEqual(['A', 'Bb', 'C', 'D', 'Eb', 'F#', 'G']);
    expect(namesOf('C7(#9)')).toEqual(['Bb', 'C', 'D#', 'E', 'G']);
    // Names like Cb and E#, or with two accidentals, are avoided in the whole app
    expect(namesOf('Db7', 'Db mixolydian')).toEqual(['Ab', 'B', 'Bb', 'Db', 'Eb', 'F', 'Gb']);
    expect(namesOf('Cdim7')).toEqual(['A', 'C', 'Eb', 'Gb']);
  });

  it('generates comp voicings strictly within C3-G4 (MIDI 48-67) with smooth voice leading', () => {
    const dm7 = generateCompVoicing(resolveChord('Dm7'));
    const g7 = generateCompVoicing(resolveChord('G7'), dm7);
    const cmaj7 = generateCompVoicing(resolveChord('Cmaj7'), g7);

    for (const v of [dm7, g7, cmaj7]) {
      expect(v.length).toBeGreaterThanOrEqual(3);
      for (const note of v) {
        expect(note.midi).toBeGreaterThanOrEqual(48);
        expect(note.midi).toBeLessThanOrEqual(67);
      }
    }

    const avg = (v: typeof dm7) => v.reduce((a, n) => a + n.midi, 0) / v.length;
    expect(Math.abs(avg(g7) - avg(dm7))).toBeLessThan(6);
    expect(Math.abs(avg(cmaj7) - avg(g7))).toBeLessThan(6);
  });

  it('keeps the 3rd, the 7th and the written tensions in the comp voicing', () => {
    const chroma = (note: string) => pitchToMidi(`${note.replace(/\d+$/, '')}4`)! % 12;
    const voiced = (symbol: string) =>
      generateCompVoicing(resolveChord(symbol)).map((note) => chroma(note.pitch)).sort((a, b) => a - b);
    const chromas = (notes: string) => notes.split(' ').map(chroma).sort((a, b) => a - b);

    expect(voiced('G7(b9/b13)')).toEqual(chromas('B F Ab Eb'));
    expect(voiced('G13')).toEqual(chromas('B F A E'));
    expect(voiced('C7(#11)')).toEqual(chromas('C E Bb F#'));
    expect(voiced('C9')).toEqual(chromas('C E Bb D'));
    expect(voiced('C11')).toEqual(chromas('C Bb D F'));
    expect(voiced('Cmaj13#11')).toEqual(chromas('E B F# A'));
    // The root would clash with the b9
    expect(voiced('C7(b9)')).toEqual(chromas('E G Bb Db'));
    // A written bass is left to the bass
    expect(voiced('Dm7/G')).toEqual(chromas('D F A C'));
    expect(voiced('G7(9)/B')).toEqual(chromas('G B F A'));
    // Up to four notes, everything sounds
    expect(voiced('C')).toEqual(chromas('C E G'));
    expect(voiced('C7')).toEqual(chromas('C E G Bb'));
    expect(voiced('C/D')).toEqual(chromas('D C E G'));
  });
});

describe('chord notation used in Brazil', () => {
  it.each([
    ['C7M', 'Cmaj7'],
    ['C7M(9)', 'Cmaj9'],
    ['C7M/9', 'Cmaj9'],
    ['C7M(#5)', 'Cmaj7#5'],
    ['F#7M/A#', 'F#maj7/A#'],
    ['CΔ', 'Cmaj7'],
    ['CΔ7', 'Cmaj7'],
    ['CΔ9', 'Cmaj9'],
    ['CΔ(9)/E', 'Cmaj9/E'],
    ['CmΔ', 'CmM7'],
    ['Cm(7M)', 'CmM7'],
    ['Cm7M', 'CmM7'],
    ['Cm7(b5)', 'Cm7b5'],
    ['Cm7(5-)', 'Cm7b5'],
    ['C°', 'Cdim7'],
    ['Cº', 'Cdim7'],
    ['Bbº7', 'Bbdim7'],
    ['C4', 'Csus4'],
    ['C7/4', 'C7sus4'],
    ['C4/7', 'C7sus4'],
    ['C7(4/9)', 'C9sus4'],
    ['C4/7(9)', 'C9sus4'],
    ['C7/4(b9)', 'C7b9sus'],
    ['C7/9', 'C9'],
    ['C7/9/13', 'C13'],
    ['C7(b9/b13)', 'C7b9b13'],
    ['C7(b13/b9)', 'C7b9b13'],
    ['C7(9-)', 'C7b9'],
    ['C5+', 'Caug'],
    ['C7(5+)', 'C7#5'],
    ['C6/9', 'C69'],
    ['C7(9)/E', 'C9/E'],
  ])('reads %s as %s', (brazilian, international) => {
    const notes = (symbol: string) => [...resolveChord(symbol).notes].sort();
    expect(resolveChord(brazilian)).toMatchObject({ valid: true, symbol: brazilian });
    expect(notes(brazilian)).toEqual(notes(international));
  });

  it('writes roots and basses in capitals, and nothing else', () => {
    expect(capitalizeChords('[a] | c/e | am7/g(2) bb7M(2) |\n| % | f#m7b5 |')).toBe(
      '[a] | C/E | Am7/G(2) Bb7M(2) |\n| % | F#m7b5 |',
    );
    expect(capitalizeChords('c7/bb C7(b9/b13) G7/b9')).toBe('C7/Bb C7(b9/b13) G7/b9');
    expect(capitalizeChords('| Dm7 | xyz | dim |')).toBe('| Dm7 | xyz | dim |');
  });

  it('tells tensions from durations', () => {
    expect(parseChordSpecs('C7(9) F7(13)(2) Dm7(2) G7(4)')).toEqual([
      { symbol: 'C7(9)', explicitBeats: null },
      { symbol: 'F7(13)', explicitBeats: 2 },
      { symbol: 'Dm7', explicitBeats: 2 },
      { symbol: 'G7', explicitBeats: 4 },
    ]);
  });

  it('transposes, analyzes and saves these symbols', () => {
    const chart = '| Dm7(9)(2) G7(b9/b13)(2) | C7M/E | C7/9/13 |';
    expect(transposeProgressionToKey(chart, 'C', 'D')).toBe(
      '| Em7(9)(2) A7(b9/b13)(2) | D7M/F# | D7/9/13 |',
    );
    expect(analyzeChordFunction('C7M', 'C')).toMatchObject({ roman: 'Imaj7', category: 'tonic' });

    const { yaml, invalidChords } = buildBackingYamlFromChords(chart, { key: 'C' });
    expect(invalidChords).toEqual([]);
    const { document, errors } = validateEpartYaml(yaml);
    expect(errors).toEqual([]);
    expect(document!.measures.map((m) => m.chords.map((c) => c.symbol))).toEqual([
      ['Dm7(9)', 'G7(b9/b13)'],
      ['C7M/E'],
      ['C7/9/13'],
    ]);
  });
});

describe('scales inferred in minor keys', () => {
  it('follows the natural minor, with the harmonic minor on the dominant', () => {
    const scales = Object.fromEntries(
      ['Am7', 'Bm7b5', 'Cmaj7', 'Dm7', 'Em7', 'E7', 'E7(b9)', 'Fmaj7', 'G7', 'Am(maj7)', 'Am6'].map(
        (symbol) => [symbol, inferScaleForChord(symbol, 'Am')],
      ),
    );
    expect(scales).toEqual({
      Am7: 'A aeolian',
      Bm7b5: 'B locrian',
      Cmaj7: 'C ionian',
      Dm7: 'D dorian',
      Em7: 'E phrygian',
      E7: 'E phrygian dominant',
      'E7(b9)': 'E phrygian dominant',
      Fmaj7: 'F lydian',
      G7: 'G mixolydian',
      'Am(maj7)': 'A melodic minor',
      Am6: 'A melodic minor',
    });
    expect(inferScaleForChord('E7(13)', 'Am')).toBe('E mixolydian');
  });

  it('gives each dominant the scale of its function', () => {
    const scaleOf = (key: string, chart: string, index = 1) =>
      inferProgressionScales(chart.split(' '), key)[index];
    // Preparing a minor chord or a major one
    expect(scaleOf('C', 'C7M A7 Dm7 G7')).toBe('A phrygian dominant');
    expect(scaleOf('C', 'C7M E7 F7M G7')).toBe('E phrygian dominant');
    expect(scaleOf('C', 'C7M C7 F7M G7')).toBe('C mixolydian');
    expect(scaleOf('C', 'C7M C7 Fm7 G7')).toBe('C phrygian dominant');
    expect(scaleOf('C', 'C7M D7 G7 C7M')).toBe('D mixolydian');
    expect(scaleOf('C', 'C7M E7 A7 D7 G7')).toBe('E mixolydian');
    expect(scaleOf('Am', 'Am7 B7 E7')).toBe('B phrygian dominant');
    expect(scaleOf('C', 'C E Am G')).toBe('E phrygian dominant');
    // Substitutes and borrowed dominants
    expect(scaleOf('C', 'Dm7 Db7 C7M')).toBe('Db lydian dominant');
    expect(scaleOf('C', 'C7M Eb7 Dm7 G7')).toBe('Eb lydian dominant');
    expect(scaleOf('C', 'C7M Bb7 C7M G7')).toBe('Bb lydian dominant');
    expect(scaleOf('C', 'C7M Bb7 Eb7M G7')).toBe('Bb mixolydian');
    // Blues keeps its sound
    expect(inferProgressionScales(['C7', 'F7', 'G7'], 'C')).toEqual([
      'C mixolydian',
      'F mixolydian',
      'G mixolydian',
    ]);
  });

  it('lets written tensions decide the scale', () => {
    const g7 = (tensions: string) => inferScaleForChord(`G7${tensions}`, 'C', { next: 'C7M' });
    expect(g7('')).toBe('G mixolydian');
    expect(g7('(13)')).toBe('G mixolydian');
    expect(g7('(b9)')).toBe('G phrygian dominant');
    expect(g7('(b9/b13)')).toBe('G phrygian dominant');
    expect(g7('(b9/13)')).toBe('G mixolydian b9');
    expect(g7('(#11)')).toBe('G lydian dominant');
    expect(g7('(#5)')).toBe('G whole tone');
    expect(g7('(#5/#9)')).toBe('G altered');
    expect(g7('alt')).toBe('G altered');
    expect(g7('(b9)/B')).toBe('G phrygian dominant');
  });

  it('uses lydian on borrowed major chords and melodic minor on minor sixths', () => {
    expect(['Dbmaj7', 'Ebmaj7', 'Ab', 'Bb7M'].map((s) => inferScaleForChord(s, 'C'))).toEqual([
      'Db lydian',
      'Eb lydian',
      'Ab lydian',
      'Bb lydian',
    ]);
    expect(inferScaleForChord('Fm6', 'C')).toBe('F melodic minor');
    expect(inferScaleForChord('Fm7', 'C')).toBe('F dorian');
    expect(inferScaleForChord('Cm7', 'C')).toBe('C aeolian');
  });

  it('names only scales the engine can draw', () => {
    const qualities = ['', '7', '7M', 'm', 'm7', 'm6', 'm(maj7)', 'm7b5', '°', '7M(#5)', '+', '7/4', '7(b9)'];
    for (const key of ['C', 'Cm', undefined]) {
      for (const root of ['C', 'Db', 'E', 'F#', 'G', 'Bb']) {
        for (const quality of qualities) {
          for (const next of ['F', 'Fm7', 'B7M', undefined]) {
            const scale = inferScaleForChord(`${root}${quality}`, key, { next });
            expect(resolveScale(scale!).valid, `${root}${quality}: ${scale}`).toBe(true);
            const chromas = resolveScale(scale!).notes.map((n) => pitchToMidi(`${n}4`)! % 12);
            const thirds = resolveChord(`${root}${quality}`).notes;
            for (const note of thirds) {
              expect(chromas, `${root}${quality} in ${scale}`).toContain(pitchToMidi(`${note}4`)! % 12);
            }
          }
        }
      }
    }
  });

  it('keeps major keys as they were', () => {
    expect(['Cmaj7', 'Em7', 'Fmaj7', 'G7', 'Bm7b5'].map((s) => inferScaleForChord(s, 'C'))).toEqual([
      'C ionian',
      'E phrygian',
      'F lydian',
      'G mixolydian',
      'B locrian',
    ]);
  });

  it('stays dorian in a dorian vamp, but not when the IV7 is a passing dominant', () => {
    const scales = (chart: string) =>
      parseChordProgression(chart, 'Am').measures.map((m) => m.scale);
    expect(scales('| Am7 | D7 | % |')).toEqual(['A dorian', 'D mixolydian', 'D mixolydian']);
    expect(scales('| Am7 | D7 | G7 | Cmaj7 |')[0]).toBe('A aeolian');

    const { document } = validateEpartYaml(
      'title: T\nmode: backing\ninstrument: bass_5_beadg\nkey: Am\nmeasures:\n  - chord: Am7\n  - chord: D7\n',
    );
    expect(document!.measures[0].chords[0].scale).toBe('A dorian');
  });
});

describe('parser & validator', () => {
  it('parses valid 5-string study, derives position-first pitches, and computes degrees', () => {
    const yaml = `
title: "Teste Completo"
mode: study
instrument: bass_5_beadg
key: C
time: 4/4
tempo: { default: 80, min: 50, max: 130 }
measures:
  - chord: "Dm7(2) G7(2)"
    scale: "D dorian | G mixolydian"
    notes: "D2/4@A5:1 F2@A8:4 G1@B8:4 B1@E7:3"
  - chord: Cmaj7
    notes: "@E8/4:4 @A7:3 @D5:1 @G4:1"
`;
    const res = validateEpartYaml(yaml);
    expect(res.valid).toBe(true);
    expect(res.errors).toEqual([]);
    expect(res.warnings).toEqual([]);
    expect(res.document).toBeDefined();

    const m1 = res.document!.measures[0];
    expect(m1.chords).toHaveLength(2);
    expect(m1.chords[0]).toMatchObject({ symbol: 'Dm7', startBeat: 0, durationBeats: 2 });
    expect(m1.chords[1]).toMatchObject({ symbol: 'G7', startBeat: 2, durationBeats: 2 });
    expect(m1.events.map((e) => e.degree)).toEqual(['R', 'b3', 'R', '3']);

    const m2 = res.document!.measures[1];
    expect(m2.events.map((e) => e.pitch)).toEqual(['C2', 'E2', 'G2', 'B2']);
    expect(m2.events.map((e) => e.displayPitch)).toEqual(['C3', 'E3', 'G3', 'B3']);
    expect(m2.events.map((e) => e.degree)).toEqual(['R', '3', '5', '7']);
  });

  it('reports text that begins with an asterisk, which YAML reads as an alias', () => {
    const yaml = 'title: T\nmode: backing\nmeasures:\n  - chord: C\n    tip: *Importante*\n';
    const { valid, errors } = validateEpartYaml(yaml);
    expect(valid).toBe(false);
    expect(errors).toMatchObject([{ code: 'YAML_SYNTAX', line: 5 }]);
    expect(errors[0].suggestion).toContain('quotes');
    expect(validateEpartYaml(yaml.replace('*Importante*', '"*Importante*"')).valid).toBe(true);
    // One that has its anchor is still good
    const shared = 'title: T\nmode: backing\nmeasures:\n  - { chord: C, tip: &t "x" }\n  - { chord: C, tip: *t }\n';
    expect(validateEpartYaml(shared).document?.measures[1].tip).toBe('x');
  });

  it('names the notes written by position as the key does', () => {
    // Every note of the octave, on the A string
    const names = (key: string, chord = '') =>
      validateEpartYaml(
        `title: T\ninstrument: bass_4_eadg\nkey: ${key}\nmeasures:\n  - ${chord && `chord: ${chord}\n    `}` +
          `notes: "${Array.from({ length: 12 }, (_, fret) => `@A${fret + 1}/8t`).join(' ')}"\n`,
      ).document!.measures[0].events.map((ev) => ev.pitch!.replace(/\d/, ''));
    const altered = (key: string, chord?: string) =>
      names(key, chord).filter((name) => name.length > 1).join(' ');

    for (const key of ['C', 'Am', 'G', 'D', 'F#', 'Em', 'Bm', 'F#m', 'C#m', 'G#m', 'E minor']) {
      expect(altered(key), key).toBe('A# C# D# F# G#');
    }
    for (const key of ['F', 'Bb', 'Gb', 'Cm', 'Fm', 'Bbm', 'Ebm', 'C minor']) {
      expect(altered(key), key).toBe('Bb Db Eb Gb Ab');
    }
    // The raised 7th of the minor keys is a sharp even among flats
    expect(altered('Dm')).toBe('Bb C# Eb Gb Ab');
    expect(altered('Gm')).toBe('Bb Db Eb F# Ab');
    // ...but not in a chord named with a flat
    expect(altered('Dm', 'Eb7')).toBe('Bb Db Eb Gb Ab');
    expect(altered('C', 'Db7')).toBe('Bb Db Eb Gb Ab');
  });

  it('detects pitch <-> fret mismatch and suggests corrections', () => {
    const yaml = `
title: "Erro Pitch Fret"
mode: study
instrument: bass_5_beadg
time: 4/4
measures:
  - notes: "C2/1@A5:1"
`;
    const res = validateEpartYaml(yaml);
    expect(res.valid).toBe(false);
    expect(res.errors).toHaveLength(1);
    expect(res.errors[0].code).toBe('PITCH_FRET_MISMATCH');
    expect(res.errors[0].suggestion).toContain('D2@A5');
    expect(res.errors[0].suggestion).toContain('C2@A3');
  });

  it('detects measure duration mismatch, invalid string on 4-string bass, and unknown chord', () => {
    const yaml = `
title: "Multiplos Erros"
mode: study
instrument: bass_4_eadg
time: 4/4
measures:
  - chord: XyzSuperChord
    notes: "E1/4@B5:1 A1@E5:1 D2@A5:1"
`;
    const res = validateEpartYaml(yaml);
    expect(res.valid).toBe(false);
    const codes = res.errors.map((e) => e.code);
    expect(codes).toContain('UNKNOWN_CHORD');
    expect(codes).toContain('INVALID_STRING');
    expect(codes).toContain('MEASURE_DURATION_MISMATCH');
  });

  it('shares the measure among chords, with or without written beats', () => {
    const chordsOf = (chord: string, time = '4/4') => {
      const { document, errors } = validateEpartYaml(
        `title: Acordes\nmode: backing\ntime: ${time}\nmeasures:\n  - chord: "${chord}"\n`,
      );
      return {
        chords: document!.measures[0].chords.map((c) => [c.symbol, c.startBeat, c.durationBeats]),
        codes: errors.map((e) => e.code),
      };
    };
    expect(chordsOf('Dm7 G7')).toEqual({ chords: [['Dm7', 0, 2], ['G7', 2, 2]], codes: [] });
    expect(chordsOf('Dm7(2) G7 C')).toEqual({
      chords: [['Dm7', 0, 2], ['G7', 2, 1], ['C', 3, 1]],
      codes: [],
    });
    // Beats are those of the time signature: eighths in 6/8
    expect(chordsOf('Dm7(4) G7(2)', '6/8').chords).toEqual([['Dm7', 0, 2], ['G7', 2, 1]]);
    // Written beats must leave room for the chords without them
    for (const chord of ['Dm7(4) G7', 'Dm7(6) G7', 'Dm7(2) G7(2) C']) {
      expect(chordsOf(chord).codes, chord).toEqual(['CHORD_DURATION_MISMATCH']);
    }
    expect(chordsOf('Dm7(3) G7', '3/4').codes).toEqual(['CHORD_DURATION_MISMATCH']);
    expect(chordsOf('Dm7(3) G7')).toMatchObject({ chords: [['Dm7', 0, 3], ['G7', 3, 1]], codes: [] });
    const { errors } = validateEpartYaml(
      'title: T\nmode: backing\nmeasures:\n  - chord: C\n  - chord: "Dm7(4) G7 C"\n',
    );
    expect(errors[0]).toMatchObject({
      measure: 2,
      message: 'Measure 2: the written chord beats sum to 4, which leaves none of 4/4 for G7, C.',
      suggestion: 'Write fewer beats, or the beats of every chord, so that they sum to 4.',
    });
    // An unknown chord still takes its place, and the total is checked first
    expect(chordsOf('Dm7(1) Xyz(1) G7(1)')).toEqual({
      chords: [['Dm7', 0, 1], ['G7', 2, 1]],
      codes: ['CHORD_DURATION_MISMATCH', 'UNKNOWN_CHORD'],
    });
  });

  it('keeps the default tempo between the limits it works out', () => {
    const tempoOf = (tempo: string) =>
      validateEpartYaml(`title: T\nmode: backing\ntempo: ${tempo}\nmeasures:\n  - chord: C\n`).document!
        .tempo;
    for (const bpm of [20, 25, 250, 290, 300]) {
      const { min, max } = tempoOf(`{ default: ${bpm} }`);
      expect(min, `${bpm}`).toBeLessThanOrEqual(bpm);
      expect(max, `${bpm}`).toBeGreaterThanOrEqual(bpm);
    }
    expect(tempoOf('{ default: 100 }')).toEqual({ default: 100, min: 60, max: 160 });
    expect(tempoOf('{ default: 40 }')).toEqual({ default: 40, min: 30, max: 64 });
    expect(tempoOf('{ default: 200 }')).toEqual({ default: 200, min: 120, max: 240 });
  });

  it('emits ergonomic warnings for wide stretch, 16th jump without slide, and bad fingering', () => {
    const yaml = `
title: "Ergonomia"
mode: study
instrument: bass_5_beadg
time: 4/4
measures:
  - notes: "F1/8@E1:1 B1@E7:4 D2/4@A5:0 E1/4@E0:2 F1/4@E1:1"
  - notes: "@A2/16:1 @A12:4 @A12:4 @A12:4  r/4 r/2"
  - notes: "@A5/4:3 @A6:1 @A7:3 @A8:4"
`;
    const res = validateEpartYaml(yaml);
    expect(res.valid).toBe(true);
    const warnCodes = res.warnings.map((w) => w.code);
    expect(warnCodes).toContain('ERGONOMIC_STRETCH');
    expect(warnCodes).toContain('ERGONOMIC_JUMP');
    expect(warnCodes).toContain('ERGONOMIC_FINGERING');
    const messages = res.warnings.map((w) => w.message);
    expect(messages).toContain(
      'Troca de posição rápida, de 6 casas: da casa 1 para a casa 7 na corda E.',
    );
    expect(messages).toContain('Salto rápido de 10 casas: da casa 2 para a casa 12 na corda A.');
  });

  it('does not emit jump warning when slide technique is indicated', () => {
    const yaml = `
title: "Slide Permitido"
mode: study
instrument: bass_5_beadg
time: 4/4
measures:
  - notes: "@A2/16:1[/] @A12:4 @A12:4 @A12:4  r/4 r/2"
`;
    const res = validateEpartYaml(yaml);
    expect(res.valid).toBe(true);
    expect(res.warnings.filter((w) => w.code === 'ERGONOMIC_JUMP')).toHaveLength(0);
  });
});

describe('backing-patterns', () => {
  it('generates deterministic drums and comping events for all styles', () => {
    const styles = ['metronome_only', 'pop_rock', 'bossa', 'funk', 'jazz_swing', 'ballad'] as const;
    for (const style of styles) {
      const yaml = `
title: "Style ${style}"
mode: backing
instrument: bass_5_beadg
time: 4/4
backing:
  style: ${style}
  comp: rhodes
measures:
  - { chord: Dm7 }
  - { chord: G7 }
`;
      const res = validateEpartYaml(yaml);
      expect(res.valid).toBe(true);
      const events = generateBackingEvents(res.document!);
      expect(events.drums.length).toBeGreaterThan(0);
      expect(events.comp.length).toBeGreaterThan(0);
      expect(events.drums.every((d) => d.beat >= 0 && d.beat < 4)).toBe(true);
      expect(events.comp.every((c) => c.notes.length >= 3)).toBe(true);
    }
  });
});

describe('importers: chords', () => {
  it('parses bar-delimited progressions with repeats and section markers into valid backing YAML', () => {
    const parsed = parseChordProgression('[A]\n| Dm7 | G7 | Cmaj7 | % |', 'C');
    expect(parsed.invalidChords).toEqual([]);
    expect(parsed.measures).toHaveLength(4);
    expect(parsed.measures[0].section).toBe('A');
    expect(parsed.measures[3].chord).toBe('Cmaj7');

    const built = buildBackingYamlFromChords('| Dm7(2) G7(2) | Cmaj7 | A7 |', {
      key: 'C',
      style: 'bossa',
      instrument: 'bass_5_beadg',
      countIn: false,
    });
    expect(built.invalidChords).toEqual([]);
    const validation = validateEpartYaml(built.yaml);
    expect(validation.valid).toBe(true);
    expect(validation.document?.measures).toHaveLength(3);
    expect(validation.document?.backing.count_in).toBe(false);
  });

  it('ends a measure at the end of each line', () => {
    const chordsOf = (chart: string) => parseChordProgression(chart, 'C').measures.map((m) => m.chord);
    expect(chordsOf('Dm7 | G7\nCmaj7 | A7')).toEqual(['Dm7', 'G7', 'Cmaj7', 'A7']);
    expect(chordsOf('| Dm7 | G7 |\r\nCmaj7 A7')).toEqual(['Dm7', 'G7', 'Cmaj7', 'A7']);
    expect(chordsOf('Intro: C | G\nVerso 1: Am | F')).toEqual(['C', 'G', 'Am', 'F']);
    // Sections and repeats still reach the next line
    const { measures } = parseChordProgression('[A]\n| Dm7 G7 |\n| % |\n[B] C\n%');
    expect(measures.map((m) => [m.section, m.chord])).toEqual([
      ['A', 'Dm7 G7'],
      [undefined, 'Dm7 G7'],
      ['B', 'C'],
      [undefined, 'C'],
    ]);
  });

  it('repeats the last chord where a measure with others begins with a repeat sign', () => {
    const chordsOf = (chart: string) => parseChordProgression(chart, 'C').measures.map((m) => m.chord);
    expect(chordsOf('| Dm7 | % G7 |')).toEqual(['Dm7', 'Dm7 G7']);
    expect(chordsOf('| Dm7(3) G7(1) | %(2) C(2) |')).toEqual(['Dm7(3) G7(1)', 'G7(2) C(2)']);
    expect(chordsOf('| F7(13)(4) | / C |')).toEqual(['F7(13)(4)', 'F7(13) C']);
    expect(chordsOf('| Dm7 | % % |')).toEqual(['Dm7', 'Dm7 Dm7']);
    expect(chordsOf('| Dm7 % | G7(2) % |')).toEqual(['Dm7 Dm7', 'G7(2) G7(2)']);
    expect(chordsOf('| % G7 |')).toEqual(['G7']);
  });

  it('spells the tritone substitute of the bossa preset as a bII', () => {
    const substitute = (key: string) =>
      buildPresetProgression('bossa_classic_16', key).split('|').map((bar) => bar.trim())[9];
    expect(['C', 'D', 'G', 'A', 'E', 'F', 'Bb'].map(substitute)).toEqual([
      'Db7', 'Eb7', 'Ab7', 'Bb7', 'F7', 'Gb7', 'B7',
    ]);
  });

  it('moves the marches through other keys, spelled in each one', () => {
    expect(buildPresetProgression('march_two_five_12', 'C')).toBe(
      '| Dm7 G7 | Cmaj7 | Cm7 F7 | Bbmaj7 |\n' +
        '| Bbm7 Eb7 | Abmaj7 | Abm7 Db7 | Gbmaj7 |\n' +
        '| F#m7 B7 | Emaj7 | Em7 A7 | Dmaj7 |',
    );
    expect(buildPresetProgression('march_minor_line_12', 'A')).toMatch(
      /^\| Am Am\(maj7\) \| Am7 D7 \| Gm Gm\(maj7\) \| Gm7 C7 \|/,
    );
    // Every dominant of a march goes where it points to, also when the loop closes
    for (const id of ['march_two_five_12', 'march_minor_line_12', 'march_descending_bass_24'] as const) {
      for (const key of MUSICAL_KEYS) {
        const chords = buildPresetProgression(id, key).split(/[|\s]+/).filter(Boolean);
        const chroma = (symbol: string) => pitchToMidi(`${resolveChord(symbol).root}4`)! % 12;
        chords.forEach((chord, i) => {
          if (!/^[A-G][#b]?7/.test(chord)) return;
          const next = chords[(i + 1) % chords.length];
          expect((chroma(next) - chroma(chord) + 12) % 12, `${id} ${key}: ${chord} ${next}`).toBe(5);
        });
      }
    }
  });

  it('generates valid backing YAML across all presets (including long blues/jazz forms) and all 12 keys', () => {
    expect(PROGRESSION_PRESETS.length).toBeGreaterThanOrEqual(20);
    expect(MUSICAL_KEYS).toHaveLength(12);

    for (const preset of PROGRESSION_PRESETS) {
      for (const key of MUSICAL_KEYS) {
        const built = buildPresetBackingYaml({
          presetId: preset.id,
          key,
          instrument: key === 'G' ? 'bass_4_eadg' : 'bass_5_beadg',
        });
        expect(built.invalidChords).toEqual([]);
        const validation = validateEpartYaml(built.yaml);
        expect(validation.valid, `Preset ${preset.id} in ${key}`).toBe(true);
        expect(validation.errors).toEqual([]);
        expect(validation.document?.mode).toBe('backing');
        expect(validation.document?.measures.length).toBe(preset.bars);
        expect(validation.document?.time.raw).toBe(preset.time);
      }
    }
    // Hundreds of files are validated here, which takes longer than the default limit
  }, 60_000);
});

describe('harmonic function analysis', () => {
  it('reads M as major and m as minor in the name of a key', () => {
    const isMinor = (key: string) => parseKeyCenter(key)?.isMinor;
    expect(['C', 'CM', 'F#M', 'C maj', 'C Major'].map(isMinor)).toEqual(Array(5).fill(false));
    expect(['Cm', 'C min', 'c minor', 'C Minor'].map(isMinor)).toEqual(Array(4).fill(true));
    expect(analyzeChordFunction('CM7', 'CM')).toMatchObject({ roman: 'Imaj7', category: 'tonic' });
  });

  it('identifies diatonic, secondary dominant, modal interchange, tritone sub, and blues roles', () => {
    expect(analyzeChordFunction('Cmaj7', 'C', 'Dm7')).toMatchObject({
      roman: 'Imaj7',
      category: 'tonic',
    });
    expect(analyzeChordFunction('Dm7', 'C', 'G7')).toMatchObject({
      roman: 'IIm7',
      category: 'subdominant',
    });
    expect(analyzeChordFunction('G7', 'C', 'Cmaj7')).toMatchObject({
      roman: 'V7',
      category: 'dominant',
    });
    expect(analyzeChordFunction('A7', 'C', 'Dm7')).toMatchObject({
      roman: 'V7/ii',
      category: 'secondary_dominant',
    });
    expect(analyzeChordFunction('Fm7', 'C', 'Cmaj7')).toMatchObject({
      roman: 'IVm7',
      category: 'modal_interchange',
    });
    expect(analyzeChordFunction('Db7', 'C', 'Cmaj7')).toMatchObject({
      roman: 'subV7',
      category: 'tritone_sub',
    });
    expect(analyzeChordFunction('F7', 'C', 'C7')).toMatchObject({
      roman: 'IV7',
      category: 'blues',
    });
    expect(analyzeChordFunction('Bm7b5', 'Am', 'E7')).toMatchObject({
      roman: 'IIm7b5',
      category: 'subdominant',
    });
    expect(analyzeChordFunction('E7', 'Am', 'Am7')).toMatchObject({
      roman: 'V7',
      category: 'dominant',
    });
  });

  /** Reads "Roman: label" for each chord of a chart written with spaces. */
  const read = (key: string, chart: string) =>
    analyzeProgression(chart.split(' '), key).map((fn) => `${fn?.roman}: ${fn?.label}`);

  it('reads the same chord the same way, however it is written', () => {
    expect(read('C', 'D-7 G7 Cma7 A-7')).toEqual(read('C', 'Dm7 G7 Cmaj7 Am7'));
    expect(read('Am', 'A-7')).toEqual(['Im7: Tônica Menor']);
    const spellings = [
      ['m7', '-7', 'min7', 'mi7'],
      ['maj7', 'ma7', '^7', '7M', 'Δ', 'Maj7'],
      ['m6', '-6'],
      ['m(maj7)', '-ma7', 'mM7', 'mΔ'],
      ['m7b5', 'ø', '-7b5', 'm7(b5)', 'h7'],
      ['dim', 'o'],
      ['aug', '+', '5+'],
      ['7#5', '+7', 'aug7', '7(#5)'],
    ];
    for (const key of ['C', 'Cm', undefined]) {
      for (const [usual, ...others] of spellings) {
        for (const other of others) {
          for (const root of ['C', 'D', 'F', 'G', 'A', 'B']) {
            const both = [usual, other].map((quality) => ({
              fn: analyzeChordFunction(`${root}${quality}`, key, 'Fm7'),
              scale: inferScaleForChord(`${root}${quality}`, key, { next: 'Fm7' }),
            }));
            expect(both[1], `${root}${other} in ${key}`).toEqual(both[0]);
          }
        }
      }
    }

    // A 9 next to the 6 is not a 7th
    for (const sixth of ['Am6', 'Am6(9)', 'Am6/9']) {
      expect(analyzeChordFunction(sixth, 'Am')).toMatchObject({ roman: 'Im6' });
      expect(inferScaleForChord(sixth, 'Am')).toBe('A melodic minor');
    }
    expect(analyzeChordFunction('AmM9', 'Am')).toMatchObject({ roman: 'Im(maj7)' });
    expect([inferScaleForChord('C-7'), inferScaleForChord('Cma7')]).toEqual(['C dorian', 'C ionian']);
  });

  it('reads chords without a 3rd from their degree', () => {
    expect(read('C', 'Csus4 Dsus4 Fsus2 Asus4')).toEqual([
      'Isus: Tônica',
      'IIsus: Subdominante',
      'IVsus: Subdominante',
      'VIsus: Tônica (Relativo Menor)',
    ]);
    expect(read('C', 'C5 A5 F5 G5')).toEqual([
      'I5: Tônica',
      'VI5: Tônica (Relativo Menor)',
      'IV5: Subdominante',
      'V5: Dominante',
    ]);
    expect(read('Am', 'A5 E5 Asus2')).toEqual([
      'I5: Tônica Menor',
      'V5: Dominante Modal',
      'Isus: Tônica Menor',
    ]);
    // Borrowed ones keep the color of their degree, and what has no degree is still foreign
    expect(read('C', 'C5 Bb5 F#5')).toEqual([
      'I5: Tônica',
      'bVII5: Empréstimo Modal (Backdoor)',
      '#IV5: Passagem / Cromático',
    ]);
    expect(analyzeChordFunction('A5', 'Am')!.description).toContain('Sem a 3ª');
    // A suspension of a dominant belongs to it
    expect(read('C', 'C7M A7/4 A7 Dm7').slice(1, 3)).toEqual([
      'V7/ii: Dominante Secundária',
      'V7/ii: Dominante Secundária',
    ]);
    expect(read('C', 'C7M A7 A7/4 Dm7')[1]).toBe('V7/ii: Dominante Secundária');
    expect(read('C', 'Dm7 G7/4 C7M')[1]).toBe('V7sus: Dominante');
    expect(inferScaleForChord('E7', 'Am', { next: 'A5' })).toBe('E phrygian dominant');
  });

  it('tells rising, falling, auxiliary and passing diminished chords apart', () => {
    expect(read('C', 'C7M C#° Dm7 G7')[1]).toBe('#I°: Diminuto Ascendente');
    expect(read('C', 'F7M F#° G7 C7M')[1]).toBe('#IV°: Diminuto Ascendente');
    expect(read('C', 'Am7 Ab° G7 C7M')[1]).toBe('bVI°: Diminuto Descendente');
    expect(read('C', 'C7M/E Eb° Dm7 G7')[1]).toBe('bIII°: Diminuto Descendente');
    expect(read('C', 'C7M C° C7M G7')[1]).toBe('I°: Diminuto Auxiliar');
    // The bass of an inversion is reached by semitone, but its root is not
    expect(read('C', 'F7M F#° C/G G7')[1]).toBe('#IV°: Diminuto de Passagem');
    expect(read('C', 'Dm7 D#° C/E F7M')[1]).toBe('#II°: Diminuto de Passagem');
    expect(read('Am', 'Dm7 G#° Am7 E7')[1]).toBe('VII°: Dominante (Diminuto)');

    // The spelling does not matter, and the dominant it stands for is named
    expect(analyzeChordFunction('Dbdim7', 'C', 'Dm7')).toMatchObject({
      roman: '#I°',
      category: 'secondary_dominant',
      resolvesTo: 'Dm7',
      description: expect.stringContaining('A7(b9)'),
    });
  });

  it('finds the II–V of every degree', () => {
    const second = 'II Cadencial Secundário';
    expect(read('C', 'C7M Bm7b5 E7 Am7')[1]).toBe(`IIm7b5/vi: ${second}`);
    expect(read('C', 'C7M F#m7(b5) B7 Em7')[1]).toBe(`IIm7b5/iii: ${second}`);
    expect(read('C', 'C7M Em7b5 A7 Dm7')[1]).toBe(`IIm7b5/ii: ${second}`);
    expect(read('C', 'C7M Gm7 C7 F7M')[1]).toBe(`IIm7/IV: ${second}`);
    expect(read('G', 'G7M F#m7b5 B7 Em7')[1]).toBe(`IIm7b5/vi: ${second}`);

    // The same Fm7 Bb7 is borrowed color when it goes home and a II–V when it goes to Eb
    expect(read('C', 'C7M Fm7 Bb7 C7M').slice(1, 3)).toEqual([
      'IVm7: Subdominante Menor',
      'bVII7: Empréstimo Modal (Backdoor)',
    ]);
    expect(read('C', 'C7M Fm7 Bb7 Eb7M').slice(1, 3)).toEqual([
      'IIm7/bIII: II Cadencial Auxiliar',
      'V7/bIII: Dominante Auxiliar',
    ]);

    // Chords of the key keep their degree and mention the second role
    const [, em7, , dm7] = analyzeProgression('C7M Em7 A7 Dm7 G7'.split(' '), 'C');
    expect(em7).toMatchObject({ roman: 'IIIm7', category: 'tonic' });
    expect(em7!.description).toContain('II cadencial de Dm7');
    expect(dm7).toMatchObject({ roman: 'IIm7', category: 'subdominant', resolvesTo: 'G7' });
    expect(analyzeProgression(['Am7', 'D7'], 'Am')[0]!.description).not.toContain('cadencial');
  });

  it('recognizes deceptive, delayed and chained dominants', () => {
    expect(read('C', 'Dm7 G7 Am7 F7M')[1]).toBe('V7: Dominante (Deceptiva)');
    expect(read('C', 'C7M E7 F7M G7')[1]).toBe('V7/vi: Dominante Secundária (Deceptiva)');
    expect(read('C', 'C7M Db7 Em7 A7')[1]).toBe('subV7: Substituto Tritonal (Deceptivo)');
    expect(analyzeChordFunction('G7', 'C', 'Am7')!.resolvesTo).toBeUndefined();

    // None of these is a surprise
    expect(read('C', 'Dm7 G7 Db7 C7M')[1]).toBe('V7: Dominante');
    expect(read('C', 'Dm7 G7/4 G7 C7M').slice(1, 3)).toEqual(['V7sus: Dominante', 'V7: Dominante']);
    expect(read('C', 'C7 G7 F7 C7')[1]).toBe('V7: Dominante');
    expect(read('C', 'Dm7 G7')[1]).toBe('V7: Dominante');
    expect(analyzeProgression('C7M D7 Dm7 G7'.split(' '), 'C')[1]).toMatchObject({
      label: 'Dominante Secundária',
      resolvesTo: 'G7',
    });

    expect(read('C', 'C7M E7 A7 D7 G7').slice(1)).toEqual([
      'V7/vi: Dominante Estendida',
      'V7/ii: Dominante Estendida',
      'V7/V: Dominante Secundária',
      'V7: Dominante',
    ]);
  });

  it('reads dominants by where they go, not only by their shape', () => {
    expect(read('C', 'C7M Eb7 Ab7M G7')[1]).toBe('V7/bVI: Dominante Auxiliar');
    expect(read('C', 'C7M F7 Bb7M G7')[1]).toBe('V7/bVII: Dominante Auxiliar');
    expect(read('C', 'C7M D7 C7M G7')[1]).toBe('II7: Subdominante Alterada');
    expect(read('C', 'C7M B7 C7M G7')[1]).toBe('VII7: Dominante Especial (VII7)');
    expect(read('C', 'C7M Ab7 C7M G7')[1]).toBe('bVI7: Subdominante Menor Alterada');
    expect(read('C', 'C E Am G')[1]).toBe('V/vi: Dominante Secundária');
    expect(read('C', 'C7 F7 C7 G7').slice(0, 2)).toEqual([
      'I7: Tônica Blues',
      'IV7: Subdominante Blues',
    ]);
    expect(read('Am', 'Am7 Bb7M E7')[1]).toBe('bIImaj7: Subdominante Menor (Napolitano)');
    expect(read('C', 'F7M F#m7b5 Fm6 C7M')[1]).toBe('#IVm7b5: Subdominante Alterada');
    expect(read('Am', 'Am(maj7) Dm7')[0]).toBe('Im(maj7): Tônica Menor');
  });

  it('hears a chord prepared by its own II–V as a passing tonic', () => {
    expect(read('C', 'Dm7 G7 C7M Abm7 Db7 Gb7M').slice(4)).toEqual([
      'V7/#IV: Dominante Auxiliar',
      '#IVmaj7: Tônica Passageira',
    ]);
    expect(read('Cm', 'Cm7 F7 Bbm Bbm(maj7) Bbm7 Eb7').slice(2, 5)).toEqual([
      'bVIIm: Tônica Passageira',
      'bVIIm(maj7): Tônica Passageira',
      'IIm7/bVI: II Cadencial Secundário',
    ]);
    // Chords of the key, borrowed chords and dominants keep their own names
    expect(read('C', 'Em7 A7 Dm7 G7')[2]).toBe('IIm7: Subdominante');
    expect(read('C', 'C7M Eb7 Ab7M G7')[2]).toBe('bVImaj7: Empréstimo Modal');
    expect(read('C', 'C7M Am7 D7 G7').join()).not.toContain('Passageira');

    expect(inferProgressionScales('Cm7 F7 Bb7M Em7 A7 D7M'.split(' '), 'C')).toEqual([
      'C dorian',
      'F mixolydian',
      'Bb ionian',
      'E dorian',
      'A mixolydian',
      'D ionian',
    ]);
  });

  it('spells transposed chords by their degree in the new key', () => {
    const minor = '| Am7 | Bm7b5 E7/G# | Cmaj7 | Dm7 G7 | Fmaj7 | % |';
    const to = (key: string) => transposeProgressionToKey(minor, 'Am', key);
    expect(to('Dm')).toBe('| Dm7 | Em7b5 A7/C# | Fmaj7 | Gm7 C7 | Bbmaj7 | % |');
    expect(to('Gm')).toBe('| Gm7 | Am7b5 D7/F# | Bbmaj7 | Cm7 F7 | Ebmaj7 | % |');
    expect(to('Cm')).toBe('| Cm7 | Dm7b5 G7/B | Ebmaj7 | Fm7 Bb7 | Abmaj7 | % |');
    expect(to('Fm')).toBe('| Fm7 | Gm7b5 C7/E | Abmaj7 | Bbm7 Eb7 | Dbmaj7 | % |');
    expect(to('Em')).toBe('| Em7 | F#m7b5 B7/D# | Gmaj7 | Am7 D7 | Cmaj7 | % |');
    expect(to('Bm')).toBe('| Bm7 | C#m7b5 F#7/A# | Dmaj7 | Em7 A7 | Gmaj7 | % |');
    expect(to('F#m')).toBe('| F#m7 | G#m7b5 C#7/F | Amaj7 | Bm7 E7 | Dmaj7 | % |');
    expect(to('G#m')).toBe('| G#m7 | A#m7b5 D#7/G | Bmaj7 | C#m7 F#7 | Emaj7 | % |');
    // Borrowed chords and substitutes are flat degrees, and rising diminished ones are sharp
    const major = '[A] | Cmaj7 C#dim | Db7(9)(2) Abmaj7(2) | F#m7b5 Bb7 |';
    expect(transposeProgressionToKey(major, 'C', 'D')).toBe(
      '[A] | Dmaj7 D#dim | Eb7(9)(2) Bbmaj7(2) | G#m7b5 C7 |',
    );
    expect(transposeProgressionToKey(major, 'C', 'Eb')).toBe(
      '[A] | Ebmaj7 Edim | E7(9)(2) Bmaj7(2) | Am7b5 Db7 |',
    );
  });

  it('tells rising and falling diminished chords apart in keys that write both the same', () => {
    const viaDb = (chart: string) =>
      transposeProgressionToKey(transposeProgressionToKey(chart, 'C', 'Db'), 'Db', 'C');
    for (const chart of ['| Em7(2) Ebdim(2) | Dm7(2) G7(2) |', '| Dm7 D#dim | Em7 Ebdim | Dm7 |']) {
      expect(viaDb(chart)).toBe(chart);
    }
  });

  it('comes back to the same names after going through every key', () => {
    for (const { id, isMinor } of PROGRESSION_PRESETS) {
      // These go through several keys by themselves, each with its own accidentals
      if (id.startsWith('march_')) continue;
      for (const step of [1, 5, 7, 11]) {
        const mode = isMinor ? 'm' : '';
        const first = buildPresetProgression(id, 'C');
        let [text, at] = [first, 0];
        for (let i = 0; i < 12; i++) {
          const next = (at + step) % 12;
          text = transposeProgressionToKey(text, MUSICAL_KEYS[at] + mode, MUSICAL_KEYS[next] + mode);
          at = next;
          expect(text, `${id} in ${MUSICAL_KEYS[at]}`).not.toMatch(/Cb|Fb|E#|B#|##|bb/);
        }
        expect(text, `${id}, ${step} semitones at a time`).toBe(first);
      }
    }
  });

  it('transposes progression text while preserving section headers and barlines', () => {
    const transposed = transposeProgressionToKey('[A] | Dm7 | G7 | Cmaj7 | % |', 'C', 'D');
    expect(transposed).toBe('[A] | Em7 | A7 | Dmaj7 | % |');
  });
});

describe('backing styles, rhythm training, progression generator, and guide bass', () => {
  it('generates valid drums/comp across all 12 backing styles and rhythm training modes', () => {
    expect(BACKING_STYLE_LIST).toHaveLength(12);

    for (const styleInfo of BACKING_STYLE_LIST) {
      const built = buildBackingYamlFromChords('| C7 | F7 | C7 | G7 |', {
        key: 'C',
        style: styleInfo.id,
        time: styleInfo.defaultTime,
        comp: styleInfo.defaultComp,
      });
      const val = validateEpartYaml(built.yaml);
      expect(val.valid, `Style ${styleInfo.id}`).toBe(true);

      const normal = generateBackingEvents(val.document!, { rhythmMode: 'normal', fills: true });
      expect(normal.drums.length).toBeGreaterThan(0);

      const backbeat = generateBackingEvents(val.document!, { rhythmMode: 'backbeat_2_4' });
      expect(backbeat.drums.length).toBeGreaterThan(0);

      const gap = generateBackingEvents(val.document!, { rhythmMode: 'gap_click' });
      // Measure index 3 (4th bar) must have zero drums in gap_click mode
      expect(gap.drums.filter((d) => d.measureIndex === 3)).toHaveLength(0);
    }
  });

  it('never doubles a drum hit when a fill lands on the groove', () => {
    for (const style of BACKING_STYLE_LIST) {
      for (const time of ['4/4', '3/4', '6/8']) {
        const { yaml } = buildBackingYamlFromChords('| C7 | F7 | C7 | G7 |', { style: style.id, time });
        const { drums } = generateBackingEvents(validateEpartYaml(yaml).document!, { fills: true });
        const slots = drums.map((d) => `${d.measureIndex}/${d.beat}/${d.voice}`);
        expect(new Set(slots).size, `${style.id} ${time}`).toBe(slots.length);
      }
    }
  });

  it('procedurally generates valid progressions across modes, complexities, and extended bar counts', () => {
    const modes = ['major', 'minor', 'blues', 'dorian'] as const;
    const barCounts = [4, 8, 12, 16, 24] as const;
    const complexities = ['diatonic', 'intermediate', 'jazz'] as const;

    for (const mode of modes) {
      for (const bars of barCounts) {
        for (const complexity of complexities) {
          const gen = generateChordProgression({
            key: 'G',
            mode,
            bars,
            complexity,
            seed: 42,
          });
          const built = buildBackingYamlFromChords(gen.progression, {
            title: gen.title,
            key: gen.keyLabel,
            time: gen.time,
            tempo: gen.tempo,
          });
          expect(built.invalidChords).toEqual([]);
          const val = validateEpartYaml(built.yaml);
          expect(val.valid, `Gen ${mode}/${bars}/${complexity}`).toBe(true);
          expect(val.document?.measures).toHaveLength(bars);
        }
      }
    }
  });

  it('generates ergonomic guide bass lines for roots, root_fifth, arpeggio, and walking modes', () => {
    const built = buildPresetBackingYaml({ presetId: 'blues_12_bar', key: 'A' });
    const val = validateEpartYaml(built.yaml);
    expect(val.valid).toBe(true);

    for (const mode of ['roots', 'root_fifth', 'arpeggio', 'walking'] as const) {
      const map = generateGuideBassEvents(val.document!, mode);
      expect(map.size).toBe(12);
      const firstBar = map.get(0) ?? [];
      expect(firstBar.length).toBeGreaterThan(0);
      expect(firstBar.every((ev) => ev.midi !== undefined && ev.position !== undefined)).toBe(true);
    }
  });
});

describe('importers: midi', () => {
  it('inspects MIDI buffer, detects bass track, quantizes notes, and estimates chords', () => {
    const midi = new MidiCtor();
    midi.name = 'Test II-V-I';
    midi.header.setTempo(96);
    midi.header.timeSignatures.push({ ticks: 0, timeSignature: [4, 4] });
    const ppq = midi.header.ppq;

    // Track 0: Rhodes chords (Dm7 on M1, G7 on M2)
    const keys = midi.addTrack();
    keys.name = 'Electric Piano';
    keys.instrument.number = 4;
    for (const pitch of [50, 53, 57, 60]) {
      // D3 F3 A3 C4
      keys.addNote({ midi: pitch, ticks: 0, durationTicks: ppq * 4, velocity: 0.8 });
    }
    for (const pitch of [55, 59, 62, 65]) {
      // G3 B3 D4 F4
      keys.addNote({ midi: pitch, ticks: ppq * 4, durationTicks: ppq * 4, velocity: 0.8 });
    }

    // Track 1: Fingered Bass (GM program 33)
    const bass = midi.addTrack();
    bass.name = 'Electric Bass';
    bass.instrument.number = 33;
    // M1: D2 (38) half, A1 (33) half
    bass.addNote({ midi: 38, ticks: 0, durationTicks: ppq * 2, velocity: 0.9 });
    bass.addNote({ midi: 33, ticks: ppq * 2, durationTicks: ppq * 2, velocity: 0.85 });
    // M2: G1 (31) quarter x4
    for (let i = 0; i < 4; i++) {
      bass.addNote({ midi: 31, ticks: ppq * (4 + i), durationTicks: ppq, velocity: 0.9 });
    }

    const bytes = midi.toArray();
    const report = inspectMidiBuffer(bytes);

    expect(report.bpm).toBe(96);
    expect(report.timeSignature.raw).toBe('4/4');
    expect(report.selectedBassTrackIndex).toBe(1);
    expect(report.measures).toHaveLength(2);
    expect(report.measures[0].bassTokens).toBe('D2/2 A1');
    expect(report.measures[1].bassTokens).toBe('G1/4 G1 G1 G1');
    expect(report.measures[0].estimatedChord).toMatch(/^Dm7/);
    expect(report.measures[1].estimatedChord).toMatch(/^G7/);

    const summary = formatMidiInspectionSummary(report);
    expect(summary).toContain('# MIDI Inspection: Test II-V-I');
    expect(summary).toContain('M1 [');
    expect(summary).toContain('D2/2 A1');
  });
});

describe('functional harmony engine', () => {
  const MODES: HarmonyMode[] = ['major', 'minor', 'dorian', 'blues'];
  const LEVELS: HarmonyLevel[] = ['diatonic', 'intermediate', 'jazz'];
  const roll = (
    options: Partial<Parameters<typeof generateChordProgression>[0]>,
    seed: number,
  ) =>
    generateChordProgression({
      key: 'C',
      mode: 'major',
      bars: 4,
      complexity: 'diatonic',
      ...options,
      seed,
    }).progression;
  const count = (runs: number, test: (seed: number) => boolean) =>
    Array.from({ length: runs }, (_, seed) => test(seed)).filter(Boolean).length;

  it('has a well-formed vocabulary whose phrases stay within their level', () => {
    for (const mode of MODES) {
      for (const degree of Object.entries(RELATED_TWO[mode]).flat()) {
        expect(DEGREES[mode][degree], `${mode} ${degree}`).toBeDefined();
      }
      LEVELS.forEach((level, levelIdx) => {
        for (const [slot, entries] of Object.entries(PHRASES[mode][level])) {
          expect(new Set(entries.map((e) => e[1])).size).toBe(entries.length);
          for (const [weight, text] of entries) {
            const where = `${mode}/${level}/${slot}: ${text}`;
            expect(weight, where).toBeGreaterThan(0);
            const bars = text.split(' ');
            expect(bars.length, where).toBe(/8$/.test(slot) ? 8 : 4);
            for (const degree of bars.flatMap((b) => b.split('-'))) {
              const info = DEGREES[mode][degree];
              expect(info, `${where} (${degree})`).toBeDefined();
              expect(LEVELS.indexOf(info.level), `${where} (${degree})`).toBeLessThanOrEqual(
                levelIdx,
              );
            }
          }
        }
      });
    }
  });

  it('draws common progressions more often than rare ones', () => {
    const common = count(3000, (s) => roll({}, s) === '| Cmaj7 | G7 | Am7 | Fmaj7 |');
    const rare = count(3000, (s) => roll({}, s) === '| Cmaj7 | Em7 | Fmaj7 | G7 |');
    expect(rare).toBeGreaterThan(0);
    expect(common).toBeGreaterThan(rare * 2);
  });

  it('lets the style steer the harmony', () => {
    const twoFive = (style: 'rock' | 'jazz_swing') =>
      count(1500, (s) => /Dm7 \| G7/.test(roll({ style }, s)));
    expect(twoFive('jazz_swing')).toBeGreaterThan(twoFive('rock') * 1.5);
  });

  it('gives every progression above diatonic at least some color, and none to diatonic', () => {
    const scale = /^(Cmaj7|Dm7|Em7|Fmaj7|G7|Am7|Bm7b5)$/;
    const chords = (text: string) =>
      text.replace(/\[[^\]]*\]/g, ' ').split(/[|\s]+/).filter(Boolean);
    for (const bars of [4, 8, 12, 16, 24] as const) {
      expect(count(200, (s) => !chords(roll({ bars }, s)).every((c) => scale.test(c)))).toBe(0);
      expect(
        count(200, (s) => chords(roll({ bars, complexity: 'intermediate' }, s)).every((c) => scale.test(c))),
      ).toBe(0);
    }
  });

  it('offers far more variety than the vocabulary alone and is reproducible by seed', () => {
    const texts = new Set(Array.from({ length: 1000 }, (_, s) => roll({ bars: 16 }, s)));
    expect(texts.size).toBeGreaterThan(500);
    expect(roll({ bars: 16 }, 7)).toBe(roll({ bars: 16 }, 7));
  });

  it('resolves applied dominants, and never leaves the loop hanging on one', () => {
    let applied = 0;
    let resolved = 0;
    for (let seed = 0; seed < 1000; seed++) {
      const chords = roll({ bars: 12, complexity: 'intermediate' }, seed)
        .replace(/\[[^\]]*\]/g, ' ')
        .split(/[|\s]+/)
        .filter(Boolean);
      expect(chords[chords.length - 1]).not.toMatch(/^[ACDE]7$/);
      chords.forEach((chord, i) => {
        const target = { C7: 'F', D7: 'G', E7: 'A', A7: 'D' }[chord];
        if (!target) return;
        applied += 1;
        if (chords[i + 1]?.startsWith(target)) resolved += 1;
      });
    }
    // The rest are deliberate idioms such as I–V/V–ii–V and I–V/vi–IV–iv
    expect(resolved / applied).toBeGreaterThan(0.7);
  });

  it('uses passing diminished chords and the chromatic minor line', () => {
    const all = (mode: HarmonyMode, complexity: HarmonyLevel) =>
      Array.from({ length: 400 }, (_, s) => roll({ mode, complexity, bars: 8 }, s)).join(' ');
    expect(all('major', 'intermediate')).toMatch(/Cmaj7 \| Ebdim \| Dm7/);
    expect(all('major', 'jazz')).toMatch(/Cmaj7 C#dim \| Dm7 D#dim \| Em7/);
    expect(all('minor', 'intermediate')).toMatch(/Cm Cm\(maj7\) \| Cm7 Cm6/);
    expect(all('major', 'diatonic')).not.toContain('dim');
  });

  it('spells borrowed chords by degree', () => {
    const all = Array.from({ length: 300 }, (_, s) =>
      roll({ bars: 12, complexity: 'intermediate' }, s),
    ).join(' ');
    expect(all).toContain('Bb7');
    expect(all).not.toContain('A#');
  });
});
