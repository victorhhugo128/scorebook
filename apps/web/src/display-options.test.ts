import { validateEpartYaml } from '@epart/core';
import { describe, expect, it } from 'vitest';
import { displayOptions } from './display-options';
import type { ScaffoldingSettings } from './types/studies';

const ALL_ON: ScaffoldingSettings = {
  showScore: true,
  showTab: true,
  showFretboard: true,
  showNoteNames: true,
  showDegrees: true,
  showFingering: true,
  showChordsAndTips: true,
  showHarmonicFunction: true,
  showChordDetails: true,
};

const read = (measures: string, { instrument = 'bass_4_eadg', mode = 'study' } = {}) =>
  validateEpartYaml(`title: "Teste"
mode: ${mode}
instrument: ${instrument}
key: C major
time: 4/4
tempo: { default: 100, min: 40, max: 240 }
measures:
${measures}`).document!;

const offered = (doc: ReturnType<typeof read>, off: Partial<ScaffoldingSettings> = {}) => {
  const { panels, notes, neck } = displayOptions(doc, { ...ALL_ON, ...off });
  return {
    panels: panels.map(({ label }) => label),
    notes: notes.map(({ label }) => label),
    neck,
  };
};

const SONG = read('  - { notes: "D2/1@A5" }\n');
const STUDY = read('  - { chord: "C", notes: "C2/1@A3:4" }\n');
const CHART = read('  - { chord: "C" }\n', { mode: 'backing' });

describe('what the "Exibir" menu offers', () => {
  it('is everything in a study with chords and fingering', () => {
    expect(offered(STUDY)).toEqual({
      panels: ['Partitura', 'Tablatura', 'Braço'],
      notes: ['Cifras e dicas', 'Funções harmônicas', 'Nomes das notas', 'Graus', 'Dedilhado'],
      neck: { hasChords: true, followsScore: true },
    });
  });

  it('leaves out what depends on chords in a song without them', () => {
    expect(offered(SONG)).toEqual({
      panels: ['Partitura', 'Tablatura', 'Braço'],
      notes: ['Nomes das notas'],
      neck: { hasChords: false, followsScore: true },
    });
  });

  it('leaves out the score where there is only a chart', () => {
    expect(offered(CHART)).toEqual({
      panels: ['Braço'],
      notes: ['Funções harmônicas', 'Função, escala e inversão'],
      neck: { hasChords: true, followsScore: false },
    });
    const tipped = read('  - { chord: "C", tip: "Respire" }\n', { mode: 'backing' });
    expect(offered(tipped).notes).toContain('Dicas');
  });

  it('has no neck to adjust when it is off, nor in the piano', () => {
    expect(offered(STUDY, { showFretboard: false }).neck).toBeNull();
    const piano = read('  - { chord: "C", notes: "C4/1" }\n', { instrument: 'piano_88' });
    expect(offered(piano)).toMatchObject({ panels: ['Partitura', 'Teclado'], neck: null });
  });

  it('keeps the way back when the score and the tab are off', () => {
    const { panels, notes } = offered(STUDY, { showScore: false, showTab: false });
    expect(panels).toEqual(['Partitura', 'Tablatura', 'Braço']);
    expect(notes).not.toContain('Nomes das notas');
  });
});
