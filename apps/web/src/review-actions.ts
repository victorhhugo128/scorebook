import { measureTicks, noteAt, readNoteLine, type EpartDocument } from '@epart/core';
import type { NotePick } from './components/ScoreView';
import type { NoteReview } from './hooks/useNoteReview';
import { scrollToMeasure, type MeasureActions } from './measure-actions';
import type { PlaybackStore } from './playback-store';

/** What picking notes under review does to the music, besides selecting them. */
export interface ReviewActions {
  /** A click on a note or rest of the score. */
  pick: (tick: number, pick: NotePick) => void;
  /** Selects a note wherever it is, and brings it into view. */
  goTo: (tick: number) => void;
  /** Repeats the measures of what is selected. */
  listen: () => void;
}

export function reviewActions(
  doc: EpartDocument | null,
  notes: NoteReview,
  measures: MeasureActions,
  playback: PlaybackStore,
): ReviewActions {
  const size = doc ? measureTicks(doc.time) : 1;
  return {
    pick: (tick, pick) => {
      if (!doc) return;
      if (pick === 'toggle') return notes.toggle(tick);
      if (pick === 'range') return notes.selectTo(tick);
      notes.select(tick);
      // The click may fall on the end of a tied note
      measures.seekTick(noteAt(readNoteLine(doc), tick)?.start ?? tick);
    },
    goTo: (tick) => {
      if (!doc) return;
      notes.select(tick);
      // How it is now, not when the page was drawn
      if (playback.get().status !== 'playing') measures.seekTick(tick);
      scrollToMeasure(Math.floor(tick / size));
    },
    listen: () => {
      const { spans } = notes;
      if (!doc || spans.length === 0) return;
      const start = Math.floor(Math.min(...spans.map((s) => s.start)) / size);
      const end = Math.floor((Math.max(...spans.map((s) => s.start + s.length)) - 1) / size);
      measures.listen({ start, end });
    },
  };
}
