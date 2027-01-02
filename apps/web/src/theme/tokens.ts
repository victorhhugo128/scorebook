import type { HarmonicFunctionCategory, IntervalRole } from '@epart/core';

export type ThemeId =
  | 'vaporwave-dark'
  | 'jazz-club'
  | 'studio-slate'
  | 'bossa-forest'
  | 'midnight-ocean'
  | 'light-paper'
  | 'real-book'
  | 'nord-frost'
  | 'estante';

export interface UiTokens {
  bg: string;
  bgElevated: string;
  surface: string;
  surfaceHover: string;
  surfaceActive: string;
  border: string;
  borderStrong: string;
  /** Around fields and switches, which have to be seen apart from what is behind them. */
  controlBorder: string;
  textPrimary: string;
  textSecondary: string;
  accent: string;
  accentHover: string;
  accentText: string;
  accentSecondary: string;
  accentTertiary: string;
  danger: string;
  dangerBg: string;
  warning: string;
  warningBg: string;
  success: string;
  successBg: string;
  shadow: string;
  glow: string;
}

export interface ScoreTokens {
  bg: string;
  measureCardBg: string;
  staffLine: string;
  noteFill: string;
  noteStroke: string;
  restFill: string;
  text: string;
  chordText: string;
  scaleText: string;
  tipText: string;
  tipBg: string;
  cursor: string;
  cursorGlow: string;
  activeNote: string;
  loopBg: string;
  loopBorder: string;
  measureNumber: string;
  tabString: string;
  tabText: string;
  fingerText: string;
}

export interface FretboardTokens {
  woodBg: string;
  woodGradientStart: string;
  woodGradientEnd: string;
  border: string;
  nut: string;
  fretWire: string;
  inlay: string;
  fretNumber: string;
  stringColor: string;
  stringActive: string;
  stringLabel: string;
  badgeText: string;
  regionShade: string;
  regionBorder: string;
}

export interface IntervalTokens {
  root: string;
  third: string;
  fifth: string;
  seventh: string;
  scale: string;
  outside: string;
  active: string;
  activeStroke: string;
  activeText: string;
  noteTextLight: string;
  noteTextDark: string;
  /** On the notes of the chord that are not its root, when the mode of the theme does not tell. */
  chordToneText?: string;
}

export interface HarmonicFunctionTokens {
  tonic: string;
  subdominant: string;
  dominant: string;
  secondaryDominant: string;
  modalInterchange: string;
  tritoneSub: string;
  blues: string;
  chromatic: string;
}

export interface ThemeTokens {
  id: ThemeId;
  name: string;
  mode: 'dark' | 'light';
  ui: UiTokens;
  score: ScoreTokens;
  fretboard: FretboardTokens;
  intervals: IntervalTokens;
  functions: HarmonicFunctionTokens;
  /** All the colors of the score, when it is a sheet of paper lighter than what is around it. */
  sheet?: ThemeTokens;
}

/** The theme of what goes over the score, which may be a light sheet in a dark app. */
export const sheetTheme = (theme: ThemeTokens): ThemeTokens => theme.sheet ?? theme;

/** Color of the label of a note of the chord, over the color of its role. */
export function getChordToneText({ mode, intervals }: ThemeTokens, role: IntervalRole): string {
  const { noteTextLight, noteTextDark, chordToneText } = intervals;
  if (role === 'root') return noteTextLight;
  return chordToneText ?? (mode === 'dark' ? noteTextDark : noteTextLight);
}

/** Piano keys look the same in every theme. */
export const PIANO_KEY_COLORS = { white: '#f4f2ec', black: '#1b1b22', border: '#55555f' };

/** Colors of the assessed notes: the same meaning in every theme, whatever its accents are. */
export const VERDICT_COLORS: Record<ThemeTokens['mode'], { good: string; timing: string; bad: string }> = {
  dark: { good: '#4ADE80', timing: '#FACC15', bad: '#FF6B6B' },
  light: { good: '#15803D', timing: '#A16207', bad: '#C81E1E' },
};

export function getHarmonicFunctionColor(
  theme: ThemeTokens,
  category?: HarmonicFunctionCategory,
): string {
  switch (category) {
    case 'tonic':
      return theme.functions.tonic;
    case 'subdominant':
      return theme.functions.subdominant;
    case 'dominant':
      return theme.functions.dominant;
    case 'secondary_dominant':
      return theme.functions.secondaryDominant;
    case 'modal_interchange':
      return theme.functions.modalInterchange;
    case 'tritone_sub':
      return theme.functions.tritoneSub;
    case 'blues':
      return theme.functions.blues;
    case 'chromatic':
      return theme.functions.chromatic;
    default:
      return theme.ui.textSecondary;
  }
}

export function getIntervalColor(
  theme: ThemeTokens,
  role?: IntervalRole,
): string {
  switch (role) {
    case 'root':
      return theme.intervals.root;
    case 'third':
      return theme.intervals.third;
    case 'fifth':
      return theme.intervals.fifth;
    case 'seventh':
      return theme.intervals.seventh;
    case 'scale':
      return theme.intervals.scale;
    case 'outside':
      return theme.intervals.outside;
    default:
      return theme.score.noteFill;
  }
}
