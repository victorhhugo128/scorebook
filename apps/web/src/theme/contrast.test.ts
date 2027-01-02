import { describe, expect, it } from 'vitest';
import { contrast } from './contrast.fixture';
import { THEME_LIST } from './themes';
import { getChordToneText } from './tokens';

const TEXT = 4.5;
/** What is not text: the edge of a field, the mark of what is on. */
const SHAPE = 3;

/** Each theme, and the sheet of those where the score has colors of its own. */
const PALETTES = THEME_LIST.flatMap((theme) => [
  [theme.name, theme] as const,
  ...(theme.sheet ? [[`${theme.name}, partitura`, theme.sheet] as const] : []),
]);

describe.each(PALETTES)('%s', (_, theme) => {
  const { ui, score, functions, intervals, sheet } = theme;

  it('has texts that can be read', () => {
    for (const background of [ui.bg, ui.bgElevated, ui.surface, ui.surfaceHover, ui.surfaceActive]) {
      expect(contrast(ui.textPrimary, background)).toBeGreaterThanOrEqual(TEXT);
      expect(contrast(ui.textSecondary, background)).toBeGreaterThanOrEqual(TEXT);
    }
    expect(contrast(ui.accentText, ui.accent)).toBeGreaterThanOrEqual(TEXT);
  });

  it('has warnings and errors that can be read', () => {
    for (const background of [ui.surface, ui.bg]) {
      expect(contrast(ui.warning, background)).toBeGreaterThanOrEqual(TEXT);
      expect(contrast(ui.warning, ui.warningBg, background)).toBeGreaterThanOrEqual(TEXT);
      expect(contrast(ui.danger, background)).toBeGreaterThanOrEqual(TEXT);
      expect(contrast(ui.danger, ui.dangerBg, background)).toBeGreaterThanOrEqual(TEXT);
    }
  });

  it('has harmonic functions that can be read', () => {
    for (const [name, color] of Object.entries(functions)) {
      // Over the score, they are those of the sheet
      const behind = sheet ? [ui.surface] : [score.bg, score.measureCardBg, ui.surface];
      for (const background of behind) {
        expect(contrast(color, background), name).toBeGreaterThanOrEqual(TEXT);
      }
    }
  });

  it('has a score that can be read', () => {
    for (const color of [score.noteFill, score.chordText, score.tipText, score.fingerText]) {
      expect(contrast(color, score.bg)).toBeGreaterThanOrEqual(TEXT);
    }
    for (const role of ['root', 'third', 'fifth', 'seventh'] as const) {
      expect(contrast(intervals[role], score.bg), role).toBeGreaterThanOrEqual(SHAPE);
      expect(contrast(getChordToneText(theme, role), intervals[role]), role).toBeGreaterThanOrEqual(SHAPE);
    }
  });

  it('tells the controls, and what is on, apart from what is behind them', () => {
    for (const background of [ui.bg, ui.bgElevated, ui.surface]) {
      expect(contrast(ui.controlBorder, background)).toBeGreaterThanOrEqual(SHAPE);
    }
    for (const background of [ui.bgElevated, ui.surface, ui.surfaceActive]) {
      expect(contrast(ui.accent, background)).toBeGreaterThanOrEqual(SHAPE);
    }
  });
});
