import { describeVoicing, type ChordChange, type ChordPosition, type ChordSegment } from '@epart/core';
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

const list = (pitches: readonly string[]) => {
  const names = pitches.map(noteName);
  return names.length > 1 ? `${names.slice(0, -1).join(', ')} e ${names.at(-1)}` : names[0];
};

/**
 * "Nota do baixo: Dó → Lá. Cama: Sol → Lá; ficam Dó e Mi." The bass is the one of the chord: a guide
 * bass that also plays the 3rd or the 5th may change even when that note does not.
 */
export function changeText({ bass, comping }: ChordChange, hasComping: boolean): string {
  const bassText = `Nota do baixo: ${bass ? bass.map(noteName).join(' → ') : 'a mesma'}.`;
  if (!hasComping) return bassText;

  const { moved, left, entered, kept, shifted } = comping;
  const changes = [
    ...moved.map((pair) => pair.map(noteName).join(' → ')),
    ...(left.length > 0 ? [`${left.length > 1 ? 'saem' : 'sai'} ${list(left)}`] : []),
    ...(entered.length > 0 ? [`${entered.length > 1 ? 'entram' : 'entra'} ${list(entered)}`] : []),
  ];
  if (changes.length === 0) {
    return `${bassText} Cama: ${comping.isSame ? 'igual' : 'as mesmas notas, em outra ordem'}.`;
  }
  const others = [
    ...(kept.length > 0 ? [`${kept.length > 1 ? 'ficam' : 'fica'} ${list(kept)}`] : []),
    ...(shifted.length > 0
      ? [`${list(shifted)} ${shifted.length > 1 ? 'mudam' : 'muda'} de oitava`]
      : []),
  ];
  return `${bassText} Cama: ${[changes.join(', '), ...others].join('; ')}.`;
}
