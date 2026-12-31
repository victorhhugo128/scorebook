import { useCallback, useEffect, useState } from 'react';
import { measureTicks, type EpartDocument } from '@epart/core';
import type { ScorePlace } from '../components/ScoreView';
import type { NoteReview } from './useNoteReview';

/** The menu of the score: where it is open, and the clicks and keys that open it. */
export function useScoreMenu(
  doc: EpartDocument | null,
  /** Null when the notes are not under review. */
  review: NoteReview | null,
  /** What is in the score. The menu closes when it becomes something else. */
  subject: string,
) {
  const [place, setPlace] = useState<(ScorePlace & { byKeyboard?: boolean }) | null>(null);
  const close = useCallback(() => setPlace(null), []);

  const isReviewing = review !== null;
  useEffect(close, [close, subject, isReviewing]);

  const open = (clicked: ScorePlace) => {
    const { tick } = clicked;
    if (review && tick !== null) {
      // On one of the selected notes, the menu is about all of them
      const isSelected = review.spans.some(
        ({ start, length }) => tick >= start && tick < start + length,
      );
      if (!isSelected) review.select(tick);
    }
    setPlace(clicked);
  };

  // The keys that do what the right button does. They are not in the table of shortcuts of the
  // player because they are about the selected note, and also work with a button in focus or Ctrl
  const selectedStart = review?.spans[0]?.start;
  useEffect(() => {
    if (selectedStart === undefined || !doc) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'ContextMenu' && !(e.key === 'F10' && e.shiftKey)) return;
      const target = e.target as HTMLElement | null;
      if (target?.closest('input, textarea, select, [role="dialog"], [role="menu"]')) return;
      const mark = window.document.querySelector('.score-card .note-mark.is-selected');
      if (!mark) return;
      e.preventDefault();
      const { left, top, height } = mark.getBoundingClientRect();
      setPlace({
        measure: Math.floor(selectedStart / measureTicks(doc.time)),
        tick: selectedStart,
        x: left,
        y: top + height / 2,
        byKeyboard: true,
      });
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [selectedStart, doc]);

  return {
    /** Null too when the measure it was about was taken out of the music. */
    place: place && doc?.measures[place.measure] ? place : null,
    open,
    close,
  };
}
