import { describeVoicing, type ChordPosition, type ChordSegment } from '@epart/core';
import { noteName } from './library';

export const POSITION_LABELS: Record<ChordPosition, string> = {
  root: 'Fundamental',
  first: '1ª inversão',
  second: '2ª inversão',
  third: '3ª inversão',
};

/** The notes of the comping from the lowest up: "Mi Sol Dó". */
export const voicingNotes = ({ voicing }: Pick<ChordSegment, 'voicing'>): string =>
  [...voicing].sort((a, b) => a.midi - b.midi).map(({ pitch }) => noteName(pitch)).join(' ');

/** In which position the comping plays a chord: "1ª inversão", "3ª inversão, sem a tônica". */
export function positionLabel(chord: Pick<ChordSegment, 'symbol' | 'voicing'>): string | null {
  const described = describeVoicing(chord.symbol, chord.voicing);
  if (!described) return null;
  const { position, hasRoot } = described;
  const name = position ? POSITION_LABELS[position] : `${voicingNotes(chord).split(' ')[0]} embaixo`;
  return hasRoot ? name : `${name}, sem a tônica`;
}

/** What is at the bass, by its interval from the root: "3ª no baixo". */
export const bassLabel = (interval: string): string =>
  interval === '1P' ? 'tônica no baixo' : `${parseInt(interval, 10)}ª no baixo`;
