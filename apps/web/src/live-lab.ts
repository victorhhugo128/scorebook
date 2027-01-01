import {
  buildBackingYamlFromChords,
  buildPresetProgression,
  capitalizeChords,
  compareWith,
  generateChordProgression,
  getBackingStyleInfo,
  MUSICAL_KEYS,
  swapChord,
  transposeProgressionToKey,
  validateEpartYaml,
  type BackingStyle,
  type ChordPlace,
  type ChordPosition,
  type CompInstrument,
  type CompVoicing,
  type EpartDocument,
  type GeneratorBarCount,
  type GeneratorComplexity,
  type GeneratorMode,
  type InstrumentId,
  type MusicalKey,
  type ProgressionPresetInfo,
  type ValidationResult,
} from '@epart/core';

import type { MeasureRange } from './parts';

/*
 * State logic for "Toque Livre" (live lab). Everything here is in-memory only;
 * a file is written to data/studies/ only when the player explicitly saves.
 */

export type LabEvolution = 'repeat' | 'new' | 'semitone' | 'fourths';
export type LabEvery = 1 | 2 | 4;

export interface LabProgression {
  text: string;
  title: string;
  key: MusicalKey;
  isMinor: boolean;
  /** Sound the progression brings along (presets); applied once, when it enters. */
  sound?: Partial<LabSound>;
}

export interface LabSound {
  instrument: InstrumentId;
  style: BackingStyle;
  comp: CompInstrument;
  voicing: CompVoicing;
  time: string;
  tempo: number;
}

/** What a chord is compared with: another one, or itself in another position. */
export type LabSwap =
  | { type: 'chord'; symbol: string }
  | { type: 'position'; position: ChordPosition };

/** Two versions of the progression: A is the current one, and B has one chord changed. */
export interface LabComparison {
  place: ChordPlace;
  /** Null until the player picks what to compare with. */
  swap: LabSwap | null;
  heard: 'a' | 'b';
  /** Goes from one version to the other each time the loop closes. */
  alternates: boolean;
}

export interface LiveLabState {
  sound: LabSound;
  key: MusicalKey;
  mode: GeneratorMode;
  /** The mode was picked after the progression, so chords written now follow it. */
  modePicked: boolean;
  bars: GeneratorBarCount;
  complexity: GeneratorComplexity;
  evolution: LabEvolution;
  /** How many passes each progression lasts before evolving. */
  every: LabEvery;
  current: LabProgression;
  /** Progression waiting for the loop to close; `auto` ones wait for `every` passes. */
  queued: { progression: LabProgression; auto: boolean } | null;
  loopsPlayed: number;
  /** While it lasts, the progression does not evolve. Any other progression ends it. */
  comparison: LabComparison | null;
  /** Previously played progressions, most recent first. */
  history: LabProgression[];
}

export type LabSettings = Pick<LiveLabState, 'mode' | 'bars' | 'complexity' | 'evolution' | 'every'>;

const HISTORY_LIMIT = 8;
const MAX_REROLLS = 12;

export function shiftMusicalKey(current: MusicalKey, semitones: number): MusicalKey {
  const idx = Math.max(0, MUSICAL_KEYS.indexOf(current));
  return MUSICAL_KEYS[(((idx + semitones) % 12) + 12) % 12];
}

export function labKeyLabel(progression: Pick<LabProgression, 'key' | 'isMinor'>): string {
  return progression.isMinor ? `${progression.key}m` : progression.key;
}

function isMinorMode(mode: GeneratorMode): boolean {
  return mode === 'minor' || mode === 'dorian';
}

/** Rolls a progression from the lab settings, avoiding an immediate repeat of `avoidText`. */
export function rollProgression(
  settings: Pick<LiveLabState, 'key' | 'mode' | 'bars' | 'complexity'> & {
    sound: Pick<LabSound, 'style'>;
  },
  avoidText?: string,
): LabProgression {
  const { key, mode, bars, complexity } = settings;
  const options = { key, mode, bars, complexity, style: settings.sound.style };
  let result = generateChordProgression(options);
  for (let i = 0; i < MAX_REROLLS && result.progression === avoidText; i++) {
    result = generateChordProgression(options);
  }
  return {
    text: result.progression,
    title: result.title,
    key: settings.key,
    isMinor: isMinorMode(settings.mode),
  };
}

export function transposeProgression(
  progression: LabProgression,
  nextKey: MusicalKey,
): LabProgression {
  const next = { ...progression, key: nextKey };
  return {
    ...next,
    text: transposeProgressionToKey(progression.text, labKeyLabel(progression), labKeyLabel(next)),
    title: progression.title.replace(/\bem [A-G][#b]?m?(?=\s|$)/, `em ${labKeyLabel(next)}`),
  };
}

/** Classic preset in the given key; keeps the running tempo unless `withTempo`. */
export function presetProgression(
  preset: ProgressionPresetInfo,
  key: MusicalKey,
  withTempo: boolean,
): LabProgression {
  const isMinor = Boolean(preset.isMinor);
  return {
    text: buildPresetProgression(preset.id, key),
    title: `${preset.name} em ${labKeyLabel({ key, isMinor })}`,
    key,
    isMinor,
    sound: {
      style: preset.defaultStyle,
      comp: preset.defaultComp,
      time: preset.time,
      ...(withTempo ? { tempo: preset.defaultTempo } : {}),
    },
  };
}

/** Prepares the next automatic progression, unless the player has already queued one. */
function withAutoQueue(state: LiveLabState): LiveLabState {
  if (state.queued && !state.queued.auto) return state;
  if (state.evolution === 'repeat') return { ...state, queued: null };
  const progression =
    state.evolution === 'new'
      ? rollProgression(state, state.current.text)
      : transposeProgression(
          state.current,
          shiftMusicalKey(state.current.key, state.evolution === 'semitone' ? 1 : 5),
        );
  return { ...state, queued: { progression, auto: true } };
}

/** Makes a progression the current one right away. */
export function enterProgression(state: LiveLabState, progression: LabProgression): LiveLabState {
  const { sound, ...current } = progression;
  const history = [
    state.current,
    ...state.history.filter((h) => h.text !== state.current.text),
  ]
    .filter((h) => h.text !== progression.text)
    .slice(0, HISTORY_LIMIT);
  return withAutoQueue({
    ...state,
    sound: sound ? { ...state.sound, ...sound } : state.sound,
    key: progression.key,
    current,
    queued: null,
    loopsPlayed: 0,
    comparison: null,
    history,
  });
}

/** While playing, waits for the end of the loop; otherwise enters immediately. */
export function submitProgression(
  state: LiveLabState,
  progression: LabProgression,
  isPlaying: boolean,
): LiveLabState {
  const next = { ...state, modePicked: false, comparison: null };
  if (!isPlaying) return enterProgression(next, progression);
  return { ...next, key: progression.key, queued: { progression, auto: false } };
}

/** The progression the controls act on: the one the player asked for, or what is playing. */
const chosenProgression = ({ queued, current }: LiveLabState): LabProgression =>
  queued && !queued.auto ? queued.progression : current;

/** Takes the progression to another key. */
export function changeLabKey(
  state: LiveLabState,
  key: MusicalKey,
  isPlaying: boolean,
): LiveLabState {
  const moved = transposeProgression(chosenProgression(state), key);
  return { ...submitProgression(state, moved, isPlaying), modePicked: state.modePicked };
}

/** The progression of chords written by the player, in the key and the mode in use. */
export function writtenProgression(state: LiveLabState, written: string): LabProgression {
  // Otherwise neither the bass nor a change of key would find them
  const text = capitalizeChords(written);
  const { key } = state;
  const isMinor = state.modePicked ? isMinorMode(state.mode) : chosenProgression(state).isMinor;
  return { text, title: `Cifra livre em ${labKeyLabel({ key, isMinor })}`, key, isMinor };
}

/** Called each time the loop closes. */
export function advanceOnLoop(state: LiveLabState): LiveLabState {
  const { comparison } = state;
  if (comparison) {
    if (!comparison.swap || !comparison.alternates) return state;
    return { ...state, comparison: { ...comparison, heard: comparison.heard === 'a' ? 'b' : 'a' } };
  }
  const loopsPlayed = state.loopsPlayed + 1;
  const { queued } = state;
  if (queued && (!queued.auto || loopsPlayed >= state.every)) {
    return enterProgression(state, queued.progression);
  }
  return { ...state, loopsPlayed };
}

export function cancelQueued(state: LiveLabState): LiveLabState {
  return withAutoQueue({ ...state, key: state.current.key, queued: null });
}

/** Whether a progression asked for by the player is about to take the place of this one. */
export const isAboutToChange = ({ queued }: LiveLabState): boolean =>
  queued !== null && !queued.auto;

/** Opens the comparison of a chord, still without anything to compare it with. */
export function openComparison(state: LiveLabState, place: ChordPlace): LiveLabState {
  if (isAboutToChange(state)) return state;
  return { ...state, comparison: { place, swap: null, heard: 'a', alternates: true } };
}

export function changeComparison(
  state: LiveLabState,
  patch: Partial<Omit<LabComparison, 'place'>>,
): LiveLabState {
  return state.comparison
    ? { ...state, comparison: { ...state.comparison, ...patch } }
    : state;
}

/**
 * Changes the sound of the lab. When every chord gets another position, or there is no comping,
 * the one being compared has to be picked again.
 */
export function changeLabSound(state: LiveLabState, patch: Partial<LabSound>): LiveLabState {
  const next = { ...state, sound: { ...state.sound, ...patch } };
  const isPositionGone =
    state.comparison?.swap?.type === 'position' &&
    (next.sound.voicing !== state.sound.voicing || next.sound.comp === 'none');
  return isPositionGone ? changeComparison(next, { swap: null, heard: 'a' }) : next;
}

export const closeComparison = (state: LiveLabState): LiveLabState =>
  state.comparison ? { ...state, comparison: null } : state;

/** The progression with the other chord; null when there is none, as for another position. */
function swappedProgression({
  current,
  comparison,
}: Pick<LiveLabState, 'current' | 'comparison'>): LabProgression | null {
  if (comparison?.swap?.type !== 'chord') return null;
  return { ...current, text: swapChord(current.text, comparison.place, comparison.swap.symbol) };
}

/** Makes the version B the current progression. */
export function keepSwap(state: LiveLabState): LiveLabState {
  const swapped = swappedProgression(state);
  return swapped ? enterProgression(state, swapped) : state;
}

/** The version B, with all the rest as in the original. Null until there is one. */
export function buildComparison(
  state: Pick<LiveLabState, 'current' | 'sound' | 'comparison'>,
  original: EpartDocument,
): EpartDocument | null {
  const { comparison, sound } = state;
  if (!comparison?.swap) return null;
  const { place, swap } = comparison;
  if (swap.type === 'position') return compareWith(original, original, place, swap.position);
  const swapped = swappedProgression(state)!;
  const { document } = buildLabDocument(swapped, sound).validation;
  return document ? compareWith(original, document, place) : null;
}

/** The chord with what comes before and after it, where the difference is easier to hear. */
export const passageAround = (measure: number, count: number): MeasureRange => ({
  start: Math.max(0, measure - 1),
  end: Math.min(count - 1, measure + 1),
});

export function updateLabSettings(
  state: LiveLabState,
  patch: Partial<LabSettings>,
): LiveLabState {
  const next = { ...state, ...patch, modePicked: state.modePicked || patch.mode !== undefined };
  const keepsQueue = Object.keys(patch).every((k) => k === 'every');
  return keepsQueue ? next : withAutoQueue(next);
}

/** Appends " 2", " 3"… when a study with this title already exists. */
export function uniqueTitle(title: string, taken: readonly string[]): string {
  let candidate = title;
  for (let n = 2; taken.includes(candidate); n++) candidate = `${title} ${n}`;
  return candidate;
}

/** Builds the playable document in memory; the YAML is what gets saved on demand. */
export function buildLabDocument(
  progression: LabProgression,
  sound: LabSound,
  extras: { countIn?: boolean; fills?: boolean } = {},
): { yaml: string; validation: ValidationResult; invalidChords: string[] } {
  const built = buildBackingYamlFromChords(progression.text, {
    title: progression.title,
    key: labKeyLabel(progression),
    ...sound,
    ...extras,
  });
  return {
    yaml: built.yaml,
    validation: validateEpartYaml(built.yaml),
    invalidChords: built.invalidChords,
  };
}

export function createInitialLiveLabState(): LiveLabState {
  const settings = {
    key: 'C' as MusicalKey,
    mode: 'major' as GeneratorMode,
    bars: 8 as GeneratorBarCount,
    complexity: 'intermediate' as GeneratorComplexity,
  };
  const info = getBackingStyleInfo('pop_rock');
  return {
    ...settings,
    sound: {
      instrument: 'bass_5_beadg',
      style: info.id,
      comp: info.defaultComp,
      voicing: 'auto',
      time: info.defaultTime,
      tempo: info.defaultTempo,
    },
    modePicked: false,
    evolution: 'repeat',
    every: 2,
    current: rollProgression({ ...settings, sound: { style: info.id } }),
    queued: null,
    loopsPlayed: 0,
    comparison: null,
    history: [],
  };
}
