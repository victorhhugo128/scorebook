import {
  earNoteNames,
  gradeEarAnswer,
  placeEarNotes,
  type EarQuestion,
  type InstrumentId,
  type PlacedNote,
} from '@epart/core';
import type { InstrumentMark } from '../components/ear/AnswerInstrument';

export const samePlace = (a: PlacedNote, b: PlacedNote) =>
  a.midi === b.midi &&
  a.position?.string === b.position?.string &&
  a.position?.fret === b.position?.fret;

/** Numbers the notes of a phrase. One that comes back to its place is a single mark. */
function withTurns(marks: ReadonlyArray<{ mark: InstrumentMark; turn: number }>): InstrumentMark[] {
  const joined: Array<InstrumentMark & { turns: number[] }> = [];
  for (const { mark, turn } of marks) {
    const same = joined.find(
      (other) => (other.tone === 'wrong') === (mark.tone === 'wrong') && samePlace(other, mark),
    );
    if (same) Object.assign(same, { tone: mark.tone, turns: [...same.turns, turn] });
    else joined.push({ ...mark, turns: [turn] });
  }
  return joined;
}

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
  const givenMarks = placedGiven.map(
    (note, i): InstrumentMark => ({ ...note, label: givenNames[i], tone: 'wrong' }),
  );
  if (question.skill === 'phrases') {
    // A note may belong to the phrase and still have come at the wrong time
    const numbered = (marks: InstrumentMark[]) => marks.map((mark, i) => ({ mark, turn: i + 1 }));
    return withTurns([
      ...numbered(givenMarks).filter(({ mark }, i) => mark.midi !== right[i]?.midi),
      ...numbered(rightMarks),
    ]);
  }
  const wrongMarks = givenMarks.filter((mark) => !rightMarks.some((other) => samePlace(mark, other)));
  // Two notes of the same pitch in different places are the same answer
  return [...wrongMarks.filter((m) => !right.some((r) => r.midi === m.midi)), ...rightMarks];
}
