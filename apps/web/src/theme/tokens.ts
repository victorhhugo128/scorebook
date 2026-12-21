import type { IntervalRole } from '@epart/core';

export type ThemeId = 'vaporwave-dark' | 'light-paper';

export interface UiTokens {
  bg: string;
  bgElevated: string;
  surface: string;
  surfaceHover: string;
  surfaceActive: string;
  border: string;
  borderStrong: string;
  textPrimary: string;
  textSecondary: string;
  textMuted: string;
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
}

export interface ThemeTokens {
  id: ThemeId;
  name: string;
  mode: 'dark' | 'light';
  ui: UiTokens;
  score: ScoreTokens;
  fretboard: FretboardTokens;
  intervals: IntervalTokens;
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
