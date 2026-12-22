import type { BackingStyle } from '../types.js';
import {
  DEGREES,
  PHRASES,
  RELATED_TWO,
  type DegreeInfo,
  type HarmonicRole,
  type HarmonyLevel,
  type HarmonyMode,
  type PhraseEntry,
  type PhraseSlot,
  type StyleFamily,
} from './harmony-vocabulary.js';

/** Each bar holds one or two degree names. */
export type DegreeBar = string[];

const LEVELS: readonly HarmonyLevel[] = ['diatonic', 'intermediate', 'jazz'];

/** How much each level still borrows from the simpler ones: [same level, one below, two below]. */
const LEVEL_MIX = [1, 0.35, 0.12] as const;

/** Share of phrases built chord by chord instead of taken from the vocabulary. */
const CHAINED_PHRASE_RATE = 0.22;
const STYLE_BOOST = 2.2;
const REPEATED_PHRASE_FACTOR = 0.2;

const STYLE_FAMILY: Record<BackingStyle, StyleFamily | null> = {
  pop_rock: 'pop',
  ballad: 'pop',
  rock: 'rock',
  funk: 'groove',
  soul_motown: 'groove',
  reggae: 'groove',
  bossa: 'latin',
  samba: 'latin',
  jazz_swing: 'jazz',
  blues_shuffle: null,
  slow_blues_6_8: null,
  metronome_only: null,
};

const ROLE_FLOW: Record<HarmonicRole, Record<HarmonicRole, number>> = {
  T: { T: 0.7, S: 1.1, D: 0.8 },
  S: { T: 0.6, S: 0.6, D: 1.4 },
  D: { T: 1.5, S: 0.3, D: 0.5 },
};

const INTERVAL_SEMITONES: Record<string, number> = {
  '1P': 0, '1A': 1, '2m': 1, '2M': 2, '2A': 3, '3m': 3, '3M': 4, '4P': 5,
  '4A': 6, '5P': 7, '5A': 8, '6m': 8, '6M': 9, '7m': 10, '7M': 11,
};

function weightedPick<T>(items: ReadonlyArray<readonly [T, number]>, rng: () => number): T {
  const total = items.reduce((sum, [, w]) => sum + w, 0);
  let r = rng() * total;
  for (const [item, w] of items) {
    r -= w;
    if (r < 0) return item;
  }
  return items[items.length - 1][0];
}

function parsePhrase(text: string): DegreeBar[] {
  return text.split(' ').map((bar) => bar.split('-'));
}

function lastOf(bars: readonly DegreeBar[]): string | undefined {
  return bars[bars.length - 1]?.slice(-1)[0];
}

/** How naturally `next` follows `prev`, by harmonic function and root motion (≈1 is neutral). */
function flow(prev: DegreeInfo, next: DegreeInfo): number {
  const motion =
    (INTERVAL_SEMITONES[next.interval] - INTERVAL_SEMITONES[prev.interval] + 12) % 12;
  if (motion === 0) return prev.suffix === next.suffix ? 0.35 : 0.9;
  if (prev.applied) return motion === 5 || motion === 11 ? 3 : 0.02;
  const base = ROLE_FLOW[prev.role][next.role];
  return motion === 5 ? base * 1.5 : base;
}

export interface HarmonyEngineOptions {
  mode: HarmonyMode;
  level: HarmonyLevel;
  style?: BackingStyle;
  rng: () => number;
}

/**
 * Builds phrases by drawing common progressions (weighted by how usual they are, by style and
 * by how well they connect to the previous chord) and, now and then, by chaining chords.
 */
export class HarmonyEngine {
  private readonly degrees: Record<string, DegreeInfo>;
  private readonly levelIdx: number;
  private readonly family: StyleFamily | null;
  private readonly used = new Set<string>();
  private readonly rng: () => number;

  constructor(private readonly options: HarmonyEngineOptions) {
    this.degrees = DEGREES[options.mode];
    this.levelIdx = LEVELS.indexOf(options.level);
    this.family = options.style ? STYLE_FAMILY[options.style] : null;
    this.rng = options.rng;
  }

  /**
   * @param before bars already written, to connect with
   * @param ownLevel only use phrases of the requested level (gives the piece its color)
   * @param closesForm the piece loops back to its first chord right after this phrase
   */
  phrase(
    slot: PhraseSlot,
    before: readonly DegreeBar[] = [],
    { ownLevel = false, closesForm = false } = {},
  ): DegreeBar[] {
    if (this.options.mode !== 'blues' && this.rng() < CHAINED_PHRASE_RATE) {
      const chained = this.chain(slot, before, closesForm);
      if (!ownLevel || this.hasLevelColor(chained)) return chained;
    }

    const candidates = this.pool(slot, ownLevel).map(([weight, text, styles]) => {
      const bars = parsePhrase(text);
      const score =
        weight *
        this.styleFactor(styles) *
        this.connection(before, bars, closesForm) *
        (this.used.has(text) ? REPEATED_PHRASE_FACTOR : 1);
      return [text, score] as const;
    });
    const chosen = weightedPick(candidates, this.rng);
    this.used.add(chosen);
    return parsePhrase(chosen);
  }

  /** Two-bar ending taken from the common cadences, to close a phrase already started. */
  ending(before: readonly DegreeBar[], form: readonly DegreeBar[]): DegreeBar[] {
    const candidates = this.pool('cadence', false).map(([weight, text, styles]) => {
      const bars = parsePhrase(text).slice(2);
      const seam = this.connection(before, bars, false) * this.seam(lastOf(bars), form[0]?.[0]);
      return [bars, weight * this.styleFactor(styles) * seam] as const;
    });
    return weightedPick(candidates, this.rng);
  }

  private pool(slot: PhraseSlot, ownLevel: boolean): PhraseEntry[] {
    const result: PhraseEntry[] = [];
    for (let distance = 0; distance <= (ownLevel ? 0 : this.levelIdx); distance++) {
      const entries = PHRASES[this.options.mode][LEVELS[this.levelIdx - distance]][slot] ?? [];
      const total = entries.reduce((sum, [w]) => sum + w, 0);
      // Normalized per level, so a longer list does not weigh more than a shorter one
      for (const [w, text, styles] of entries) {
        result.push([(w / total) * LEVEL_MIX[distance], text, styles]);
      }
    }
    return result;
  }

  private styleFactor(styles?: readonly StyleFamily[]): number {
    return this.family && styles?.includes(this.family) ? STYLE_BOOST : 1;
  }

  private seam(prev: string | undefined, next: string | undefined): number {
    return prev && next ? flow(this.degrees[prev], this.degrees[next]) : 1;
  }

  /** Softened (square root) so that it refines, and never overrides, how common a phrase is. */
  private connection(
    before: readonly DegreeBar[],
    bars: readonly DegreeBar[],
    closesForm: boolean,
  ): number {
    // A phrase that is the whole piece was already written to loop by itself
    if (before.length === 0) return 1;
    const into = this.seam(lastOf(before), bars[0][0]);
    return Math.sqrt(closesForm ? into * this.seam(lastOf(bars), before[0][0]) : into);
  }

  private hasLevelColor(bars: readonly DegreeBar[]): boolean {
    const { level } = this.options;
    return (
      level === 'diatonic' ||
      bars.some(
        (bar) =>
          (level === 'jazz' && bar.length > 1) || bar.some((d) => this.degrees[d].level === level),
      )
    );
  }

  /** Chains chords by function. Loops and closing phrases always end with a common cadence. */
  private chain(slot: PhraseSlot, before: readonly DegreeBar[], closesForm: boolean): DegreeBar[] {
    const available = Object.entries(this.degrees).filter(
      ([, d]) => d.weight > 0 && LEVELS.indexOf(d.level) <= this.levelIdx,
    );
    const endsWithCadence = slot === 'cadence' || slot === 'loop';
    const startsPiece = before.length === 0;
    const length = endsWithCadence ? 2 : 4;
    const bars: DegreeBar[] = [];
    let prev = lastOf(before);

    for (let i = 0; i < length; i++) {
      const isLast = i === length - 1;
      const candidates = available.map(([name, info]) => {
        let weight = info.weight * this.seam(prev, name);
        if (i === 0 && (startsPiece || slot === 'open')) {
          if (info.role !== 'T') weight *= 0.1;
          else if (info.interval === '1P') weight *= 6;
        }
        if (slot === 'bridge' && i === 0 && info.interval === '1P') weight *= 0.1;
        // Do not leave an applied dominant hanging at the end of a section
        if (isLast && info.applied) weight = 0;
        return [name, weight] as const;
      });
      prev = weightedPick(candidates, this.rng);
      bars.push([prev]);
    }

    const colored = this.options.level === 'jazz' ? this.addRelatedTwos(bars) : bars;
    if (!endsWithCadence) return colored;
    const soFar = [...before, ...colored];
    return [...colored, ...this.ending(soFar, closesForm ? soFar : [])];
  }

  private addRelatedTwos(bars: readonly DegreeBar[]): DegreeBar[] {
    return bars.map((bar, i) => {
      const two = RELATED_TWO[this.options.mode][bar[0]];
      if (!two || bars[i - 1]?.[0] === two || this.rng() > 0.5) return bar;
      return [two, bar[0]];
    });
  }
}
