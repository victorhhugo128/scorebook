/*
 * Harmonic vocabulary of the progression generator.
 *
 * Phrases are written in degrees: bars separated by spaces, two chords in the same
 * bar joined by "-", secondary dominants as "V/x". The number is how common the phrase
 * is in real repertoire (10 = everywhere, 1 = rare) and drives how often it is drawn.
 */

export type HarmonyMode = 'major' | 'minor' | 'dorian' | 'blues';
export type HarmonyLevel = 'diatonic' | 'intermediate' | 'jazz';
export type HarmonicRole = 'T' | 'S' | 'D';
export type StyleFamily = 'pop' | 'rock' | 'groove' | 'latin' | 'jazz';

/**
 * loop: 4 bars that repeat by themselves · open: starts a form · bridge: contrast ·
 * cadence: closes a form. Blues uses its own slots (a, b, turnaround, vamp...).
 */
export type PhraseSlot =
  | 'loop'
  | 'open'
  | 'bridge'
  | 'cadence'
  | 'blues4'
  | 'blues8'
  | 'bluesA'
  | 'bluesB'
  | 'bluesVamp'
  | 'bluesEnd'
  | 'bluesEnd8';

export interface DegreeInfo {
  /** Interval from the tonic, in tonal notation (e.g. "3m"). */
  interval: string;
  suffix: string;
  role: HarmonicRole;
  /** Dominant that must resolve a 4th up or a semitone down (secondary or tritone substitute). */
  applied?: boolean;
  /** Relative weight when chords are chained one by one (0 = only inside written phrases). */
  weight: number;
  level: HarmonyLevel;
}

export type PhraseEntry = readonly [weight: number, bars: string, styles?: readonly StyleFamily[]];

type DegreeRow = [string, string, HarmonicRole, number, HarmonyLevel?, boolean?];

function degrees(rows: Record<string, DegreeRow>): Record<string, DegreeInfo> {
  return Object.fromEntries(
    Object.entries(rows).map(([name, [interval, suffix, role, weight, level, applied]]) => [
      name,
      { interval, suffix, role, weight, level: level ?? 'diatonic', applied },
    ]),
  );
}

export const DEGREES: Record<HarmonyMode, Record<string, DegreeInfo>> = {
  major: degrees({
    I: ['1P', 'maj7', 'T', 10],
    ii: ['2M', 'm7', 'S', 9],
    iii: ['3M', 'm7', 'T', 4],
    IV: ['4P', 'maj7', 'S', 9],
    V: ['5P', '7', 'D', 10],
    vi: ['6M', 'm7', 'T', 8],
    vii: ['7M', 'm7b5', 'D', 0],
    iv: ['4P', 'm7', 'S', 4, 'intermediate'],
    bVI: ['6m', 'maj7', 'S', 2, 'intermediate'],
    bVII: ['7m', '7', 'S', 4, 'intermediate'],
    'V/ii': ['6M', '7', 'D', 6, 'intermediate', true],
    'V/V': ['2M', '7', 'D', 4, 'intermediate', true],
    'V/vi': ['3M', '7', 'D', 4, 'intermediate', true],
    'V/IV': ['1P', '7', 'D', 3, 'intermediate', true],
    v: ['5P', 'm7', 'S', 0, 'jazz'],
    subV: ['2m', '7', 'D', 3, 'jazz', true],
    bII: ['2m', 'maj7', 'S', 0, 'jazz'],
    bIII: ['3m', 'maj7', 'T', 0, 'jazz'],
    // Diminished chords that rise are dominants; the ones that fall only connect the basses
    'biii°': ['3m', 'dim', 'S', 0, 'intermediate'],
    '#v°': ['5A', 'dim', 'D', 0, 'intermediate'],
    '#i°': ['1A', 'dim', 'D', 0, 'jazz'],
    '#ii°': ['2A', 'dim', 'D', 0, 'jazz'],
    '#iv°': ['4A', 'dim', 'S', 0, 'jazz'],
  }),
  minor: degrees({
    i: ['1P', 'm7', 'T', 10],
    'ii°': ['2M', 'm7b5', 'S', 7],
    III: ['3m', 'maj7', 'T', 5],
    iv: ['4P', 'm7', 'S', 9],
    v: ['5P', 'm7', 'D', 2],
    V: ['5P', '7', 'D', 9],
    VI: ['6m', 'maj7', 'S', 8],
    VII: ['7m', '7', 'D', 7],
    IV: ['4P', '7', 'S', 2, 'intermediate'],
    bII: ['2m', 'maj7', 'S', 2, 'intermediate'],
    'V/iv': ['1P', '7', 'D', 5, 'intermediate', true],
    'V/V': ['2M', '7', 'D', 4, 'intermediate', true],
    // Chromatic line inside the tonic: root, major 7th, minor 7th, major 6th
    iT: ['1P', 'm', 'T', 0, 'intermediate'],
    iM: ['1P', 'm(maj7)', 'T', 0, 'intermediate'],
    i6: ['1P', 'm6', 'T', 0, 'intermediate'],
    '#iv°': ['4A', 'dim', 'S', 0, 'intermediate'],
    'v°': ['5P', 'm7b5', 'S', 0, 'jazz'],
    'vi°': ['6M', 'm7b5', 'S', 0, 'jazz'],
    subV: ['2m', '7', 'D', 3, 'jazz', true],
  }),
  dorian: degrees({
    i: ['1P', 'm7', 'T', 10],
    ii: ['2M', 'm7', 'S', 5],
    III: ['3m', 'maj7', 'T', 5],
    IV: ['4P', '7', 'S', 10],
    v: ['5P', 'm7', 'D', 4],
    VII: ['7m', 'maj7', 'D', 6],
    V: ['5P', '7', 'D', 4, 'intermediate'],
    VI: ['6m', 'maj7', 'S', 3, 'intermediate'],
    bii: ['2m', 'm7', 'T', 0, 'jazz'],
    subV: ['2m', '7', 'D', 3, 'jazz', true],
  }),
  // The blues keeps its fixed form, so its chords are never chained one by one
  blues: degrees({
    I: ['1P', '7', 'T', 0],
    IV: ['4P', '7', 'S', 0],
    V: ['5P', '7', 'D', 0],
    ii: ['2M', 'm7', 'S', 0, 'intermediate'],
    VI: ['6M', '7', 'D', 0, 'intermediate', true],
    bVI: ['6m', '7', 'S', 0, 'intermediate'],
    v: ['5P', 'm7', 'S', 0, 'intermediate'],
    '#iv°': ['4A', 'dim', 'S', 0, 'intermediate'],
    iii: ['3M', 'm7', 'T', 0, 'jazz'],
    iv: ['4P', 'm7', 'S', 0, 'jazz'],
    bVII: ['7m', '7', 'S', 0, 'jazz'],
    subV: ['2m', '7', 'D', 0, 'jazz', true],
  }),
};

const POP = ['pop', 'rock'] as const;
const ROCK = ['rock'] as const;
const SOFT = ['pop', 'latin'] as const;
const JAZZ = ['jazz', 'latin'] as const;
const GROOVE = ['groove', 'pop'] as const;

type SlotTable = Partial<Record<PhraseSlot, readonly PhraseEntry[]>>;

export const PHRASES: Record<HarmonyMode, Record<HarmonyLevel, SlotTable>> = {
  major: {
    diatonic: {
      loop: [
        [10, 'I V vi IV', POP],
        [8, 'vi IV I V', POP],
        [8, 'I vi IV V', POP],
        [8, 'I vi ii V', JAZZ],
        [7, 'ii V I I', JAZZ],
        [5, 'I IV I V', ROCK],
        [4, 'I IV V IV', ROCK],
        [4, 'ii V I vi', JAZZ],
        [3, 'IV V iii vi', SOFT],
        [2, 'I iii IV V', POP],
      ],
      open: [
        [10, 'I V vi IV', POP],
        [8, 'I vi IV V', POP],
        [8, 'I vi ii V', JAZZ],
        [6, 'vi IV I V', POP],
        [6, 'I IV I V', ROCK],
        [4, 'I IV V IV', ROCK],
        [3, 'I iii IV V', POP],
        [3, 'I ii iii IV', GROOVE],
        [2, 'I iii vi IV', SOFT],
      ],
      bridge: [
        [8, 'iii vi ii V', JAZZ],
        [7, 'IV V iii vi', SOFT],
        [6, 'vi IV ii V'],
        [5, 'IV I ii V'],
        [4, 'vi iii IV V', POP],
        [3, 'IV IV I V', ROCK],
      ],
      cadence: [
        [10, 'ii V I I', JAZZ],
        [9, 'IV V I I', POP],
        [7, 'vi ii V I', JAZZ],
        [6, 'IV V I V', POP],
        [6, 'vi IV V I', POP],
        [5, 'ii V I V'],
        [4, 'IV I V I', ROCK],
        [3, 'IV IV I I', GROOVE],
      ],
    },
    intermediate: {
      loop: [
        [10, 'I V/ii ii V', JAZZ],
        [8, 'I bVII IV I', ROCK],
        [7, 'I IV iv I', SOFT],
        [6, 'I V/V ii V', JAZZ],
        [5, 'I V/vi IV iv', POP],
        [4, 'I V/V IV I', POP],
        [4, 'I biii° ii V', JAZZ],        [3, 'bVI bVII I I', ROCK],
      ],
      open: [
        [10, 'I V/ii ii V', JAZZ],
        [8, 'I bVII IV I', ROCK],
        [7, 'I IV iv I', SOFT],
        [7, 'I V/IV IV iv', ['pop', 'groove', 'latin']],
        [6, 'I V/vi vi IV', POP],
        [6, 'I V/V ii V', JAZZ],
        [6, 'ii V I V/ii', JAZZ],
        [5, 'I biii° ii V', JAZZ],        [5, 'I V/vi IV iv', POP],
      ],
      bridge: [
        [8, 'V/IV IV V/V V', ['rock', 'groove', 'jazz']],
        [8, 'vi V/V ii V', JAZZ],
        [7, 'IV iv iii V/ii', JAZZ],
        [7, 'V/vi vi V/V V'],
        [5, 'IV iv I V/ii', SOFT],
        [4, 'IV V-#v° vi V/ii', SOFT],        [4, 'bVI bVII I V', ROCK],
      ],
      cadence: [
        [8, 'V/ii ii V I', JAZZ],
        [8, 'IV iv I I', SOFT],
        [6, 'V/V V I I', GROOVE],
        [5, 'IV iv I V', SOFT],
        [5, 'bVI bVII I I', ROCK],
        [4, 'I V/ii ii-V I', JAZZ],
      ],
    },
    jazz: {
      loop: [
        [10, 'I-V/ii ii-V iii-V/ii ii-V'],
        [9, 'I-vi ii-V I-vi ii-V'],
        [7, 'I #i° ii V'],
        [6, 'ii V I-V/ii ii-V'],
        [5, 'I V/ii ii subV'],
        [4, 'iii-V/ii ii-V I-vi ii-V'],
        [3, 'I-#i° ii-#ii° iii-V/ii ii-V'],
        [3, 'I bIII bVI bII'],      ],
      open: [
        [10, 'I-V/ii ii-V iii-V/ii ii-V'],
        [9, 'I-vi ii-V I-vi ii-V'],
        [7, 'I iv-bVII I V/ii'],
        [7, 'I vii-V/vi vi V/ii'],
        [7, 'I #i° ii V'],
        [5, 'I V/ii ii subV'],
        [5, 'I-#i° ii-#ii° iii-V/ii ii-V'],
      ],
      bridge: [
        [9, 'v-V/IV IV iv-bVII I'],
        [5, 'ii V iii-V/ii ii-V'],        [8, 'V/vi V/ii V/V V'],
        [8, 'vii-V/vi vi vi-V/V ii-V'],
        [7, 'IV iv-bVII iii-V/ii ii-V'],
        [5, 'IV #iv° I-V/ii ii-V'],
      ],
      cadence: [
        [10, 'ii V I-V/ii ii-V'],
        [8, 'ii-V iii-V/ii ii-V I'],
        [7, 'iii-V/ii ii-V I-V/ii ii-V'],
        [6, 'iv bVII I ii-V'],
        [5, 'iii-biii° ii-V I I'],        [5, 'ii subV I I'],
      ],
    },
  },

  minor: {
    diatonic: {
      loop: [
        [10, 'i VII VI V', ['rock', 'latin']],
        [9, 'i VI III VII', POP],
        [8, 'i VII VI VII', ROCK],
        [7, 'i iv V i', SOFT],
        [7, 'i VI ii° V', JAZZ],
        [5, 'ii° V i i', JAZZ],
        [4, 'VI VII i i', POP],
      ],
      open: [
        [10, 'i VII VI V', ['rock', 'latin']],
        [9, 'i VI III VII', POP],
        [8, 'i VII VI VII', ROCK],
        [7, 'i VI ii° V', JAZZ],
        [6, 'i iv i V'],
        [6, 'i VI iv V', SOFT],
        [5, 'i iv VII III', JAZZ],
      ],
      bridge: [
        [10, 'iv VII III VI', JAZZ],
        [6, 'iv i ii° V', SOFT],
        [5, 'VI VII III V', POP],
        [5, 'III VII iv V', ROCK],
        [4, 'VI III iv V', POP],
      ],
      cadence: [
        [10, 'ii° V i i', JAZZ],
        [9, 'iv V i i'],
        [8, 'VI VII i i', POP],
        [7, 'VI V i i', SOFT],
        [6, 'ii° V i V', JAZZ],
        [5, 'iv V i V'],
      ],
    },
    intermediate: {
      loop: [
        [9, 'i V/iv iv V'],
        [8, 'i III IV VI', ROCK],
        [6, 'i VI V/V V', JAZZ],
        [5, 'i IV VI V', ['groove', 'pop']],
        [3, 'i bII V i', ['latin', 'jazz']],
        [5, 'iT-iM i-i6 iv V', ['pop', 'latin', 'jazz']],      ],
      open: [
        [9, 'i V/iv iv V'],
        [8, 'i III IV VI', ROCK],
        [6, 'i VI V/V V', JAZZ],
        [5, 'i IV VI V', ['groove', 'pop']],
        [6, 'iT-iM i-i6 iv V', ['pop', 'latin', 'jazz']],
        [4, 'iT-iM i-i6 VI V', ['pop', 'latin', 'jazz']],
      ],
      bridge: [
        [9, 'V/iv iv VII III', JAZZ],
        [8, 'V/iv iv V/V V'],
        [4, 'III IV VI V', ROCK],
      ],
      cadence: [
        [8, 'V/iv iv V i'],
        [7, 'VI V/V V i', JAZZ],
        [6, 'V/V V i i'],
        [5, 'bII V i i', ['latin', 'jazz']],
        [4, 'iv #iv° V i', ['latin', 'jazz']],      ],
    },
    jazz: {
      loop: [
        [10, 'i vi° ii° V'],
        [8, 'i VI ii°-V i'],
        [7, 'i-V/iv iv ii°-V i'],
        [6, 'i iv-VII III ii°-V'],
        [4, 'i VII VI subV'],
      ],
      open: [
        [9, 'i vi° ii° V'],
        [8, 'i ii°-V i V/iv'],
        [8, 'i iv-VII III ii°-V'],
        [7, 'i VI ii°-V i'],
        [4, 'i VII VI subV'],
      ],
      bridge: [
        [10, 'iv VII III ii°-V'],
        [9, 'v°-V/iv iv iv-VII III'],
        [6, 'iv-VII III ii°-V i'],
        [4, 'VI ii°-V i-V/iv iv-V'],
      ],
      cadence: [
        [10, 'ii° V i ii°-V'],
        [9, 'iv-VII III-VI ii°-V i'],
        [7, 'VI V i-vi° ii°-V'],
        [5, 'ii° subV i i'],
        [4, 'VI subV i ii°-V'],
      ],
    },
  },

  dorian: {
    diatonic: {
      loop: [
        [10, 'i IV i IV', ['groove', 'latin']],
        [7, 'i i IV IV', ['groove', 'rock']],
        [7, 'i VII IV i', ROCK],
        [6, 'i III VII IV', POP],
        [5, 'i ii III ii', GROOVE],
      ],
      open: [
        [10, 'i IV i IV', ['groove', 'latin']],
        [7, 'i i IV IV', ['groove', 'rock']],
        [6, 'i III VII IV', POP],
        [5, 'i ii III IV', GROOVE],
        [4, 'i IV v IV', GROOVE],
      ],
      bridge: [
        [6, 'III VII IV IV', POP],
        [5, 'IV IV VII VII', ROCK],
        [4, 'v IV v IV', GROOVE],
        [3, 'ii III IV IV'],
      ],
      cadence: [
        [9, 'VII IV i i', ROCK],
        [7, 'IV IV i i', GROOVE],
        [6, 'III IV i i'],
        [6, 'v IV i i', GROOVE],
        [5, 'ii IV i i', JAZZ],
      ],
    },
    intermediate: {
      loop: [
        [8, 'i IV i V'],
        [6, 'i IV VI V', POP],
        [5, 'i VII IV V', ROCK],
      ],
      open: [
        [8, 'i IV i V'],
        [6, 'i IV VI V', POP],
        [5, 'i VII IV V', ROCK],
      ],
      bridge: [
        [5, 'III IV VI V', POP],
        [5, 'VI VII i IV', ROCK],
        [3, 'VI VI V V', GROOVE],
      ],
      cadence: [
        [8, 'VI VII i i', ROCK],
        [7, 'VI V i i'],
        [7, 'ii V i i', JAZZ],
        [5, 'VII IV i V', GROOVE],
      ],
    },
    jazz: {
      loop: [
        [8, 'i-IV i-IV i-IV ii-V'],
        [7, 'i ii-V i IV'],
        [5, 'i i bii i'],
      ],
      open: [
        [8, 'i-IV i-IV i-IV ii-V'],
        [7, 'i ii-V i IV'],
        [6, 'i-ii III-ii i IV'],
      ],
      bridge: [
        [9, 'bii bii bii bii'],
        [5, 'III-VII ii-V i IV'],
        [4, 'III VII ii subV'],
      ],
      cadence: [
        [10, 'ii V i ii-V'],
        [6, 'ii subV i i'],
        [5, 'VII-IV i ii-V i'],
        [3, 'VI subV i ii-V'],
      ],
    },
  },

  blues: {
    diatonic: {
      blues4: [
        [10, 'I IV I V'],
        [6, 'I IV V I'],
        [5, 'I I IV V'],
      ],
      blues8: [
        [10, 'I V IV IV I V I V'],
        [6, 'I I IV IV I V I V'],
      ],
      bluesA: [
        [10, 'I I I I'],
        [9, 'I IV I I'],
        [3, 'I IV I IV'],
      ],
      bluesB: [
        [10, 'IV IV I I'],
        [3, 'IV IV I V'],
      ],
      bluesVamp: [
        [10, 'V IV V IV'],
        [5, 'IV IV I I'],
      ],
      bluesEnd: [
        [10, 'V IV I V'],
        [6, 'V IV I I'],
        [4, 'IV V I V'],
        [3, 'V V I V'],
        [3, 'V IV I IV'],
      ],
      bluesEnd8: [
        [10, 'V V IV IV I IV I V'],
        [6, 'V IV I I V IV I V'],
      ],
    },
    intermediate: {
      blues4: [
        [10, 'I VI ii V'],
        [6, 'I IV ii V'],
        [5, 'I IV I-VI ii-V'],
        [4, 'I VI bVI V'],
      ],
      blues8: [
        [10, 'I V IV #iv° I VI ii V'],
        [7, 'I IV I VI ii V I V'],
      ],
      bluesA: [
        [9, 'I IV I v-I'],
        [5, 'I I I v-I'],
      ],
      bluesB: [
        [10, 'IV #iv° I VI'],
        [9, 'IV IV I VI'],
      ],
      bluesVamp: [
        [8, 'ii V ii V'],
        [6, 'ii V IV V'],
      ],
      bluesEnd: [
        [10, 'ii V I V'],
        [7, 'bVI V I V'],
        [6, 'V IV I-VI ii-V'],
      ],
      bluesEnd8: [
        [8, 'ii ii V V I IV I V'],
        [6, 'ii V IV IV I VI ii V'],
      ],
    },
    jazz: {
      blues4: [
        [10, 'I-VI ii-V I-VI ii-V'],
        [6, 'I-VI ii-V I subV'],
        [6, 'I IV-#iv° iii-VI ii-V'],
        [5, 'iii-VI ii-V I-VI ii-V'],
      ],
      blues8: [
        [10, 'I v-I IV #iv° I-VI ii-V I ii-V'],
        [5, 'I-VI ii-V v-I IV-#iv° iii-VI ii-V I ii-V'],
      ],
      bluesA: [
        [10, 'I IV I v-I'],
        [6, 'I IV-#iv° I v-I'],
      ],
      bluesB: [
        [10, 'IV #iv° I iii-VI'],
        [6, 'IV iv-bVII I VI'],
      ],
      bluesVamp: [
        [8, 'ii V iii-VI ii-V'],
        [4, 'ii subV ii V'],
      ],
      bluesEnd: [
        [10, 'ii V I-VI ii-V'],
        [6, 'ii-V iii-VI ii-V I'],
        [5, 'ii subV I-VI ii-V'],
      ],
      bluesEnd8: [
        [8, 'ii V iii-VI ii-V I IV I-VI ii-V'],
        [5, 'ii V iii-VI ii-subV I IV I-VI ii-V'],
      ],
    },
  },
};

/** The "ii" that jazz players place before each dominant, sharing its bar. */
export const RELATED_TWO: Record<HarmonyMode, Record<string, string>> = {
  major: { V: 'ii', 'V/ii': 'iii', 'V/vi': 'vii', 'V/IV': 'v', 'V/V': 'vi' },
  minor: { V: 'ii°', 'V/iv': 'v°', VII: 'iv' },
  dorian: { V: 'ii' },
  blues: {},
};
