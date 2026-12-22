import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildBackingYamlFromChords, validateEpartYaml } from '@epart/core';
import { createInitialBackingBuilderState } from './components/BackingBuilder';
import {
  getHarmonicFunctionColor,
  getIntervalColor,
  LIGHT_PAPER_THEME,
  THEME_LIST,
  THEMES,
  VAPORWAVE_DARK_THEME,
} from './theme/index';
import { sanitizeStudyFilename, studiesPlugin } from '../vite-plugin-studies';

describe('@epart/web theme architecture', () => {
  it('defines vaporwave-dark using the SPEC palette and light-paper alternative', () => {
    const serialized = JSON.stringify(VAPORWAVE_DARK_THEME).toUpperCase();
    expect(serialized).toContain('#F2B3EE');
    expect(serialized).toContain('#EE05F2');
    expect(serialized).toContain('#6805F2');
    expect(serialized).toContain('#A3CFD9');
    expect(serialized).toContain('#05F2DB');

    expect(VAPORWAVE_DARK_THEME.mode).toBe('dark');
    expect(LIGHT_PAPER_THEME.mode).toBe('light');
    expect(THEME_LIST.length).toBe(Object.keys(THEMES).length);
    expect(THEME_LIST.length).toBeGreaterThanOrEqual(8);
    expect(THEME_LIST.some((t) => t.mode === 'dark')).toBe(true);
    expect(THEME_LIST.some((t) => t.mode === 'light')).toBe(true);
    for (const theme of THEME_LIST) {
      expect(THEMES[theme.id]).toBe(theme);
    }
  });

  it('maps every harmonic interval role to a theme token color', () => {
    const roles = ['root', 'third', 'fifth', 'seventh', 'scale', 'outside'] as const;
    for (const theme of THEME_LIST) {
      for (const role of roles) {
        const color = getIntervalColor(theme, role);
        expect(color).toBeTruthy();
        expect(color).toBe(theme.intervals[role]);
      }
    }
  });

  it('maps every harmonic function category to a theme token color', () => {
    const categories = [
      'tonic',
      'subdominant',
      'dominant',
      'secondary_dominant',
      'modal_interchange',
      'tritone_sub',
      'blues',
      'chromatic',
    ] as const;
    for (const theme of THEME_LIST) {
      for (const cat of categories) {
        const color = getHarmonicFunctionColor(theme, cat);
        expect(color).toBeTruthy();
      }
    }
  });
});

describe('vite-plugin-studies', () => {
  it('loads and validates all studies from studies/ via the virtual module', () => {
    const studiesDir = path.resolve(__dirname, '../../../studies');
    const plugin = studiesPlugin({ studiesDir });
    const resolveId = plugin.resolveId as (id: string) => string | undefined;
    const load = plugin.load as (id: string) => string | undefined;

    const resolved = resolveId('virtual:epart-studies');
    expect(resolved).toBe('\0virtual:epart-studies');

    const code = load(resolved!);
    expect(code).toBeTruthy();
    const jsonText = code!
      .replace(/^export const initialStudiesPayload = /, '')
      .replace(/;\s*$/, '');
    const payload = JSON.parse(jsonText) as {
      studies: Array<{ id: string; validation: { valid: boolean; errors: unknown[] } }>;
    };

    expect(payload.studies.length).toBeGreaterThanOrEqual(4);
    for (const entry of payload.studies) {
      expect(entry.validation.valid).toBe(true);
      expect(entry.validation.errors).toHaveLength(0);
    }
  });

  it('sanitizes study filenames safely and strips traversal characters', () => {
    expect(sanitizeStudyFilename('Campo Harmônico em D# Maior')).toBe(
      'campo-harmonico-em-d-maior.epart.yaml',
    );
    expect(sanitizeStudyFilename('../../evil/path.epart.yaml')).toBe('evil-path.epart.yaml');
    expect(sanitizeStudyFilename('ii-v-i-bossa.epart.yaml')).toBe('ii-v-i-bossa.epart.yaml');
  });
});

describe('BackingBuilder state & live generation', () => {
  it('creates a valid playable in-memory backing document by default', () => {
    const initial = createInitialBackingBuilderState();
    const built = buildBackingYamlFromChords(initial.progressionText, {
      title: initial.title,
      key: initial.key,
      instrument: initial.instrument,
      time: initial.time,
      tempo: initial.tempo,
      style: initial.style,
      comp: initial.comp,
    });
    expect(built.invalidChords).toEqual([]);
    const validation = validateEpartYaml(built.yaml);
    expect(validation.valid).toBe(true);
    expect(validation.document?.instrument).toBe('bass_5_beadg');
    expect(validation.document?.measures.length).toBe(8);
  });
});
