import type { EpartDocument } from '@epart/core';
import type { LoopConfig, MixerState, RampConfig } from './audio/AudioEngine';
import { readStored, writeStored } from './storage';

const STORAGE_KEY = 'epart-study-settings-v1';

/** Practice settings that belong to one study. */
export interface StudySettings {
  bpm: number;
  loop: LoopConfig;
  ramp: RampConfig;
  mixer: MixerState;
}

/** Only what the player changed, so what is later edited in the study file still shows. */
export interface StoredSettings {
  bpm?: number;
  /** Without a range, the loop covers the whole piece, whatever its length. */
  loop?: { enabled: boolean; range?: [start: number, end: number] };
  ramp?: Partial<RampConfig>;
  mixer?: Partial<MixerState>;
}

/** What the study file asks for. */
export function defaultSettings(doc: EpartDocument, guideBassActive = false): StudySettings {
  const { mix, comp } = doc.backing;
  return {
    bpm: doc.tempo.default,
    loop: { enabled: true, startMeasure: 0, endMeasure: Math.max(0, doc.measures.length - 1) },
    ramp: {
      enabled: Boolean(doc.tempo.ramp_bpm),
      stepBpm: doc.tempo.ramp_bpm ?? 5,
      targetBpm: doc.tempo.max,
    },
    mixer: {
      bass: mix.bass > 0 ? mix.bass : 0.8,
      comp: mix.comp > 0 ? mix.comp : 0.72,
      drums: mix.drums > 0 ? mix.drums : 0.65,
      muteBass: mix.bass === 0 && !(doc.mode === 'backing' && guideBassActive),
      muteComp: comp === 'none' || mix.comp === 0,
      muteDrums: mix.drums === 0,
    },
  };
}

function difference<T extends object>(base: T, value: T): Partial<T> | undefined {
  const changed = (Object.keys(base) as Array<keyof T>).filter((k) => value[k] !== base[k]);
  if (changed.length === 0) return undefined;
  return Object.fromEntries(changed.map((k) => [k, value[k]])) as Partial<T>;
}

/** The given settings as they should be stored; undefined where they match the study file. */
export function changesFrom(
  defaults: StudySettings,
  { bpm, loop, ramp, mixer }: Partial<StudySettings>,
): StoredSettings {
  const changes: StoredSettings = {};
  if (bpm !== undefined) changes.bpm = bpm === defaults.bpm ? undefined : bpm;
  if (ramp) changes.ramp = difference(defaults.ramp, ramp);
  if (mixer) changes.mixer = difference(defaults.mixer, mixer);
  if (loop) {
    const isWhole = loop.startMeasure === 0 && loop.endMeasure >= defaults.loop.endMeasure;
    if (!isWhole) {
      changes.loop = { enabled: loop.enabled, range: [loop.startMeasure, loop.endMeasure] };
    } else {
      changes.loop = loop.enabled ? undefined : { enabled: false };
    }
  }
  return changes;
}

export function applyStored(defaults: StudySettings, stored: StoredSettings): StudySettings {
  const lastMeasure = defaults.loop.endMeasure;
  const [start, end] = stored.loop?.range ?? [0, lastMeasure];
  // The study may have been shortened since
  const fits = start <= lastMeasure;
  return {
    bpm: stored.bpm ?? defaults.bpm,
    loop: {
      enabled: stored.loop?.enabled ?? defaults.loop.enabled,
      startMeasure: fits ? start : 0,
      endMeasure: fits ? Math.min(end, lastMeasure) : lastMeasure,
    },
    ramp: { ...defaults.ramp, ...stored.ramp },
    mixer: { ...defaults.mixer, ...stored.mixer },
  };
}

export function loadStudySettings(studyId: string): StoredSettings {
  return readStored<Record<string, StoredSettings>>(STORAGE_KEY, {})[studyId] ?? {};
}

export function saveStudySettings(studyId: string, changes: StoredSettings): void {
  const all = readStored<Record<string, StoredSettings>>(STORAGE_KEY, {});
  // Going through JSON drops the undefined ones, which are back to what the file asks for
  writeStored(STORAGE_KEY, { ...all, [studyId]: { ...all[studyId], ...changes } });
}
