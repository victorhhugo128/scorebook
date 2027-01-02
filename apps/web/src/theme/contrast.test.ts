import { describe, expect, it } from 'vitest';
import { contrast } from './contrast.fixture';
import { THEME_LIST } from './themes';

const TEXT = 4.5;
/** What is not text: the edge of a field, the mark of what is on. */
const SHAPE = 3;

describe.each(THEME_LIST.map((theme) => [theme.name, theme] as const))('%s', (_, theme) => {
  const { ui, score, functions } = theme;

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
      for (const background of [score.bg, score.measureCardBg, ui.surface]) {
        expect(contrast(color, background), name).toBeGreaterThanOrEqual(TEXT);
      }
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
