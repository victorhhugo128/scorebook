import type { ThemeId, ThemeTokens } from './tokens';

/**
 * Default theme built on the SPEC.md Vaporwave palette:
 *  - #F2B3EE (pastel pink — secondary details / 7th)
 *  - #EE05F2 (neon magenta — primary highlight / Root)
 *  - #6805F2 (electric purple — structural accent / derived dark surfaces)
 *  - #A3CFD9 (soft cyan — secondary text / scale notes / 5th)
 *  - #05F2DB (neon turquoise — active cursor / 3rd / primary action)
 */
export const VAPORWAVE_DARK_THEME: ThemeTokens = {
  id: 'vaporwave-dark',
  name: 'Vaporwave Dark',
  mode: 'dark',
  ui: {
    bg: '#090613',
    bgElevated: '#110B22',
    surface: '#17102E',
    surfaceHover: '#221742',
    surfaceActive: '#2C1C57',
    border: 'rgba(163, 207, 217, 0.16)',
    borderStrong: 'rgba(242, 179, 238, 0.34)',
    textPrimary: '#F5F0FA',
    textSecondary: '#A3CFD9',
    textMuted: '#7E8FA1',
    accent: '#05F2DB',
    accentHover: '#3CF7E4',
    accentText: '#08121B',
    accentSecondary: '#EE05F2',
    accentTertiary: '#6805F2',
    danger: '#FF5C8D',
    dangerBg: 'rgba(255, 92, 141, 0.14)',
    warning: '#F5C451',
    warningBg: 'rgba(245, 196, 81, 0.14)',
    success: '#05F2DB',
    successBg: 'rgba(5, 242, 219, 0.14)',
    shadow: '0 10px 30px rgba(4, 2, 12, 0.55)',
    glow: '0 0 18px rgba(5, 242, 219, 0.3)',
  },
  score: {
    bg: '#120C24',
    measureCardBg: '#17102E',
    staffLine: 'rgba(163, 207, 217, 0.34)',
    noteFill: '#F5F0FA',
    noteStroke: '#F5F0FA',
    restFill: '#A3CFD9',
    text: '#F5F0FA',
    chordText: '#F2B3EE',
    scaleText: '#A3CFD9',
    tipText: '#C9E4EC',
    tipBg: 'rgba(104, 5, 242, 0.18)',
    cursor: '#05F2DB',
    cursorGlow: 'rgba(5, 242, 219, 0.22)',
    activeNote: '#05F2DB',
    loopBg: 'rgba(104, 5, 242, 0.18)',
    loopBorder: '#EE05F2',
    measureNumber: '#A3CFD9',
    tabString: 'rgba(163, 207, 217, 0.28)',
    tabText: '#F5F0FA',
    fingerText: '#F2B3EE',
  },
  fretboard: {
    woodBg: '#140E26',
    woodGradientStart: '#1D1436',
    woodGradientEnd: '#100A20',
    border: 'rgba(242, 179, 238, 0.24)',
    nut: '#F2B3EE',
    fretWire: 'rgba(163, 207, 217, 0.28)',
    inlay: 'rgba(163, 207, 217, 0.2)',
    fretNumber: '#A3CFD9',
    stringColor: 'rgba(205, 224, 234, 0.55)',
    stringActive: '#05F2DB',
    stringLabel: '#F2B3EE',
    badgeText: '#090613',
    regionShade: 'rgba(5, 3, 14, 0.62)',
    regionBorder: 'rgba(5, 242, 219, 0.45)',
  },
  intervals: {
    root: '#EE05F2',
    third: '#05F2DB',
    fifth: '#A3CFD9',
    seventh: '#F2B3EE',
    scale: '#6805F2',
    outside: '#7E8FA1',
    active: '#05F2DB',
    activeStroke: '#F5F0FA',
    activeText: '#090613',
    noteTextLight: '#FFFFFF',
    noteTextDark: '#090613',
  },
};

export const LIGHT_PAPER_THEME: ThemeTokens = {
  id: 'light-paper',
  name: 'Light Paper',
  mode: 'light',
  ui: {
    bg: '#F4F1EA',
    bgElevated: '#FAF8F3',
    surface: '#FFFFFF',
    surfaceHover: '#F0ECE2',
    surfaceActive: '#E7E0D1',
    border: 'rgba(30, 34, 42, 0.13)',
    borderStrong: 'rgba(30, 34, 42, 0.28)',
    textPrimary: '#1A1E26',
    textSecondary: '#475162',
    textMuted: '#737E91',
    accent: '#0E7C7B',
    accentHover: '#0A6564',
    accentText: '#FFFFFF',
    accentSecondary: '#B5179E',
    accentTertiary: '#5A189A',
    danger: '#C81E4B',
    dangerBg: 'rgba(200, 30, 75, 0.1)',
    warning: '#B4690E',
    warningBg: 'rgba(180, 105, 14, 0.12)',
    success: '#0E7C7B',
    successBg: 'rgba(14, 124, 123, 0.12)',
    shadow: '0 8px 24px rgba(24, 28, 36, 0.08)',
    glow: '0 0 0 2px rgba(14, 124, 123, 0.22)',
  },
  score: {
    bg: '#FFFDF8',
    measureCardBg: '#FFFFFF',
    staffLine: 'rgba(26, 30, 38, 0.36)',
    noteFill: '#181C24',
    noteStroke: '#181C24',
    restFill: '#475162',
    text: '#181C24',
    chordText: '#5A189A',
    scaleText: '#475162',
    tipText: '#3A4252',
    tipBg: 'rgba(90, 24, 154, 0.07)',
    cursor: '#0E7C7B',
    cursorGlow: 'rgba(14, 124, 123, 0.16)',
    activeNote: '#0E7C7B',
    loopBg: 'rgba(181, 23, 158, 0.08)',
    loopBorder: '#B5179E',
    measureNumber: '#5D6778',
    tabString: 'rgba(26, 30, 38, 0.28)',
    tabText: '#181C24',
    fingerText: '#B5179E',
  },
  fretboard: {
    woodBg: '#EDE5D7',
    woodGradientStart: '#F3ECE0',
    woodGradientEnd: '#E3D8C5',
    border: 'rgba(30, 34, 42, 0.18)',
    nut: '#2B2620',
    fretWire: 'rgba(54, 48, 40, 0.34)',
    inlay: 'rgba(42, 38, 32, 0.18)',
    fretNumber: '#475162',
    stringColor: 'rgba(45, 50, 60, 0.56)',
    stringActive: '#0E7C7B',
    stringLabel: '#5A189A',
    badgeText: '#FFFFFF',
    regionShade: 'rgba(244, 241, 234, 0.64)',
    regionBorder: 'rgba(14, 124, 123, 0.5)',
  },
  intervals: {
    root: '#B5179E',
    third: '#0E7C7B',
    fifth: '#2C6CB0',
    seventh: '#C25E00',
    scale: '#6D597A',
    outside: '#737E91',
    active: '#0E7C7B',
    activeStroke: '#181C24',
    activeText: '#FFFFFF',
    noteTextLight: '#FFFFFF',
    noteTextDark: '#181C24',
  },
};

export const THEMES: Record<ThemeId, ThemeTokens> = {
  'vaporwave-dark': VAPORWAVE_DARK_THEME,
  'light-paper': LIGHT_PAPER_THEME,
};

export const THEME_LIST: ThemeTokens[] = [VAPORWAVE_DARK_THEME, LIGHT_PAPER_THEME];

function toKebab(key: string): string {
  return key.replace(/([A-Z])/g, '-$1').toLowerCase();
}

/**
 * Injects every design token from the active theme into `:root` as CSS Custom Properties
 * (`--epart-<section>-<token>`). Zero hardcoded colors anywhere in CSS or components.
 */
export function applyThemeToDocument(theme: ThemeTokens): void {
  const root = document.documentElement;
  root.dataset.theme = theme.id;
  root.style.colorScheme = theme.mode;

  const sections: Array<[string, object]> = [
    ['ui', theme.ui],
    ['score', theme.score],
    ['fretboard', theme.fretboard],
    ['interval', theme.intervals],
  ];

  for (const [prefix, values] of sections) {
    for (const [key, value] of Object.entries(values)) {
      root.style.setProperty(`--epart-${prefix}-${toKebab(key)}`, String(value));
    }
  }
}
