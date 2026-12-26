import {
  linkOf,
  measureTicks,
  NOTE_STEPS,
  SIXTEENTH,
  TICKS_PER_QUARTER,
  type EpartDocument,
  type LineNote,
  type NoteEdit,
} from '@epart/core';
import type { NoteReview, Span } from './hooks/useNoteReview';
import { noteName } from './library';

/** A duration in beats, as in "1½ tempos". */
export function lengthLabel(ticks: number): string {
  if (ticks === SIXTEENTH / 2) return '⅛ tempo';
  if (ticks % SIXTEENTH !== 0) {
    if (ticks % NOTE_STEPS.triplet === 0) {
      const whole = Math.floor(ticks / TICKS_PER_QUARTER);
      const part = ['', '⅓', '⅔'][(ticks % TICKS_PER_QUARTER) / NOTE_STEPS.triplet];
      return `${whole || ''}${part} ${whole ? 'tempos' : 'tempo'}`;
    }
    const quarters = (ticks / TICKS_PER_QUARTER).toFixed(2).replace('.', ',');
    return `${quarters} ${ticks > TICKS_PER_QUARTER ? 'tempos' : 'tempo'}`;
  }
  const whole = Math.floor(ticks / TICKS_PER_QUARTER);
  const part = ['', '¼', '½', '¾'][(ticks % TICKS_PER_QUARTER) / SIXTEENTH];
  return `${whole || ''}${part} ${ticks > TICKS_PER_QUARTER ? 'tempos' : 'tempo'}`;
}

/** What is selected and where. */
export function selectionLabel(doc: EpartDocument, { notes, rest }: NoteReview): string {
  const measureOf = ({ start }: Span) => Math.floor(start / measureTicks(doc.time)) + 1;
  if (rest) return `Pausa de ${lengthLabel(rest.length)} · compasso ${measureOf(rest)}`;
  if (notes.length === 0) return 'Clique em uma nota ou pausa da partitura';
  if (notes.length === 1) return `${pitchLabel(notes[0])} · compasso ${measureOf(notes[0])}`;
  const measures = notes.map(measureOf);
  const [from, to] = [Math.min(...measures), Math.max(...measures)];
  const where = from === to ? `compasso ${from}` : `compassos ${from} a ${to}`;
  return `${notes.length} notas · ${where}`;
}

function pitchLabel(note: LineNote): string {
  const names = note.tones.map(({ pitch }) => (pitch ? noteName(pitch) : 'Nota morta'));
  return names.join(' + ');
}

type Attack = Extract<NoteEdit, { type: 'technique' }>['technique'];

/** How a note can be struck, or linked to the one before it. */
export const ATTACKS: ReadonlyArray<readonly [text: string, title: string, attack: Attack]> = [
  ['Ligada', 'Soa a partir da nota anterior, só com a mão esquerda (hammer-on ou pull-off)', 'legato'],
  ['Slide', 'O dedo escorrega da nota anterior até esta', 'slide'],
  ['Slap', 'Batida na corda com o polegar', 'slap'],
  ['Pop', 'Corda puxada com o dedo', 'pop'],
];

export function attackOf({ techniques }: LineNote): Attack {
  if (techniques.includes('S')) return 'slap';
  return techniques.includes('P') ? 'pop' : linkOf(techniques);
}
