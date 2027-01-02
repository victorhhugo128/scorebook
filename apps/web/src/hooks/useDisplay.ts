import { useCallback } from 'react';
import type { ScaffoldingSettings } from '../types/studies';
import { useScaffolding } from './useScaffolding';
import { useStored } from './useStored';

export type NeckRegion = 'all' | 'auto' | '0-5' | '4-9' | '7-12' | '12-17';
export type NeckLabels = 'auto' | 'degree' | 'note';
export type NeckLayer = 'all' | 'tetrad' | 'triad' | 'guide_tones' | 'roots_only';

export interface NeckSettings {
  region: NeckRegion;
  /** "auto" follows the degrees of the score. */
  labels: NeckLabels;
  /** Which notes of the chord are marked. */
  layer: NeckLayer;
}

/** With the whole scale, nearly every fret is marked and the chord gets lost among them. */
const DEFAULT_NECK: NeckSettings = { region: 'all', labels: 'auto', layer: 'tetrad' };

/** What is on screen and how, the same in every page with a player. */
export interface Display {
  scaffolding: ScaffoldingSettings;
  toggle: (layer: keyof ScaffoldingSettings) => void;
  neck: NeckSettings;
  changeNeck: (patch: Partial<NeckSettings>) => void;
}

export function useDisplay(): Display {
  const [scaffolding, toggle] = useScaffolding();
  const [neck, change] = useStored('epart-fretboard-v1', DEFAULT_NECK);
  const changeNeck = useCallback(
    (patch: Partial<NeckSettings>) => change((previous) => ({ ...previous, ...patch })),
    [change],
  );
  return { scaffolding, toggle, neck, changeNeck };
}
