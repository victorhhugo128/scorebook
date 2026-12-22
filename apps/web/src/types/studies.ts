import type { ValidationResult } from '@epart/core';

export interface StudyEntry {
  id: string;
  filename: string;
  relativePath: string;
  mtimeMs: number;
  rawYaml: string;
  validation: ValidationResult;
}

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
}
