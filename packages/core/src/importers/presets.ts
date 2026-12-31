import { Note } from 'tonal';
import { getBackingStyleInfo } from '../backing-styles.js';
import { keyPrefersFlats } from '../harmony.js';
import type { BackingStyle, CompInstrument, InstrumentId } from '../types.js';
import { buildBackingYamlFromChords } from './chords.js';

export type ProgressionPresetCategory =
  | 'harmonic_fields'
  | 'voice_leading'
  | 'blues'
  | 'jazz_bossa'
  | 'grooves';

export type ProgressionPresetId =
  | 'major_diatonic'
  | 'minor_natural'
  | 'ii_v_i_major'
  | 'ii_v_i_minor'
  | 'circle_of_fourths'
  | 'passing_diminished_8'
  | 'minor_line_8'
  | 'march_two_five_12'
  | 'march_minor_line_12'
  | 'march_descending_bass_24'
  | 'pop_i_v_vi_iv'
  | 'canon_pop_8'
  | 'andalusian_minor'
  | 'funk_dorian_vamp'
  | 'soul_motown_8'
  | 'reggae_one_drop_8'
  | 'samba_de_roda_8'
  | 'blues_12_bar'
  | 'blues_quick_change'
  | 'jazz_blues_12'
  | 'minor_blues_12'
  | 'slow_blues_6_8'
  | 'blues_extended_24'
  | 'turnaround_8'
  | 'bossa_classic_16'
  | 'autumn_cycle_16'
  | 'rhythm_changes_32';

export interface ProgressionPresetInfo {
  id: ProgressionPresetId;
  category: ProgressionPresetCategory;
  name: string;
  description: string;
  bars: number;
  isMinor?: boolean;
  defaultStyle: BackingStyle;
  defaultComp: CompInstrument;
  defaultTempo: number;
  /** Usual time signature for this preset/style (e.g. "4/4", "6/8", "3/4"). */
  time: string;
}

export const PRESET_CATEGORY_LABELS: Record<ProgressionPresetCategory, string> = {
  harmonic_fields: 'Campos & Ciclos',
  voice_leading: 'Linhas & Marchas',
  blues: 'Blues (12–24c)',
  jazz_bossa: 'Jazz & Bossa (4–32c)',
  grooves: 'Pop, Rock, Funk & Grooves',
};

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

function styleDefaults(style: BackingStyle) {
  const info = getBackingStyleInfo(style);
  return {
    defaultStyle: info.id,
    defaultComp: info.defaultComp,
    defaultTempo: info.defaultTempo,
    time: info.defaultTime,
  };
}

export const PROGRESSION_PRESETS: readonly ProgressionPresetInfo[] = [
  // Campos & Ciclos
  {
    id: 'major_diatonic',
    category: 'harmonic_fields',
    name: 'Campo Harmônico Maior',
    description: 'I · IIm7 · IIIm7 · IVmaj7 · V7 · VIm7 · VIIm7b5 · Imaj7',
    bars: 8,
    ...styleDefaults('pop_rock'),
    defaultTempo: 90,
  },
  {
    id: 'minor_natural',
    category: 'harmonic_fields',
    name: 'Campo Harmônico Menor',
    description: 'Im7 · IIm7b5 · bIIImaj7 · IVm7 · Vm7 · bVImaj7 · bVII7 · Im7',
    bars: 8,
    isMinor: true,
    ...styleDefaults('ballad'),
    defaultTempo: 84,
  },
  {
    id: 'circle_of_fourths',
    category: 'harmonic_fields',
    name: 'Ciclo de Quartas (12 tons)',
    description: 'Dominantes em quartas justas pelos 12 centros tonais',
    bars: 12,
    ...styleDefaults('jazz_swing'),
    defaultTempo: 96,
  },

  // Linhas & Marchas
  {
    id: 'passing_diminished_8',
    category: 'voice_leading',
    name: 'Diminutos de Passagem (8c)',
    description: '#I° · #II° · bIII° · #IV° ligando os baixos por semitom',
    bars: 8,
    ...styleDefaults('samba'),
    defaultTempo: 88,
  },
  {
    id: 'minor_line_8',
    category: 'voice_leading',
    name: 'Linha Cromática Menor (8c)',
    description: 'Im · Im(7M) · Im7 · Im6 — uma voz desce por semitom sobre a tônica',
    bars: 8,
    isMinor: true,
    ...styleDefaults('bossa'),
    defaultTempo: 84,
  },
  {
    id: 'march_two_five_12',
    category: 'voice_leading',
    name: 'Marcha II–V–I (12c)',
    description: 'II–V–I maior que desce um tom a cada 2 compassos, por 6 tons',
    bars: 12,
    ...styleDefaults('jazz_swing'),
    defaultTempo: 100,
  },
  {
    id: 'march_minor_line_12',
    category: 'voice_leading',
    name: 'Marcha Menor Cromática (12c)',
    description: 'Im · Im(7M) · Im7 · V7 do próximo tom, descendo de tom em tom',
    bars: 12,
    isMinor: true,
    ...styleDefaults('bossa'),
    defaultTempo: 80,
  },
  {
    id: 'march_descending_bass_24',
    category: 'voice_leading',
    name: 'Marcha com Baixo Descendente (24c)',
    description: 'I · V7/VI · VIm · V7/IV com inversões, em quartas pelos 12 tons',
    bars: 24,
    ...styleDefaults('ballad'),
    defaultTempo: 72,
  },

  // Blues (12 e 24 compassos)
  {
    id: 'blues_12_bar',
    category: 'blues',
    name: 'Blues 12 Compassos',
    description: 'Forma clássica I7 · IV7 · V7 com shuffle (12 compassos)',
    bars: 12,
    ...styleDefaults('blues_shuffle'),
    defaultTempo: 96,
  },
  {
    id: 'blues_quick_change',
    category: 'blues',
    name: 'Blues Quick-Change (12c)',
    description: 'IV7 já no 2º compasso + turnaround V7–IV7–I7–V7',
    bars: 12,
    ...styleDefaults('blues_shuffle'),
    defaultTempo: 102,
  },
  {
    id: 'jazz_blues_12',
    category: 'blues',
    name: 'Jazz Blues (12c)',
    description: 'Blues com II–V para o IV, VI7 e turnaround I–VI7–II–V',
    bars: 12,
    ...styleDefaults('jazz_swing'),
    defaultTempo: 116,
  },
  {
    id: 'minor_blues_12',
    category: 'blues',
    name: 'Blues Menor (12c)',
    description: 'Im7 · IVm7 · bVImaj7 · V7 — som denso e expressivo',
    bars: 12,
    isMinor: true,
    ...styleDefaults('slow_blues_6_8'),
    defaultTempo: 64,
  },
  {
    id: 'slow_blues_6_8',
    category: 'blues',
    name: 'Slow Blues 6/8 (12c)',
    description: 'Blues lento ternário em 6/8 com turnaround clássico',
    bars: 12,
    ...styleDefaults('slow_blues_6_8'),
    defaultTempo: 58,
  },
  {
    id: 'blues_extended_24',
    category: 'blues',
    name: 'Blues Estendido (24c)',
    description: 'Forma longa de 24 compassos (volta dobrada + ponte com VI7/II7)',
    bars: 24,
    ...styleDefaults('blues_shuffle'),
    defaultTempo: 112,
  },

  // Jazz & Bossa (4, 8, 16, 32 compassos)
  {
    id: 'ii_v_i_major',
    category: 'jazz_bossa',
    name: 'II–V–I Maior',
    description: 'Cadência essencial IIm7 · V7 · Imaj7 · Imaj7',
    bars: 4,
    ...styleDefaults('bossa'),
    defaultTempo: 96,
  },
  {
    id: 'ii_v_i_minor',
    category: 'jazz_bossa',
    name: 'II–V–I Menor',
    description: 'Cadência menor IIm7b5 · V7 · Im7 · Im7',
    bars: 4,
    isMinor: true,
    ...styleDefaults('jazz_swing'),
    defaultTempo: 100,
  },
  {
    id: 'turnaround_8',
    category: 'jazz_bossa',
    name: 'Turnaround I–VI7–II–V (8c)',
    description: 'Ciclo clássico com dominantes secundárias em 8 compassos',
    bars: 8,
    ...styleDefaults('jazz_swing'),
    defaultTempo: 110,
  },
  {
    id: 'bossa_classic_16',
    category: 'jazz_bossa',
    name: 'Bossa Clássica (16c)',
    description: 'Forma A–B em 16 compassos com II7, subV7 e resoluções suaves',
    bars: 16,
    ...styleDefaults('bossa'),
    defaultTempo: 94,
  },
  {
    id: 'autumn_cycle_16',
    category: 'jazz_bossa',
    name: 'Ciclo Diatônico Jazz (16c)',
    description: 'II–V–I–IV maior seguido de II–V–i menor (estilo Autumn Leaves)',
    bars: 16,
    ...styleDefaults('jazz_swing'),
    defaultTempo: 114,
  },
  {
    id: 'rhythm_changes_32',
    category: 'jazz_bossa',
    name: 'Rhythm Changes AABA (32c)',
    description: 'Standard de 32 compassos (A–A–B ponte de dominantes–A)',
    bars: 32,
    ...styleDefaults('jazz_swing'),
    defaultTempo: 126,
  },

  // Pop, Rock, Funk & Grooves
  {
    id: 'pop_i_v_vi_iv',
    category: 'grooves',
    name: 'Pop I–V–vi–IV',
    description: 'Progressão pop/rock universal de 4 compassos',
    bars: 4,
    ...styleDefaults('pop_rock'),
    defaultTempo: 105,
  },
  {
    id: 'canon_pop_8',
    category: 'grooves',
    name: 'Canon Pop / Rock (8c)',
    description: 'I · V · vi · iii · IV · I · IV · V — linha descendente clássica',
    bars: 8,
    ...styleDefaults('pop_rock'),
    defaultTempo: 96,
  },
  {
    id: 'andalusian_minor',
    category: 'grooves',
    name: 'Cadência Andaluza (4c)',
    description: 'Im · bVII · bVI · V7 — movimento descendente marcante',
    bars: 4,
    isMinor: true,
    ...styleDefaults('rock'),
    defaultTempo: 108,
  },
  {
    id: 'funk_dorian_vamp',
    category: 'grooves',
    name: 'Funk Dórico Vamp (8c)',
    description: 'Im7 · IV7 com passagem bVII7 e turnaround de funk',
    bars: 8,
    isMinor: true,
    ...styleDefaults('funk'),
    defaultTempo: 100,
  },
  {
    id: 'soul_motown_8',
    category: 'grooves',
    name: 'Soul / Motown (8c)',
    description: 'Imaj7 · VIm7 · IVmaj7 · V7 com preparação II–V',
    bars: 8,
    ...styleDefaults('soul_motown'),
    defaultTempo: 96,
  },
  {
    id: 'reggae_one_drop_8',
    category: 'grooves',
    name: 'Reggae One-Drop (8c)',
    description: 'I · V · VIm · IV com variação de retorno em 8 compassos',
    bars: 8,
    ...styleDefaults('reggae'),
    defaultTempo: 78,
  },
  {
    id: 'samba_de_roda_8',
    category: 'grooves',
    name: 'Samba Harmônico (8c)',
    description: 'Imaj7 · VI7 · IIm7 · V7 · IIIm7 · VI7 · IIm7 · V7',
    bars: 8,
    ...styleDefaults('samba'),
    defaultTempo: 98,
  },
] as const;

const SHARP_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const FLAT_NAMES = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'];

function transposeClean(root: string, semitones: number, preferFlats: boolean): string {
  const chroma = Note.chroma(root);
  if (chroma === undefined) return root;
  const target = ((chroma + semitones) % 12 + 12) % 12;
  return preferFlats ? FLAT_NAMES[target] : SHARP_NAMES[target];
}

/**
 * Repeats a short pattern in other keys (a modulating sequence): the tonic moves `step`
 * semitones each time. Every repetition is spelled in its own key.
 */
function buildMarch(
  key: string,
  step: number,
  times: number,
  isMinor: boolean,
  pattern: (chord: (semitones: number, suffix: string) => string) => string[],
): string {
  const start = Note.chroma(key) ?? 0;
  const sections = Array.from({ length: times }, (_, i) => {
    const tonic = FLAT_NAMES[(((start + step * i) % 12) + 12) % 12];
    // C#, F# and G# are the usual names of these minor keys; all the others prefer flats
    const preferFlats = isMinor
      ? !['Db', 'E', 'Gb', 'Ab', 'A', 'B'].includes(tonic)
      : keyPrefersFlats(tonic) || tonic === 'C';
    return pattern((semitones, suffix) => transposeClean(tonic, semitones, preferFlats) + suffix);
  });
  return formatSectionedChart([{ bars: sections.flat() }]);
}

function formatSectionedChart(sections: Array<{ label?: string; bars: string[] }>): string {
  return sections
    .map((sec) => {
      const barLines: string[] = [];
      for (let i = 0; i < sec.bars.length; i += 4) {
        barLines.push(`| ${sec.bars.slice(i, i + 4).join(' | ')} |`);
      }
      if (sec.label) {
        return `[${sec.label}] ${barLines.join('\n')}`;
      }
      return barLines.join('\n');
    })
    .join('\n');
}

/**
 * Generates a bar-delimited chord progression string (with optional [Section] markers for
 * long forms) for a given preset and key.
 */
export function buildPresetProgression(presetId: ProgressionPresetId, key: string): string {
  const preferFlats = keyPrefersFlats(key);
  const preferFlatsMinor = keyPrefersFlats(`${key}m`);

  const M = (semitones: number, suffix: string) =>
    `${transposeClean(key, semitones, preferFlats)}${suffix}`;

  const m = (semitones: number, suffix: string) =>
    `${transposeClean(key, semitones, preferFlatsMinor)}${suffix}`;

  switch (presetId) {
    case 'major_diatonic':
      return formatSectionedChart([
        {
          bars: [
            M(0, 'maj7'),
            M(2, 'm7'),
            M(4, 'm7'),
            M(5, 'maj7'),
            M(7, '7'),
            M(9, 'm7'),
            M(11, 'm7b5'),
            M(0, 'maj7'),
          ],
        },
      ]);

    case 'minor_natural':
      return formatSectionedChart([
        {
          bars: [
            m(0, 'm7'),
            m(2, 'm7b5'),
            m(3, 'maj7'),
            m(5, 'm7'),
            m(7, 'm7'),
            m(8, 'maj7'),
            m(10, '7'),
            m(0, 'm7'),
          ],
        },
      ]);

    case 'ii_v_i_major':
      return `| ${M(2, 'm7')} | ${M(7, '7')} | ${M(0, 'maj7')} | ${M(0, 'maj7')} |`;

    case 'ii_v_i_minor':
      return `| ${m(2, 'm7b5')} | ${m(7, '7')} | ${m(0, 'm7')} | ${m(0, 'm7')} |`;

    case 'circle_of_fourths': {
      const bars: string[] = [];
      let current = Note.chroma(key) ?? 0;
      for (let i = 0; i < 12; i++) {
        bars.push(`${FLAT_NAMES[current]}7`);
        current = (current + 5) % 12;
      }
      return formatSectionedChart([{ label: 'Ciclo 12 Tons', bars }]);
    }

    case 'passing_diminished_8': {
      // Rising diminished chords are spelled with sharps, the falling one with flats
      const rising = (semitones: number) => `${transposeClean(key, semitones, false)}dim`;
      const falling = (semitones: number) => `${transposeClean(key, semitones, true)}dim`;
      return formatSectionedChart([
        {
          label: 'A',
          bars: [
            `${M(0, 'maj7')} ${rising(1)}`,
            `${M(2, 'm7')} ${rising(3)}`,
            `${M(4, 'm7')} ${M(9, '7')}`,
            `${M(2, 'm7')} ${M(7, '7')}`,
          ],
        },
        {
          label: 'B',
          bars: [
            `${M(4, 'm7')} ${falling(3)}`,
            `${M(2, 'm7')} ${M(7, '7')}`,
            `${M(5, 'maj7')} ${rising(6)}`,
            `${M(0, '')}/${M(7, '')} ${M(7, '7')}`,
          ],
        },
      ]);
    }

    case 'minor_line_8': {
      const line = [`${m(0, 'm')} ${m(0, 'm(maj7)')}`, `${m(0, 'm7')} ${m(0, 'm6')}`];
      return formatSectionedChart([
        { label: 'A', bars: [...line, m(5, 'm7'), m(7, '7')] },
        { label: 'B', bars: [...line, `${m(8, 'maj7')} ${m(7, '7')}`, m(0, 'm')] },
      ]);
    }

    case 'march_two_five_12':
      return buildMarch(key, -2, 6, false, (chord) => [
        `${chord(2, 'm7')} ${chord(7, '7')}`,
        chord(0, 'maj7'),
      ]);

    case 'march_minor_line_12':
      return buildMarch(key, -2, 6, true, (chord) => [
        `${chord(0, 'm')} ${chord(0, 'm(maj7)')}`,
        `${chord(0, 'm7')} ${chord(5, '7')}`,
      ]);

    case 'march_descending_bass_24':
      return buildMarch(key, 5, 12, false, (chord) => [
        `${chord(0, '')} ${chord(4, '7')}/${chord(11, '')}`,
        `${chord(9, 'm')} ${chord(0, '7')}/${chord(7, '')}`,
      ]);

    case 'pop_i_v_vi_iv':
      return `| ${M(0, '')} | ${M(7, '')} | ${M(9, 'm')} | ${M(5, '')} |`;

    case 'canon_pop_8':
      return formatSectionedChart([
        {
          bars: [
            M(0, ''),
            M(7, ''),
            M(9, 'm'),
            M(4, 'm'),
            M(5, ''),
            M(0, ''),
            M(5, ''),
            M(7, ''),
          ],
        },
      ]);

    case 'andalusian_minor':
      return `| ${m(0, 'm')} | ${m(10, '')} | ${m(8, '')} | ${m(7, '7')} |`;

    case 'funk_dorian_vamp':
      return formatSectionedChart([
        {
          label: 'Vamp',
          bars: [
            m(0, 'm7'),
            m(5, '7'),
            m(0, 'm7'),
            m(5, '7'),
            m(0, 'm7'),
            m(5, '7'),
            m(10, '7'),
            m(7, '7'),
          ],
        },
      ]);

    case 'soul_motown_8':
      return formatSectionedChart([
        {
          label: 'Groove',
          bars: [
            M(0, 'maj7'),
            M(9, 'm7'),
            M(5, 'maj7'),
            M(7, '7'),
            M(0, 'maj7'),
            M(4, 'm7'),
            M(2, 'm7'),
            M(7, '7'),
          ],
        },
      ]);

    case 'reggae_one_drop_8':
      return formatSectionedChart([
        {
          label: 'One-Drop',
          bars: [
            M(0, ''),
            M(7, ''),
            M(9, 'm'),
            M(5, ''),
            M(0, ''),
            M(5, ''),
            M(7, '7'),
            M(0, ''),
          ],
        },
      ]);

    case 'samba_de_roda_8':
      return formatSectionedChart([
        {
          label: 'A',
          bars: [
            M(0, 'maj7'),
            M(9, '7'),
            M(2, 'm7'),
            M(7, '7'),
            M(4, 'm7'),
            M(9, '7'),
            M(2, 'm7'),
            M(7, '7'),
          ],
        },
      ]);

    case 'blues_12_bar': {
      const i7 = M(0, '7');
      const iv7 = M(5, '7');
      const v7 = M(7, '7');
      return formatSectionedChart([
        { label: 'A', bars: [i7, i7, i7, i7] },
        { label: 'B', bars: [iv7, iv7, i7, i7] },
        { label: 'Turnaround', bars: [v7, iv7, i7, v7] },
      ]);
    }

    case 'blues_quick_change': {
      const i7 = M(0, '7');
      const iv7 = M(5, '7');
      const v7 = M(7, '7');
      return formatSectionedChart([
        { label: 'A', bars: [i7, iv7, i7, i7] },
        { label: 'B', bars: [iv7, iv7, i7, i7] },
        { label: 'Turnaround', bars: [v7, iv7, i7, v7] },
      ]);
    }

    case 'jazz_blues_12':
      return formatSectionedChart([
        {
          label: 'A',
          bars: [
            M(0, '7'),
            M(5, '7'),
            M(0, '7'),
            `${M(7, 'm7')} ${M(0, '7')}`,
          ],
        },
        {
          label: 'B',
          bars: [
            M(5, '7'),
            M(6, 'dim'),
            M(0, '7'),
            `${M(4, 'm7')} ${M(9, '7')}`,
          ],
        },
        {
          label: 'Turnaround',
          bars: [
            M(2, 'm7'),
            M(7, '7'),
            `${M(0, '7')} ${M(9, '7')}`,
            `${M(2, 'm7')} ${M(7, '7')}`,
          ],
        },
      ]);

    case 'minor_blues_12':
      return formatSectionedChart([
        { label: 'A', bars: [m(0, 'm7'), m(0, 'm7'), m(0, 'm7'), m(0, 'm7')] },
        { label: 'B', bars: [m(5, 'm7'), m(5, 'm7'), m(0, 'm7'), m(0, 'm7')] },
        { label: 'Turnaround', bars: [m(8, 'maj7'), m(7, '7'), m(0, 'm7'), m(7, '7')] },
      ]);

    case 'slow_blues_6_8': {
      const i7 = M(0, '7');
      const iv7 = M(5, '7');
      const v7 = M(7, '7');
      return formatSectionedChart([
        { label: 'A', bars: [i7, iv7, i7, i7] },
        { label: 'B', bars: [iv7, iv7, i7, i7] },
        { label: 'Turnaround', bars: [v7, iv7, i7, v7] },
      ]);
    }

    case 'blues_extended_24': {
      const i7 = M(0, '7');
      const iv7 = M(5, '7');
      const v7 = M(7, '7');
      const vi7 = M(9, '7');
      const ii7 = M(2, 'm7');
      return formatSectionedChart([
        { label: 'A1', bars: [i7, i7, i7, i7, iv7, iv7, i7, i7] },
        { label: 'A2', bars: [i7, iv7, i7, i7, iv7, iv7, i7, vi7] },
        { label: 'Turnaround', bars: [ii7, ii7, v7, v7, i7, iv7, i7, v7] },
      ]);
    }

    case 'turnaround_8':
      return formatSectionedChart([
        {
          label: 'Turnaround',
          bars: [
            M(0, 'maj7'),
            M(9, '7'),
            M(2, 'm7'),
            M(7, '7'),
            M(4, 'm7'),
            M(9, '7'),
            M(2, 'm7'),
            M(7, '7'),
          ],
        },
      ]);

    case 'bossa_classic_16':
      return formatSectionedChart([
        {
          label: 'A',
          bars: [
            M(0, 'maj7'),
            M(0, 'maj7'),
            M(2, '7'),
            M(2, '7'),
            M(2, 'm7'),
            M(7, '7'),
            M(0, 'maj7'),
            // The subV7 falls to the tonic, so it is a bII in every key
            `${transposeClean(key, 1, true)}7`,
          ],
        },
        {
          label: 'B',
          bars: [
            M(5, 'maj7'),
            M(5, 'm7'),
            M(4, 'm7'),
            M(9, '7'),
            M(2, 'm7'),
            M(7, '7'),
            M(0, 'maj7'),
            `${M(2, 'm7')} ${M(7, '7')}`,
          ],
        },
      ]);

    case 'autumn_cycle_16':
      return formatSectionedChart([
        {
          label: 'A',
          bars: [
            M(2, 'm7'),
            M(7, '7'),
            M(0, 'maj7'),
            M(5, 'maj7'),
            M(11, 'm7b5'),
            M(4, '7'),
            M(9, 'm7'),
            M(9, 'm7'),
          ],
        },
        {
          label: 'B',
          bars: [
            M(11, 'm7b5'),
            M(4, '7'),
            M(9, 'm7'),
            M(9, 'm7'),
            M(2, 'm7'),
            M(7, '7'),
            M(0, 'maj7'),
            M(0, 'maj7'),
          ],
        },
      ]);

    case 'rhythm_changes_32': {
      const aSection = [
        `${M(0, 'maj7')} ${M(9, 'm7')}`,
        `${M(2, 'm7')} ${M(7, '7')}`,
        `${M(4, 'm7')} ${M(9, '7')}`,
        `${M(2, 'm7')} ${M(7, '7')}`,
        `${M(0, 'maj7')} ${M(0, '7')}`,
        `${M(5, 'maj7')} ${M(5, 'm7')}`,
        `${M(0, 'maj7')} ${M(7, '7')}`,
        M(0, 'maj7'),
      ];
      const bBridge = [
        M(4, '7'),
        M(4, '7'),
        M(9, '7'),
        M(9, '7'),
        M(2, '7'),
        M(2, '7'),
        M(7, '7'),
        M(7, '7'),
      ];
      return formatSectionedChart([
        { label: 'A1', bars: aSection },
        { label: 'A2', bars: aSection },
        { label: 'B (Ponte)', bars: bBridge },
        { label: 'A3', bars: aSection },
      ]);
    }
  }
}

export interface BuildPresetYamlOptions {
  presetId: ProgressionPresetId;
  key: string;
  instrument?: InstrumentId;
  style?: BackingStyle;
  comp?: CompInstrument;
  tempo?: number;
  time?: string;
  title?: string;
  countIn?: boolean;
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
  const keyLabel = preset.isMinor ? `${options.key}m` : options.key;

  const built = buildBackingYamlFromChords(progression, {
    title: options.title ?? `${preset.name} em ${keyLabel}`,
    key: keyLabel,
    instrument: options.instrument ?? 'bass_5_beadg',
    time: options.time ?? preset.time,
    tempo: options.tempo ?? preset.defaultTempo,
    style: options.style ?? preset.defaultStyle,
    comp: options.comp ?? preset.defaultComp,
    countIn: options.countIn,
  });

  return {
    progression,
    yaml: built.yaml,
    invalidChords: built.invalidChords,
  };
}
