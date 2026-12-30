import {
  earNoteNames,
  gradeEarAnswer,
  placeEarNotes,
  type EarQuestion,
  type InstrumentId,
  type PlacedNote,
} from '@epart/core';
import type { InstrumentMark } from '../components/ear/AnswerInstrument';

const samePlace = (a: PlacedNote, b: PlacedNote) =>
  a.midi === b.midi &&
  a.position?.string === b.position?.string &&
  a.position?.fret === b.position?.fret;

/** The right answer on the instrument and, when it was another one, what was answered. */
export function answerMarks(
  question: EarQuestion,
  given: readonly string[],
  instrument: InstrumentId,
  /** Where the notes of a phrase were played. */
  played: readonly PlacedNote[] = [],
): InstrumentMark[] {
  // Chords are compared by their numerals, and rhythms by how they are written
  if (question.skill === 'progressions' || question.skill === 'rhythm') return [];
  const [right, wrong] = placeEarNotes(question, [question.answer, given], instrument);
  const rightNames = earNoteNames(question, question.answer);
  const givenNames = earNoteNames(question, given);
  const isRight = gradeEarAnswer(question, given).right;

  const placedGiven = wrong.map((note, i) => (question.skill === 'phrases' ? (played[i] ?? note) : note));
  const rightMarks = right.map((note, i): InstrumentMark => {
    // A right note stays where it was played
    const placed = placedGiven[i]?.midi === note.midi ? placedGiven[i] : note;
    const isGiven = i === 0 && question.skill !== 'chords';
    return { ...placed, label: rightNames[i], tone: isGiven ? 'given' : 'right' };
  });
  if (isRight) return rightMarks;
  const wrongMarks = placedGiven
    .map((note, i): InstrumentMark => ({ ...note, label: givenNames[i], tone: 'wrong' }))
    .filter((mark) => !rightMarks.some((other) => samePlace(mark, other)));
  // Two notes of the same pitch in different places are the same answer
  return [...wrongMarks.filter((m) => !right.some((r) => r.midi === m.midi)), ...rightMarks];
}
