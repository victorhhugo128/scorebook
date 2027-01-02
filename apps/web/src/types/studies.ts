import type { ValidationResult } from '@epart/core';

/** A file as the local server lists it. */
export interface StudyEntry {
  id: string;
  filename: string;
  relativePath: string;
  mtimeMs: number;
  rawYaml: string;
  validation: ValidationResult;
}

/** Answer of `GET /api/studies`, also built into the page as `virtual:epart-studies`. */
export interface StudiesPayload {
  studies: StudyEntry[];
  updatedAt: number;
}

export interface ScaffoldingSettings {
  showScore: boolean;
  showTab: boolean;
  showFretboard: boolean;
  showNoteNames: boolean;
  showDegrees: boolean;
  showFingering: boolean;
  showChordsAndTips: boolean;
  showHarmonicFunction: boolean;
  /** Role, scale and position of each chord, spelled out in the chart. */
  showChordDetails: boolean;
}
