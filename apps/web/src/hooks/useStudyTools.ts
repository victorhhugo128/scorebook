import { useEffect, useMemo, useState } from 'react';
import type { EpartDocument } from '@epart/core';
import { canAssess } from '../assessment/score-notes';
import { measureActions, type MeasureActions } from '../measure-actions';
import type { MeasurePlaces } from '../measure-places';
import type { StudyResult } from '../studies-api';
import type { StudyEntry } from '../types/studies';
import { useAssessment, type Assessment } from './useAssessment';
import { useNoteReview, type NoteReview } from './useNoteReview';
import { useParts, type StudyParts } from './useParts';
import type { UsePlaybackReturn } from './usePlayback';

export interface StudyToolsOptions {
  entry: StudyEntry | null;
  /** Null when the study has errors, or when the player has something else to play. */
  document: EpartDocument | null;
  playback: UsePlaybackReturn;
  /** Whether the page of the study is the one on screen. */
  onScreen: boolean;
  /** Whether there is a local server to write files. */
  canEdit: boolean;
  onUpdate: (relativePath: string, yaml: string, expected: string) => Promise<StudyResult>;
  /** Given, and not kept here, because the player needs it before the tools exist. */
  reviewOpen: boolean;
  onReviewOpenChange: (open: boolean) => void;
}

/** What is being done with the open study, besides playing it. */
export interface StudyTools {
  document: EpartDocument | null;
  canEdit: boolean;
  measures: MeasureActions;
  assessment: Assessment;
  canAssess: boolean;
  isAssessing: boolean;
  toggleAssessment: () => void;
  closeAssessment: () => void;
  review: NoteReview;
  canReview: boolean;
  isReviewing: boolean;
  openReview: () => void;
  toggleReview: () => void;
  closeReview: () => void;
  parts: StudyParts;
}

/**
 * The review, the assessment and the parts of the open study. It is called by the app, and not by
 * `PracticePage`, for two reasons. What is selected, copied and still to be undone waits while the
 * player goes to another page. And its effects move the music: those of a page run before those of
 * the app, so they would act on the study that `usePlayback` is about to put away. For the same
 * reason, it must come after `usePlayback`.
 */
export function useStudyTools({
  entry,
  document,
  playback,
  onScreen,
  canEdit,
  onUpdate,
  reviewOpen,
  onReviewOpenChange,
}: StudyToolsOptions): StudyTools {
  const [assessmentOpen, setAssessmentOpen] = useState(false);
  const studyId = entry?.id ?? null;

  const isAssessable = useMemo(
    () => onScreen && document !== null && canAssess(document),
    [onScreen, document],
  );
  const isAssessing = isAssessable && assessmentOpen;
  const assessment = useAssessment(studyId, document, playback, isAssessing);
  const measures = measureActions(document, playback, assessment.locksTempo);

  const parts = useParts(document, studyId, reviewOpen);
  /** Where the loop and the parts go after measures are taken out, or put back. */
  const [moved, setMoved] = useState<{ studyId: string | null; places: MeasurePlaces } | null>(null);
  const review = useNoteReview(entry, document, onUpdate, parts.scope, {
    now: { loop: playback.loop, scope: parts.scope, copied: parts.copied },
    goTo: (places) => setMoved({ studyId, places }),
  });
  const canReview =
    canEdit &&
    onScreen &&
    document !== null &&
    document.instrumentProfile.strings.length > 0 &&
    document.measures.some((m) => m.events.length > 0);
  const isReviewing = canReview && reviewOpen;

  // An edit may move the note, and confirming it goes on to the next one
  const reviewedStart = isReviewing ? review.spans[0]?.start : undefined;
  useEffect(() => {
    if (reviewedStart !== undefined && playback.status !== 'playing') {
      measures.seekTick(reviewedStart);
    }
    // Not when the music stops, which would bring it back to the note
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reviewedStart]);

  // In an effect after the others: the player cuts the loop short when it gets the new music, and
  // the selected note may let go of it
  useEffect(() => {
    if (!moved || moved.studyId !== studyId) return;
    if (!assessment.locksTempo) playback.setLoop(moved.places.loop);
    parts.setScope(moved.places.scope);
    parts.copy(moved.places.copied);
    // Only once for each change
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [moved]);

  // One at a time: both want the clicks and the colors of the score
  const showReview = (open: boolean) => {
    onReviewOpenChange(open);
    setAssessmentOpen(false);
  };

  return {
    document,
    canEdit,
    measures,
    assessment,
    canAssess: isAssessable,
    isAssessing,
    toggleAssessment: () => {
      setAssessmentOpen(!assessmentOpen);
      onReviewOpenChange(false);
      if (!assessmentOpen) assessment.open();
    },
    closeAssessment: () => setAssessmentOpen(false),
    review,
    canReview,
    isReviewing,
    openReview: () => showReview(true),
    toggleReview: () => showReview(!reviewOpen),
    closeReview: () => onReviewOpenChange(false),
    parts,
  };
}
