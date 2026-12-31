import {
  copyMeasures,
  measureTicks,
  pastePart,
  readNoteLine,
  setPart,
  type EpartDocument,
  type MeasureCopy,
  type Part,
} from '@epart/core';
import type { NoteReview } from './hooks/useNoteReview';
import type { StudyParts } from './hooks/useParts';
import { scrollToMeasure, type MeasureActions } from './measure-actions';
import { partTarget, pasteTarget, type MeasureRange } from './parts';

type PasteTarget = ReturnType<typeof pasteTarget>;

/** What the map of the parts and the menu of the score do with the parts of a study. */
export interface PartActions {
  /** The stretch that can become a part, and the part that can be changed. */
  target: ReturnType<typeof partTarget>;
  /** A click on the map: repeats the measures, or lets go of them. */
  pick: (range: MeasureRange) => void;
  /** Names a stretch, or takes its name away when it is null. */
  mark: (range: MeasureRange, name: string | null) => void;
  /** Goes to the first doubt of a part and stays in it, or lets go of it. */
  review: (part: Part) => void;
  /** Selects every note of a part. */
  select: (part: Part) => void;
  /** Updates measures of the other parts with the same name. */
  apply: (copies: readonly MeasureCopy[]) => void;
  /** Where the copied part would go from a measure on. Null when nothing was copied. */
  pasteAt: (start: number) => PasteTarget | null;
  /** The same, from what is picked in the score; null while nothing is. */
  pasteHere: PasteTarget | null;
  paste: (start: number) => Promise<void>;
}

export function partActions(
  doc: EpartDocument | null,
  parts: StudyParts,
  measures: MeasureActions,
  notes: NoteReview,
  isReviewing: boolean,
  /** Shows the notes under review, whatever is open. */
  openReview: () => void,
): PartActions {
  const { all, copied } = parts;
  const { measures: reviewed } = notes;
  const picked =
    isReviewing && reviewed.length > 0
      ? { start: reviewed[0], end: reviewed[reviewed.length - 1] }
      : null;

  const openReviewOf = (part: Part) => {
    openReview();
    measures.repeat(part);
  };

  const pasteAt = (start: number) =>
    doc && copied && pasteTarget(copied, start, doc.measures.length);
  const pasteStart = picked?.start ?? measures.repeated?.start;
  /** The part itself, or where it was just pasted: not a place to paste it. */
  const isCopyThere = all.some(({ name, start }) => name === copied?.name && start === pasteStart);

  return {
    target: partTarget(all, measures.repeated, picked),
    pick: (range) => {
      // Under review, the tools for the part are used next
      if (measures.toggleRepeat(range) && !isReviewing) scrollToMeasure(range.start);
    },
    mark: (range, name) =>
      void notes.change((yaml, current) => setPart(yaml, current, range, name)),
    review: (part) => {
      if (!doc) return;
      if (parts.scope === part) return parts.setScope(null);
      openReviewOf(part);
      parts.setScope(part);
      const size = measureTicks(doc.time);
      const isInside = (tick: number) => tick >= part.start * size && tick < (part.end + 1) * size;
      const first =
        notes.marks.find(isInside) ?? readNoteLine(doc).find((note) => isInside(note.start))?.start;
      if (first === undefined) return;
      notes.select(first);
      scrollToMeasure(Math.floor(first / size));
    },
    select: (part) => {
      openReviewOf(part);
      notes.selectMeasures(part.start, part.end);
    },
    apply: (copies) => void notes.change((yaml, current) => copyMeasures(yaml, current, copies)),
    pasteAt,
    pasteHere: pasteStart === undefined || isCopyThere ? null : pasteAt(pasteStart),
    paste: async (start) => {
      const place = pasteAt(start);
      if (!copied || !place) return;
      const saved = await notes.change((yaml, current) => pastePart(yaml, current, copied, start));
      // Ready to be heard
      if (saved) {
        measures.repeat(place.range);
        measures.seek(start);
      }
    },
  };
}
