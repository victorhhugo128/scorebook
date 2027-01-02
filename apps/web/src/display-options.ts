import { eventTones, type EpartDocument } from '@epart/core';
import { showsAsChart } from './score-layout';
import type { ScaffoldingSettings } from './types/studies';

export interface DisplayToggle {
  key: keyof ScaffoldingSettings;
  label: string;
}

/** What the "Exibir" menu offers: only what changes something in the piece on screen. */
export interface DisplayOptions {
  panels: DisplayToggle[];
  notes: DisplayToggle[];
  /** Null when there is no neck to adjust. */
  neck: {
    /** The notes of the chords and how they are called; without chords there is nothing to choose. */
    hasChords: boolean;
    /** The labels can follow the "Graus" of the score, which is only there with written notes. */
    followsScore: boolean;
  } | null;
}

export function displayOptions(
  doc: EpartDocument,
  scaffolding: ScaffoldingSettings,
): DisplayOptions {
  const { measures, instrumentProfile, key } = doc;
  const hasStrings = instrumentProfile.strings.length > 0;
  const chords = measures.flatMap((measure) => measure.chords);
  const tones = measures
    .flatMap(({ events, leftEvents = [] }) => [...events, ...leftEvents])
    .flatMap(eventTones);
  const hasChords = chords.length > 0;
  const isWritten = measures.some(({ events }) => events.length > 0);
  // With the score and the tab off, their notes give way to the chart
  const showsNotes = !showsAsChart(doc, scaffolding);
  const showsKeyboard = scaffolding.showFretboard && !hasStrings;
  const showsNeck = scaffolding.showFretboard && hasStrings;

  const panels: Array<DisplayToggle | false> = [
    isWritten && { key: 'showScore', label: 'Partitura' },
    isWritten && hasStrings && { key: 'showTab', label: 'Tablatura' },
    { key: 'showFretboard', label: hasStrings ? 'Braço' : 'Teclado' },
  ];
  const notes: Array<DisplayToggle | false> = [
    ((showsNotes && hasChords) || measures.some(({ tip }) => tip)) && {
      key: 'showChordsAndTips',
      label: showsNotes ? 'Cifras e dicas' : 'Dicas',
    },
    hasChords &&
      (key !== undefined || chords.some((chord) => chord.harmonicFunction)) && {
        key: 'showHarmonicFunction',
        label: 'Funções harmônicas',
      },
    hasChords && !showsNotes && { key: 'showChordDetails', label: 'Função, escala e inversão' },
    showsNotes && { key: 'showNoteNames', label: 'Nomes das notas' },
    ((showsNotes && tones.some(({ degree }) => degree)) || (showsKeyboard && hasChords)) && {
      key: 'showDegrees',
      label: 'Graus',
    },
    (showsNotes || scaffolding.showFretboard) &&
      tones.some(({ finger }) => finger !== undefined) && {
        key: 'showFingering',
        label: 'Dedilhado',
      },
  ];
  return {
    panels: panels.filter((toggle) => toggle !== false),
    notes: notes.filter((toggle) => toggle !== false),
    neck: showsNeck ? { hasChords, followsScore: showsNotes } : null,
  };
}
