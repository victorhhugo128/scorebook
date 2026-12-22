import { Note } from 'tonal';
import { getBackingStyleInfo } from '../backing-styles.js';
import type { BackingStyle } from '../types.js';
import { HarmonyEngine, type DegreeBar } from './harmony-engine.js';
import { DEGREES, type PhraseSlot } from './harmony-vocabulary.js';

export type GeneratorMode = 'major' | 'minor' | 'blues' | 'dorian';
export type GeneratorComplexity = 'diatonic' | 'intermediate' | 'jazz';
export type GeneratorBarCount = 4 | 8 | 12 | 16 | 24;

export interface ProgressionGeneratorOptions {
  key: string;
  mode: GeneratorMode;
  bars: GeneratorBarCount;
  complexity: GeneratorComplexity;
  style?: BackingStyle;
  /** Optional integer seed for reproducible generation (defaults to random). */
  seed?: number;
}

export interface GeneratedProgressionResult {
  progression: string;
  title: string;
  keyLabel: string;
  time: string;
  tempo: number;
  seed: number;
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

interface Section {
  label?: string;
  bars: DegreeBar[];
}

function formatBarsWithSections(
  sections: Array<{ label?: string; bars: string[] }>,
): string {
  return sections
    .map((sec) => {
      const lines: string[] = [];
      for (let i = 0; i < sec.bars.length; i += 4) {
        lines.push(`| ${sec.bars.slice(i, i + 4).join(' | ')} |`);
      }
      return sec.label ? `[${sec.label}] ${lines.join('\n')}` : lines.join('\n');
    })
    .join('\n');
}

/** 4-bar slots of each form. */
const FORMS: Record<GeneratorBarCount, ReadonlyArray<{ label?: string; slots: PhraseSlot[] }>> = {
  4: [{ slots: ['loop'] }],
  8: [
    { label: 'A', slots: ['open'] },
    { label: 'B', slots: ['cadence'] },
  ],
  12: [
    { label: 'A', slots: ['open'] },
    { label: 'B', slots: ['bridge'] },
    { label: 'C', slots: ['cadence'] },
  ],
  16: [
    { label: 'A1', slots: ['open'] },
    { label: 'A2', slots: ['open'] },
    { label: 'B', slots: ['bridge'] },
    { label: 'A3', slots: ['cadence'] },
  ],
  24: [
    { label: 'A', slots: ['open', 'open'] },
    { label: 'B', slots: ['bridge', 'bridge'] },
    { label: 'C', slots: ['open', 'cadence'] },
  ],
};

const BLUES_FORMS: typeof FORMS = {
  4: [{ label: 'Turnaround Blues', slots: ['blues4'] }],
  8: [{ label: 'Blues 8c', slots: ['blues8'] }],
  12: [
    { label: 'A', slots: ['bluesA'] },
    { label: 'B', slots: ['bluesB'] },
    { label: 'Turnaround', slots: ['bluesEnd'] },
  ],
  16: [
    { label: 'A', slots: ['bluesA'] },
    { label: 'B', slots: ['bluesB'] },
    { label: 'Vamp', slots: ['bluesVamp'] },
    { label: 'Turnaround', slots: ['bluesEnd'] },
  ],
  24: [
    { label: 'A1', slots: ['bluesA', 'bluesB'] },
    { label: 'A2', slots: ['bluesA', 'bluesB'] },
    { label: 'Turnaround', slots: ['bluesEnd8'] },
  ],
};

/** Chance of A2/A3 recalling A1 in the 16-bar AABA form, as songs usually do. */
const RECALL_RATE = 0.5;

function buildSections(options: ProgressionGeneratorOptions, rng: () => number): Section[] {
  const engine = new HarmonyEngine({
    mode: options.mode,
    level: options.complexity,
    style: options.style,
    rng,
  });
  const form = (options.mode === 'blues' ? BLUES_FORMS : FORMS)[options.bars];
  const isAaba = options.mode !== 'blues' && options.bars === 16;
  const phraseCount = form.reduce((sum, sec) => sum + sec.slots.length, 0);
  // At least one phrase is always drawn from the requested complexity. In AABA it is
  // A1 or the bridge, because the other two may recall A1.
  const ownIndex = isAaba ? (rng() < 0.5 ? 0 : 2) : Math.floor(rng() * phraseCount);

  const written: DegreeBar[] = [];
  let index = 0;
  return form.map(({ label, slots }) => {
    const bars: DegreeBar[] = [];
    for (const slot of slots) {
      let phrase: DegreeBar[];
      if (isAaba && index === 1 && rng() < RECALL_RATE) {
        phrase = written.slice(0, 4);
      } else if (isAaba && index === 3 && rng() < RECALL_RATE) {
        const opening = written.slice(0, 2);
        phrase = [...opening, ...engine.ending(opening, written)];
      } else {
        phrase = engine.phrase(slot, written, {
          ownLevel: index === ownIndex,
          closesForm: index === phraseCount - 1,
        });
      }
      bars.push(...phrase);
      written.push(...phrase);
      index += 1;
    }
    return { label, bars };
  });
}

const MODE_LABELS: Record<GeneratorMode, string> = {
  major: 'Maior',
  minor: 'Menor',
  blues: 'Blues',
  dorian: 'Dórico',
};

/**
 * Generates a chord progression with the functional harmony engine: common progressions weigh
 * more, each phrase connects to the previous one, and the style steers the choice. Supports
 * 4-bar loops up to 12/16/24-bar forms (including Blues).
 */
export function generateChordProgression(
  options: ProgressionGeneratorOptions,
): GeneratedProgressionResult {
  const seed = options.seed ?? Math.floor(Math.random() * 1_000_000);
  const rng = mulberry32(seed);

  const isMinor = options.mode === 'minor' || options.mode === 'dorian';
  const degrees = DEGREES[options.mode];
  const chordName = (degree: string) => {
    const { interval, suffix } = degrees[degree];
    // Spelled by degree (bVII of C is Bb, never A#), avoiding names like Cb or double flats
    return `${Note.simplify(Note.transpose(options.key, interval))}${suffix}`;
  };
  const sections = buildSections(options, rng).map(({ label, bars }) => ({
    label,
    bars: bars.map((bar) => bar.map(chordName).join(' ')),
  }));

  const styleInfo = getBackingStyleInfo(
    options.style ??
      (options.mode === 'blues'
        ? 'blues_shuffle'
        : options.mode === 'dorian'
          ? 'funk'
          : options.complexity === 'jazz'
            ? 'jazz_swing'
            : 'pop_rock'),
  );

  const keyLabel = isMinor ? `${options.key}m` : options.key;
  return {
    progression: formatBarsWithSections(sections),
    title: `Progressão ${MODE_LABELS[options.mode]} em ${keyLabel} (${options.bars}c)`,
    keyLabel,
    time: styleInfo.defaultTime,
    tempo: styleInfo.defaultTempo,
    seed,
  };
}
