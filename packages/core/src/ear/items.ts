/*
 * What the ear training asks about. Each exercise has its own items, brought in step by step from
 * the easiest to tell apart to the hardest.
 */

export const EAR_SKILLS = [
  'intervals',
  'degrees',
  'chords',
  'progressions',
  'phrases',
  'rhythm',
] as const;
export type EarSkill = (typeof EAR_SKILLS)[number];

export type EarMode = 'major' | 'minor';
export type IntervalDirection = 'up' | 'down' | 'both';

/** Something the player learns to recognize; also what they choose among when answering. */
export interface EarItem {
  /** Unique within the exercise. */
  id: string;
  /** What is written on the answer button. */
  label: string;
  /** Enough to tell it from every other item of the exercise. */
  name: string;
}

/** Names of the intervals within an octave, by semitones; `tonal` is how `tonal` calls them. */
export const INTERVAL_NAMES: ReadonlyArray<{ label: string; tonal: string }> = [
  { label: 'Uníssono', tonal: '1P' },
  { label: '2ª menor', tonal: '2m' },
  { label: '2ª maior', tonal: '2M' },
  { label: '3ª menor', tonal: '3m' },
  { label: '3ª maior', tonal: '3M' },
  { label: '4ª justa', tonal: '4P' },
  { label: 'Trítono', tonal: '4A' },
  { label: '5ª justa', tonal: '5P' },
  { label: '6ª menor', tonal: '6m' },
  { label: '6ª maior', tonal: '6M' },
  { label: '7ª menor', tonal: '7m' },
  { label: '7ª maior', tonal: '7M' },
  { label: '8ª justa', tonal: '8P' },
];

export interface EarChordQuality {
  id: string;
  label: string;
  /** Semitones above the root. */
  tones: readonly number[];
}

export const EAR_CHORDS: readonly EarChordQuality[] = [
  { id: 'maj', label: 'Maior', tones: [0, 4, 7] },
  { id: 'min', label: 'Menor', tones: [0, 3, 7] },
  { id: 'dim', label: 'Diminuto', tones: [0, 3, 6] },
  { id: 'aug', label: 'Aumentado', tones: [0, 4, 8] },
  { id: 'sus4', label: 'Sus4', tones: [0, 5, 7] },
  { id: 'dom7', label: '7 (dominante)', tones: [0, 4, 7, 10] },
  { id: 'maj7', label: '7M (maior com 7ª maior)', tones: [0, 4, 7, 11] },
  { id: 'min7', label: 'm7 (menor com 7ª)', tones: [0, 3, 7, 10] },
  { id: 'half', label: 'm7(b5) (meio-diminuto)', tones: [0, 3, 6, 10] },
  { id: 'dim7', label: 'dim7 (diminuto com 7ª)', tones: [0, 3, 6, 9] },
];

export interface EarHarmony {
  id: string;
  mode: EarMode;
  /** Roman numeral, small when the chord is minor. */
  label: string;
  /** Semitones from the tonic to the root. */
  root: number;
  /** Semitones above the root. */
  tones: readonly number[];
  /** How the progression generator writes it in the key of C. */
  symbol: string;
}

const MAJOR_TRIAD = [0, 4, 7];
const MINOR_TRIAD = [0, 3, 7];
const DOMINANT = [0, 4, 7, 10];

/** Chords of the progressions, from the tonic up. */
export const EAR_HARMONIES: readonly EarHarmony[] = [
  { id: 'major:I', mode: 'major', label: 'I', root: 0, tones: MAJOR_TRIAD, symbol: 'Cmaj7' },
  { id: 'major:ii', mode: 'major', label: 'ii', root: 2, tones: MINOR_TRIAD, symbol: 'Dm7' },
  { id: 'major:V/V', mode: 'major', label: 'V7/V', root: 2, tones: DOMINANT, symbol: 'D7' },
  { id: 'major:iii', mode: 'major', label: 'iii', root: 4, tones: MINOR_TRIAD, symbol: 'Em7' },
  { id: 'major:V/vi', mode: 'major', label: 'V7/vi', root: 4, tones: DOMINANT, symbol: 'E7' },
  { id: 'major:IV', mode: 'major', label: 'IV', root: 5, tones: MAJOR_TRIAD, symbol: 'Fmaj7' },
  { id: 'major:iv', mode: 'major', label: 'iv', root: 5, tones: MINOR_TRIAD, symbol: 'Fm7' },
  { id: 'major:V', mode: 'major', label: 'V', root: 7, tones: MAJOR_TRIAD, symbol: 'G7' },
  { id: 'major:bVI', mode: 'major', label: 'bVI', root: 8, tones: MAJOR_TRIAD, symbol: 'Abmaj7' },
  { id: 'major:vi', mode: 'major', label: 'vi', root: 9, tones: MINOR_TRIAD, symbol: 'Am7' },
  { id: 'major:V/ii', mode: 'major', label: 'V7/ii', root: 9, tones: DOMINANT, symbol: 'A7' },
  { id: 'major:bVII', mode: 'major', label: 'bVII', root: 10, tones: MAJOR_TRIAD, symbol: 'Bb7' },
  { id: 'minor:i', mode: 'minor', label: 'i', root: 0, tones: MINOR_TRIAD, symbol: 'Cm7' },
  { id: 'minor:ii', mode: 'minor', label: 'ii°', root: 2, tones: [0, 3, 6], symbol: 'Dm7b5' },
  { id: 'minor:III', mode: 'minor', label: 'bIII', root: 3, tones: MAJOR_TRIAD, symbol: 'Ebmaj7' },
  { id: 'minor:iv', mode: 'minor', label: 'iv', root: 5, tones: MINOR_TRIAD, symbol: 'Fm7' },
  { id: 'minor:V', mode: 'minor', label: 'V', root: 7, tones: MAJOR_TRIAD, symbol: 'G7' },
  { id: 'minor:VI', mode: 'minor', label: 'bVI', root: 8, tones: MAJOR_TRIAD, symbol: 'Abmaj7' },
  { id: 'minor:VII', mode: 'minor', label: 'bVII', root: 10, tones: MAJOR_TRIAD, symbol: 'Bb7' },
];

/** Parts a beat is counted in: enough for sixteenths and triplets. */
export const BEAT_PARTS = 12;

export interface EarRhythm {
  id: string;
  label: string;
  /** Notes and rests that fill the beat, in twelfths of it. */
  figures: ReadonlyArray<{ parts: number; rest?: true }>;
}

/**
 * What may fill a beat. Each one is struck at its own moments, because how long a note rings is
 * hard to tell from a rest.
 */
export const EAR_RHYTHMS: readonly EarRhythm[] = [
  { id: 'quarter', label: 'Semínima', figures: [{ parts: 12 }] },
  { id: 'eighths', label: 'Duas colcheias', figures: [{ parts: 6 }, { parts: 6 }] },
  { id: 'rest', label: 'Pausa', figures: [{ parts: 12, rest: true }] },
  {
    id: 'sixteenths',
    label: 'Quatro semicolcheias',
    figures: [{ parts: 3 }, { parts: 3 }, { parts: 3 }, { parts: 3 }],
  },
  { id: 'offbeat', label: 'Contratempo', figures: [{ parts: 6, rest: true }, { parts: 6 }] },
  {
    id: 'long-short-short',
    label: 'Colcheia e duas semicolcheias',
    figures: [{ parts: 6 }, { parts: 3 }, { parts: 3 }],
  },
  {
    id: 'short-short-long',
    label: 'Duas semicolcheias e colcheia',
    figures: [{ parts: 3 }, { parts: 3 }, { parts: 6 }],
  },
  { id: 'triplet', label: 'Tercina', figures: [{ parts: 4 }, { parts: 4 }, { parts: 4 }] },
  {
    id: 'dotted',
    label: 'Colcheia pontuada e semicolcheia',
    figures: [{ parts: 9 }, { parts: 3 }],
  },
  {
    id: 'syncopation',
    label: 'Síncope',
    figures: [{ parts: 3 }, { parts: 6 }, { parts: 3 }],
  },
  {
    id: 'offbeat-sixteenths',
    label: 'Contratempo em semicolcheias',
    figures: [{ parts: 6, rest: true }, { parts: 3 }, { parts: 3 }],
  },
  { id: 'swing', label: 'Tercina suingada', figures: [{ parts: 8 }, { parts: 4 }] },
];

export interface EarStep {
  /** Ids of the items that come in. */
  adds: readonly string[];
  /** Notes in each melody, for the exercise that has them. */
  length?: number;
}

const interval = (direction: IntervalDirection, ...semitones: number[]): EarStep => ({
  adds: semitones.map((n) => `${direction}${n}`),
});
const degrees = (mode: EarMode, ...semitones: number[]): EarStep => ({
  adds: semitones.map((n) => `${mode}${n}`),
});
const melody = (length: number, ...moves: number[]): EarStep => ({
  adds: moves.map((n) => (n > 0 ? `+${n}` : `${n}`)),
  length,
});

/** Every step of each exercise. A level is how many of them the player is already in. */
export const EAR_STEPS: Record<EarSkill, readonly EarStep[]> = {
  intervals: [
    interval('up', 4, 7, 12),
    interval('up', 3, 5),
    interval('up', 1, 2),
    interval('down', 4, 7, 12),
    interval('up', 8, 9),
    interval('down', 3, 5),
    interval('up', 10, 11),
    interval('down', 1, 2),
    interval('both', 4, 7, 12),
    interval('up', 6),
    interval('down', 8, 9),
    interval('both', 3, 5),
    interval('down', 6, 10, 11),
    interval('both', 1, 2),
    interval('both', 8, 9),
    interval('both', 6, 10, 11),
  ],
  degrees: [
    degrees('major', 0, 4, 7),
    degrees('major', 2, 5),
    degrees('major', 9, 11),
    degrees('minor', 0, 3, 7),
    degrees('minor', 2, 5),
    degrees('minor', 8, 10),
    degrees('major', 10, 3),
    degrees('major', 6, 8, 1),
    degrees('minor', 9, 11),
    degrees('minor', 6, 4, 1),
  ],
  chords: [
    { adds: ['maj', 'min'] },
    { adds: ['dim'] },
    { adds: ['aug'] },
    { adds: ['sus4'] },
    { adds: ['dom7', 'maj7'] },
    { adds: ['min7'] },
    { adds: ['half', 'dim7'] },
  ],
  progressions: [
    { adds: ['major:I', 'major:IV', 'major:V'] },
    { adds: ['major:vi'] },
    { adds: ['major:ii'] },
    { adds: ['minor:i', 'minor:VI', 'minor:VII', 'minor:V'] },
    { adds: ['major:iii'] },
    { adds: ['minor:iv'] },
    { adds: ['minor:III', 'minor:ii'] },
    { adds: ['major:bVII', 'major:iv'] },
    { adds: ['major:V/V', 'major:V/ii'] },
    { adds: ['major:V/vi', 'major:bVI'] },
  ],
  phrases: [
    melody(2, 2, 4, 7),
    melody(2, -2, -4, -7),
    melody(3, 3, -3),
    melody(3, 5, -5),
    melody(4, 1, -1),
    melody(4, 12, -12),
    melody(5, 9, -9),
    melody(5, 8, -8, 10, -10),
  ],
  rhythm: [
    { adds: ['quarter', 'eighths'] },
    { adds: ['rest'] },
    { adds: ['sixteenths'] },
    { adds: ['offbeat'] },
    { adds: ['long-short-short', 'short-short-long'] },
    { adds: ['triplet'] },
    { adds: ['dotted'] },
    { adds: ['syncopation'] },
    { adds: ['offbeat-sixteenths', 'swing'] },
  ],
};

export function maxEarLevel(skill: EarSkill): number {
  return EAR_STEPS[skill].length;
}

export function clampEarLevel(skill: EarSkill, level: number): number {
  return Math.min(maxEarLevel(skill), Math.max(1, Math.round(level)));
}

/** Everything the player may be asked at a level. */
export function earItemsAt(skill: EarSkill, level: number): string[] {
  return EAR_STEPS[skill].slice(0, clampEarLevel(skill, level)).flatMap((step) => [...step.adds]);
}

export const EAR_MODE_LABELS: Record<EarMode, string> = { major: 'tom maior', minor: 'tom menor' };

const DIRECTION_LABELS: Record<IntervalDirection, string> = {
  up: 'subindo',
  down: 'descendo',
  both: 'juntas',
};

export function parseIntervalItem(id: string): { direction: IntervalDirection; semitones: number } {
  const match = /^(up|down|both)(\d+)$/.exec(id);
  if (!match) throw new Error(`Unknown interval: ${id}`);
  return { direction: match[1] as IntervalDirection, semitones: Number(match[2]) };
}

export function parseDegreeItem(id: string): { mode: EarMode; semitones: number } {
  const match = /^(major|minor)(\d+)$/.exec(id);
  if (!match) throw new Error(`Unknown degree: ${id}`);
  return { mode: match[1] as EarMode, semitones: Number(match[2]) };
}

export function getEarChord(id: string): EarChordQuality {
  const chord = EAR_CHORDS.find((c) => c.id === id);
  if (!chord) throw new Error(`Unknown chord quality: ${id}`);
  return chord;
}

export function getEarHarmony(id: string): EarHarmony {
  const harmony = EAR_HARMONIES.find((h) => h.id === id);
  if (!harmony) throw new Error(`Unknown harmony: ${id}`);
  return harmony;
}

export function getEarRhythm(id: string): EarRhythm {
  const rhythm = EAR_RHYTHMS.find((r) => r.id === id);
  if (!rhythm) throw new Error(`Unknown rhythm: ${id}`);
  return rhythm;
}

/** "+3" for a minor third up, "-3" for one down. */
export function melodyMove(from: number, to: number): string {
  return to > from ? `+${to - from}` : `${to - from}`;
}

/** Name of a distance of any size, even beyond the octave. */
function distanceLabel(semitones: number): string {
  if (semitones <= 12) return INTERVAL_NAMES[semitones].label;
  return semitones % 12 === 0
    ? `${semitones / 12} oitavas`
    : `${INTERVAL_NAMES[semitones % 12].label} e ${semitones < 24 ? '8ª' : `${Math.floor(semitones / 12)} oitavas`}`;
}

export function getEarItem(skill: EarSkill, id: string): EarItem {
  switch (skill) {
    case 'intervals': {
      const { direction, semitones } = parseIntervalItem(id);
      const { label } = INTERVAL_NAMES[semitones];
      return { id, label, name: `${label} ${DIRECTION_LABELS[direction]}` };
    }
    case 'degrees': {
      const { mode, semitones } = parseDegreeItem(id);
      const label = semitones === 0 ? 'Tônica' : INTERVAL_NAMES[semitones].label;
      return { id, label, name: `${label} no ${EAR_MODE_LABELS[mode]}` };
    }
    case 'chords': {
      const { label } = getEarChord(id);
      return { id, label, name: label };
    }
    case 'progressions': {
      const { label, mode } = getEarHarmony(id);
      return { id, label, name: `${label} no ${EAR_MODE_LABELS[mode]}` };
    }
    case 'phrases': {
      const semitones = Number(id);
      const label = distanceLabel(Math.abs(semitones));
      if (semitones === 0) return { id, label: 'Nota repetida', name: 'Nota repetida' };
      return { id, label, name: `${label} ${semitones > 0 ? 'subindo' : 'descendo'}` };
    }
    case 'rhythm': {
      const { label } = getEarRhythm(id);
      return { id, label, name: label };
    }
  }
}
