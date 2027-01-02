import {
  BACKING_STYLE_LIST,
  STUDY_LEVELS,
  type EpartDocument,
  type StudyLevel,
} from '@epart/core';
import type { StudyEntry } from './types/studies';

export type StudyModeFilter = 'all' | 'study' | 'backing';

/** As they are in the folder, or the ones practiced last first. */
export type StudyOrder = 'folder' | 'recent';

export interface StudyFilters {
  query: string;
  mode: StudyModeFilter;
  /** Instrument label; empty for any. */
  instrument: string;
  /** Key as written in the study; empty for any. */
  key: string;
  /** Empty for any. */
  level: StudyLevel | '';
  favoritesOnly: boolean;
}

export const NO_FILTERS: StudyFilters = {
  query: '',
  mode: 'all',
  instrument: '',
  key: '',
  level: '',
  favoritesOnly: false,
};

export const LEVEL_LABELS: Record<StudyLevel, string> = {
  beginner: 'Iniciante',
  intermediate: 'Intermediário',
  advanced: 'Avançado',
};

const NOTE_NAMES: Record<string, string> = {
  C: 'Dó',
  D: 'Ré',
  E: 'Mi',
  F: 'Fá',
  G: 'Sol',
  A: 'Lá',
  B: 'Si',
};

/** As they are written in the studies, which is in English. */
const SCALE_NAMES: Record<string, string> = {
  major: 'maior',
  minor: 'menor',
  ionian: 'jônio',
  dorian: 'dórico',
  phrygian: 'frígio',
  lydian: 'lídio',
  mixolydian: 'mixolídio',
  aeolian: 'eólio',
  locrian: 'lócrio',
  'mixolydian b6': 'mixolídio b6',
  'mixolydian b9': 'mixolídio b9',
  'lydian dominant': 'lídio dominante',
  'lydian augmented': 'lídio aumentado',
  'phrygian dominant': 'frígio dominante',
  'harmonic minor': 'menor harmônica',
  'melodic minor': 'menor melódica',
  'major pentatonic': 'pentatônica maior',
  'minor pentatonic': 'pentatônica menor',
  altered: 'alterada',
  'whole tone': 'tons inteiros',
  diminished: 'diminuta',
  'half-whole diminished': 'diminuta semitom-tom',
};

/** "G mixolydian" → "G mixolídio". A name that is not known is returned untouched. */
export function formatScale(scale: string): string {
  const [, root, name] = /^([A-G][#b]?)\s+(.+)$/.exec(scale.trim()) ?? [];
  const known = name && SCALE_NAMES[name.toLowerCase()];
  return known ? `${root} ${known}` : scale;
}

/** "Am" → "Lá menor". Anything that is not a plain key is returned untouched. */
export function formatKey(key: string): string {
  const match = /^([A-G])([#b]?)\s*(.*)$/.exec(key.trim());
  if (!match) return key;
  const [, letter, accidental, quality] = match;
  const sign = accidental === '#' ? '♯' : accidental === 'b' ? '♭' : '';
  const name = ['', 'maj'].includes(quality)
    ? 'maior'
    : ['m', 'min'].includes(quality)
      ? 'menor'
      : SCALE_NAMES[quality.toLowerCase()];
  return name ? `${NOTE_NAMES[letter]}${sign} ${name}` : key;
}

/** Name of a pitch, without its octave: "C#2" → "Dó♯". */
export function noteName(pitch: string): string {
  return formatKey(pitch.replace(/-?\d+$/, '')).replace(' maior', '');
}

const STYLE_LABELS: Record<string, string> = Object.fromEntries(
  BACKING_STYLE_LIST.map((s) => [s.id, s.label]),
);

const COMP_LABELS: Record<string, string> = {
  rhodes: 'Rhodes',
  acoustic_guitar: 'Violão',
  none: 'Sem harmonia',
};

export function styleLabel(doc: EpartDocument): string {
  return STYLE_LABELS[doc.backing.style] ?? doc.backing.style;
}

export function compLabel(doc: EpartDocument): string {
  return COMP_LABELS[doc.backing.comp] ?? doc.backing.comp;
}

export function measureCountLabel(doc: EpartDocument): string {
  const count = doc.measures.length;
  return `${count} ${count === 1 ? 'compasso' : 'compassos'}`;
}

/** What helps to pick a study from a list. */
export function studySummary(doc: EpartDocument): string {
  return [
    doc.instrumentProfile.label,
    `${doc.tempo.default} BPM`,
    ...(doc.key ? [formatKey(doc.key)] : []),
  ].join(' · ');
}

/** Style, length and level. */
export function studyDetails(doc: EpartDocument): string {
  return [
    styleLabel(doc),
    measureCountLabel(doc),
    ...(doc.level ? [LEVEL_LABELS[doc.level]] : []),
  ].join(' · ');
}

export function studyTitle(entry: StudyEntry): string {
  return entry.validation.document?.title ?? entry.filename;
}

function normalize(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    // Keyboards do not have these
    .replace(/♯/g, '#')
    .replace(/♭/g, 'b')
    .toLowerCase();
}

/** The ways to name a key that `studySummary` does not show. */
function otherKeyNames(key: string): string {
  const spelled = formatKey(key).replace('♯', ' sustenido').replace('♭', ' bemol');
  return `${key} ${spelled}`;
}

/**
 * The filters without the ones whose value no study has anymore: the menus cannot show it, and the
 * list would be empty for no visible reason.
 */
export function availableFilters(
  filters: StudyFilters,
  { instruments, keys, levels }: ReturnType<typeof filterOptions>,
): StudyFilters {
  const { instrument, key, level } = filters;
  return {
    ...filters,
    instrument: instruments.includes(instrument) ? instrument : '',
    key: keys.includes(key) ? key : '',
    level: level && levels.includes(level) ? level : '',
  };
}

export function filterStudies(
  studies: StudyEntry[],
  filters: StudyFilters,
  favorites: readonly string[] = [],
): StudyEntry[] {
  const words = normalize(filters.query).split(/\s+/).filter(Boolean);
  return studies.filter((entry) => {
    const doc = entry.validation.document;
    if (filters.mode !== 'all' && doc?.mode !== filters.mode) return false;
    if (filters.instrument && doc?.instrumentProfile.label !== filters.instrument) return false;
    if (filters.key && doc?.key !== filters.key) return false;
    if (filters.level && doc?.level !== filters.level) return false;
    if (filters.favoritesOnly && !favorites.includes(entry.id)) return false;
    if (words.length === 0) return true;
    const haystack = normalize(
      [
        entry.relativePath,
        studyTitle(entry),
        ...(doc ? [doc.artist ?? '', studySummary(doc), studyDetails(doc)] : []),
        ...(doc?.key ? [otherKeyNames(doc.key)] : []),
      ].join(' '),
    );
    return words.every((word) => haystack.includes(word));
  });
}

const reuse = <T>(old: T, next: T): T =>
  JSON.stringify(old) === JSON.stringify(next) ? old : next;

/** Keeps the measures an edit did not touch, so that only the others are drawn again. */
export function reuseMeasures(old: StudyEntry | undefined, next: StudyEntry): StudyEntry {
  const before = old?.validation.document;
  const after = next.validation.document;
  if (!before || !after) return next;
  const document = {
    ...after,
    time: reuse(before.time, after.time),
    instrumentProfile: reuse(before.instrumentProfile, after.instrumentProfile),
    measures: after.measures.map((measure, i) => reuse(before.measures[i], measure)),
  };
  return { ...next, validation: { ...next.validation, document } };
}

/**
 * Keeps the entries whose file did not change, so a reload of the list does not look like an edit
 * of the open study, which would stop the music. `prepare` is applied to the others.
 */
export function reuseUnchanged(
  previous: StudyEntry[],
  next: StudyEntry[],
  prepare: (entry: StudyEntry) => StudyEntry = (entry) => entry,
): StudyEntry[] {
  const known = new Map(previous.map((entry) => [entry.id, entry]));
  return next.map((entry) => {
    const old = known.get(entry.id);
    return old && old.rawYaml === entry.rawYaml ? old : reuseMeasures(old, prepare(entry));
  });
}

/** Instruments, keys and levels present in the library, for the filter menus. */
export function filterOptions(studies: StudyEntry[]): {
  instruments: string[];
  keys: string[];
  levels: StudyLevel[];
} {
  const docs = studies.flatMap((entry) => entry.validation.document ?? []);
  const unique = (values: string[]) =>
    [...new Set(values)].sort((a, b) => a.localeCompare(b, 'pt-BR'));
  return {
    instruments: unique(docs.map((doc) => doc.instrumentProfile.label)),
    keys: unique(docs.flatMap((doc) => doc.key ?? [])),
    levels: STUDY_LEVELS.filter((level) => docs.some((doc) => doc.level === level)),
  };
}
