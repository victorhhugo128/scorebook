import { Note } from 'tonal';
import type { BackingStyle, CompInstrument, InstrumentId } from '../types.js';
import { buildBackingYamlFromChords } from './chords.js';

export type ProgressionPresetId =
  | 'major_diatonic'
  | 'minor_natural'
  | 'ii_v_i_major'
  | 'ii_v_i_minor'
  | 'circle_of_fourths'
  | 'pop_i_v_vi_iv'
  | 'blues_12_bar';

export interface ProgressionPresetInfo {
  id: ProgressionPresetId;
  name: string;
  description: string;
  defaultStyle: BackingStyle;
  defaultComp: CompInstrument;
  defaultTempo: number;
  time: string;
}

export const MUSICAL_KEYS = [
  'C',
  'Db',
  'D',
  'Eb',
  'E',
  'F',
  'F#',
  'G',
  'Ab',
  'A',
  'Bb',
  'B',
] as const;

export type MusicalKey = (typeof MUSICAL_KEYS)[number];

export const PROGRESSION_PRESETS: readonly ProgressionPresetInfo[] = [
  {
    id: 'major_diatonic',
    name: 'Campo Harmônico Maior',
    description: 'I · IIm7 · IIIm7 · IVmaj7 · V7 · VIm7 · VIIm7b5 · Imaj7',
    defaultStyle: 'pop_rock',
    defaultComp: 'acoustic_guitar',
    defaultTempo: 90,
    time: '4/4',
  },
  {
    id: 'minor_natural',
    name: 'Campo Harmônico Menor Natural',
    description: 'Im7 · IIm7b5 · bIIImaj7 · IVm7 · Vm7 · bVImaj7 · bVII7 · Im7',
    defaultStyle: 'ballad',
    defaultComp: 'rhodes',
    defaultTempo: 84,
    time: '4/4',
  },
  {
    id: 'ii_v_i_major',
    name: 'II–V–I Maior',
    description: 'Cadência clássica IIm7 · V7 · Imaj7 · Imaj7',
    defaultStyle: 'bossa',
    defaultComp: 'rhodes',
    defaultTempo: 96,
    time: '4/4',
  },
  {
    id: 'ii_v_i_minor',
    name: 'II–V–I Menor',
    description: 'Cadência menor IIm7b5 · V7 · Im7 · Im7',
    defaultStyle: 'jazz_swing',
    defaultComp: 'rhodes',
    defaultTempo: 100,
    time: '4/4',
  },
  {
    id: 'circle_of_fourths',
    name: 'Ciclo de Quartas (12 tons)',
    description: 'Movimento contínuo em quartas justas pelos 12 centros',
    defaultStyle: 'jazz_swing',
    defaultComp: 'rhodes',
    defaultTempo: 92,
    time: '4/4',
  },
  {
    id: 'pop_i_v_vi_iv',
    name: 'Pop I–V–vi–IV',
    description: 'Progressão pop/rock de 4 compassos',
    defaultStyle: 'pop_rock',
    defaultComp: 'acoustic_guitar',
    defaultTempo: 105,
    time: '4/4',
  },
  {
    id: 'blues_12_bar',
    name: 'Blues 12 Compassos',
    description: 'Forma blues tradicional em acordes dominantes (I7 · IV7 · V7)',
    defaultStyle: 'funk',
    defaultComp: 'rhodes',
    defaultTempo: 96,
    time: '4/4',
  },
] as const;

const FLAT_KEYS = new Set(['F', 'Bb', 'Eb', 'Ab', 'Db', 'Gb']);
const SHARP_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const FLAT_NAMES = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'];

function transposeClean(root: string, semitones: number, preferFlats: boolean): string {
  const chroma = Note.chroma(root);
  if (chroma === undefined) return root;
  const target = ((chroma + semitones) % 12 + 12) % 12;
  return preferFlats ? FLAT_NAMES[target] : SHARP_NAMES[target];
}

/**
 * Generates a bar-delimited chord progression string for a given preset and key.
 */
export function buildPresetProgression(presetId: ProgressionPresetId, key: string): string {
  const preferFlats = FLAT_KEYS.has(key);
  const preferFlatsMinor = preferFlats || key === 'C' || key === 'D' || key === 'G';

  const degMajor = (semitones: number, suffix: string) =>
    `${transposeClean(key, semitones, preferFlats)}${suffix}`;

  const degMinor = (semitones: number, suffix: string) =>
    `${transposeClean(key, semitones, preferFlatsMinor)}${suffix}`;

  let bars: string[];

  switch (presetId) {
    case 'major_diatonic':
      bars = [
        degMajor(0, 'maj7'),
        degMajor(2, 'm7'),
        degMajor(4, 'm7'),
        degMajor(5, 'maj7'),
        degMajor(7, '7'),
        degMajor(9, 'm7'),
        degMajor(11, 'm7b5'),
        degMajor(0, 'maj7'),
      ];
      break;

    case 'minor_natural':
      bars = [
        degMinor(0, 'm7'),
        degMinor(2, 'm7b5'),
        degMinor(3, 'maj7'),
        degMinor(5, 'm7'),
        degMinor(7, 'm7'),
        degMinor(8, 'maj7'),
        degMinor(10, '7'),
        degMinor(0, 'm7'),
      ];
      break;

    case 'ii_v_i_major':
      bars = [
        degMajor(2, 'm7'),
        degMajor(7, '7'),
        degMajor(0, 'maj7'),
        degMajor(0, 'maj7'),
      ];
      break;

    case 'ii_v_i_minor':
      bars = [
        degMinor(2, 'm7b5'),
        degMinor(7, '7'),
        degMinor(0, 'm7'),
        degMinor(0, 'm7'),
      ];
      break;

    case 'circle_of_fourths': {
      // 12 dominant chords moving up a perfect 4th (+5 semitones) each bar
      bars = [];
      let current = Note.chroma(key) ?? 0;
      for (let i = 0; i < 12; i++) {
        // Use flat spellings for standard jazz circle of fourths (F, Bb, Eb, Ab, Db, Gb)
        const name = FLAT_NAMES[current];
        bars.push(`${name}7`);
        current = (current + 5) % 12;
      }
      break;
    }

    case 'pop_i_v_vi_iv':
      bars = [
        degMajor(0, ''),
        degMajor(7, ''),
        degMajor(9, 'm'),
        degMajor(5, ''),
      ];
      break;

    case 'blues_12_bar': {
      const i7 = degMajor(0, '7');
      const iv7 = degMajor(5, '7');
      const v7 = degMajor(7, '7');
      bars = [i7, iv7, i7, i7, iv7, iv7, i7, i7, v7, iv7, i7, v7];
      break;
    }
  }

  return `| ${bars.join(' | ')} |`;
}

export interface BuildPresetYamlOptions {
  presetId: ProgressionPresetId;
  key: string;
  instrument?: InstrumentId;
  style?: BackingStyle;
  comp?: CompInstrument;
  tempo?: number;
  title?: string;
}

/**
 * Convenience helper to generate a full `.epart.yaml` backing track directly from a preset.
 */
export function buildPresetBackingYaml(options: BuildPresetYamlOptions): {
  progression: string;
  yaml: string;
  invalidChords: string[];
} {
  const preset = PROGRESSION_PRESETS.find((p) => p.id === options.presetId) ?? PROGRESSION_PRESETS[0];
  const progression = buildPresetProgression(preset.id, options.key);
  const isMinor = preset.id === 'minor_natural' || preset.id === 'ii_v_i_minor';
  const keyLabel = isMinor ? `${options.key}m` : options.key;

  const built = buildBackingYamlFromChords(progression, {
    title: options.title ?? `${preset.name} em ${keyLabel}`,
    key: keyLabel,
    instrument: options.instrument ?? 'bass_5_beadg',
    time: preset.time,
    tempo: options.tempo ?? preset.defaultTempo,
    style: options.style ?? preset.defaultStyle,
    comp: options.comp ?? preset.defaultComp,
  });

  return {
    progression,
    yaml: built.yaml,
    invalidChords: built.invalidChords,
  };
}
