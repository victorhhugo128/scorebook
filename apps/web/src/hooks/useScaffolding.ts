import { useCallback, useEffect, useState } from 'react';
import { readStored, writeStored } from '../storage';
import type { ScaffoldingSettings } from '../types/studies';

const STORAGE_KEY = 'epart-scaffolding-v1';

const DEFAULT_SCAFFOLDING: ScaffoldingSettings = {
  showScore: true,
  showTab: true,
  showFretboard: true,
  showNoteNames: true,
  showDegrees: true,
  showFingering: true,
  showChordsAndTips: true,
  showHarmonicFunction: true,
  // The chart starts with what is read while playing: the chord, its degree and its notes
  showChordDetails: false,
};

/** What the score and the neck show, remembered between visits, and how to turn each layer on or off. */
export function useScaffolding() {
  const [scaffolding, setScaffolding] = useState<ScaffoldingSettings>(() => ({
    // A layer that is newer than what was saved starts as in a new visit
    ...DEFAULT_SCAFFOLDING,
    ...readStored<Partial<ScaffoldingSettings>>(STORAGE_KEY, {}),
  }));

  useEffect(() => writeStored(STORAGE_KEY, scaffolding), [scaffolding]);

  const toggle = useCallback((layer: keyof ScaffoldingSettings) => {
    setScaffolding((prev) => ({ ...prev, [layer]: !prev[layer] }));
  }, []);

  return [scaffolding, toggle] as const;
}
