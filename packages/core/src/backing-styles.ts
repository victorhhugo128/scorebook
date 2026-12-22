import type { BackingStyle, CompInstrument } from './types.js';

export interface BackingStyleInfo {
  id: BackingStyle;
  label: string;
  shortDesc: string;
  defaultTime: string;
  defaultTempo: number;
  defaultComp: CompInstrument;
}

export const BACKING_STYLE_LIST: readonly BackingStyleInfo[] = [
  {
    id: 'pop_rock',
    label: 'Pop / Rock',
    shortDesc: 'Groove reto em colcheias (4/4)',
    defaultTime: '4/4',
    defaultTempo: 100,
    defaultComp: 'acoustic_guitar',
  },
  {
    id: 'rock',
    label: 'Rock',
    shortDesc: 'Bumbo dobrado e caixa pesada (4/4)',
    defaultTime: '4/4',
    defaultTempo: 112,
    defaultComp: 'acoustic_guitar',
  },
  {
    id: 'blues_shuffle',
    label: 'Blues Shuffle',
    shortDesc: 'Swing ternário clássico de Chicago/Texas (4/4)',
    defaultTime: '4/4',
    defaultTempo: 96,
    defaultComp: 'rhodes',
  },
  {
    id: 'slow_blues_6_8',
    label: 'Slow Blues (6/8)',
    shortDesc: 'Blues lento em subdivisão ternária (6/8)',
    defaultTime: '6/8',
    defaultTempo: 62,
    defaultComp: 'rhodes',
  },
  {
    id: 'bossa',
    label: 'Bossa Nova',
    shortDesc: 'Clave de aro em 2 compassos + surdo leve (4/4)',
    defaultTime: '4/4',
    defaultTempo: 92,
    defaultComp: 'acoustic_guitar',
  },
  {
    id: 'samba',
    label: 'Samba',
    shortDesc: 'Surdo marcado + ganzá + tamborim sincopado (4/4)',
    defaultTime: '4/4',
    defaultTempo: 98,
    defaultComp: 'acoustic_guitar',
  },
  {
    id: 'funk',
    label: 'Funk',
    shortDesc: 'Chimbal em semicolcheias + bumbo sincopado (4/4)',
    defaultTime: '4/4',
    defaultTempo: 98,
    defaultComp: 'rhodes',
  },
  {
    id: 'soul_motown',
    label: 'Soul / Motown',
    shortDesc: 'Backbeat firme + pandeirola em colcheias (4/4)',
    defaultTime: '4/4',
    defaultTempo: 96,
    defaultComp: 'rhodes',
  },
  {
    id: 'jazz_swing',
    label: 'Jazz Swing',
    shortDesc: 'Prato de condução swingado + chimbal no 2 e 4 (4/4)',
    defaultTime: '4/4',
    defaultTempo: 112,
    defaultComp: 'rhodes',
  },
  {
    id: 'reggae',
    label: 'Reggae One-Drop',
    shortDesc: 'Bumbo + aro no tempo 3 e contratempos (4/4)',
    defaultTime: '4/4',
    defaultTempo: 78,
    defaultComp: 'rhodes',
  },
  {
    id: 'ballad',
    label: 'Ballad',
    shortDesc: 'Condução suave com aro e acordes longos (4/4)',
    defaultTime: '4/4',
    defaultTempo: 72,
    defaultComp: 'rhodes',
  },
  {
    id: 'metronome_only',
    label: 'Apenas Metrônomo',
    shortDesc: 'Clique limpo sem bateria (4/4)',
    defaultTime: '4/4',
    defaultTempo: 90,
    defaultComp: 'none',
  },
] as const;

export function getBackingStyleInfo(style: BackingStyle): BackingStyleInfo {
  return BACKING_STYLE_LIST.find((s) => s.id === style) ?? BACKING_STYLE_LIST[0];
}
