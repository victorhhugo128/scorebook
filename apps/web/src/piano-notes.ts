import {
  chordNoteNames,
  classifyNoteRole,
  midiToPitch,
  resolveChord,
  type ChordSegment,
  type IntervalRole,
} from '@epart/core';

/** Name, degree and role of each of the twelve notes against a chord. */
export function notesAgainst({
  symbol,
  root,
  chordNotes,
  scaleNotes,
}: Pick<ChordSegment, 'symbol' | 'root' | 'chordNotes' | 'scaleNotes'>): Array<{
  name: string;
  degree: string;
  role: IntervalRole;
}> {
  const { intervals } = resolveChord(symbol);
  const names = chordNoteNames(chordNotes, scaleNotes);
  return Array.from({ length: 12 }, (_, chroma) => {
    const name = names.get(chroma) ?? midiToPitch(60 + chroma).replace(/\d+$/, '');
    return { name, ...classifyNoteRole(name, root, chordNotes, intervals, scaleNotes) };
  });
}
