import React, { useCallback, useEffect, useRef, useState } from 'react';
import type { EpartDocument } from '@epart/core';
import type { Display } from '../hooks/useDisplay';
import { usePinnedPanels } from '../hooks/usePinnedPanels';
import type { UsePlaybackReturn } from '../hooks/usePlayback';
import { usePlayerShortcuts } from '../hooks/usePlayerShortcuts';
import { useScoreMenu } from '../hooks/useScoreMenu';
import type { StudyTools } from '../hooks/useStudyTools';
import { scrollToMeasure } from '../measure-actions';
import { partActions } from '../part-actions';
import { partAt } from '../parts';
import type { StudyProgress } from '../progress';
import { isSong } from '../repertoire';
import { reviewActions } from '../review-actions';
import type { StudyResult } from '../studies-api';
import type { StudyEntry } from '../types/studies';
import { AssessmentPanel } from './AssessmentPanel';
import { DiagnosticsPanel } from './DiagnosticsPanel';
import { DisplayMenu } from './DisplayMenu';
import { NoteReviewPanel } from './NoteReviewPanel';
import { PartsBar } from './PartsBar';
import { ScoreMenu } from './ScoreMenu';
import { SongInfo } from './SongInfo';
import { StudyDrawer } from './StudyDrawer';
import { StudyHeader } from './StudyHeader';
import { StudyViews } from './StudyViews';
import { StudyWarnings } from './StudyWarnings';

/** In a shorter study there is no use for parts until a stretch is chosen. */
const LONG_ENOUGH_FOR_PARTS = 8;

export interface PracticePageProps {
  /** Null when there are no studies. */
  entry: StudyEntry | null;
  /** The list it belongs to, to go through with the arrows. */
  siblings: StudyEntry[];
  /** All there is to open: studies and songs. */
  studies: StudyEntry[];
  /** Shown above everything when the study was opened from the plan of the day. */
  planStrip?: React.ReactNode;
  tools: StudyTools;
  playback: UsePlaybackReturn;
  display: Display;
  /** Undefined when the study was never played. */
  progress?: StudyProgress;
  favorite: boolean;
  onToggleFavorite: (studyId: string) => void;
  chatOpen: boolean;
  /** Undefined when there is no local server to talk to the AI. */
  onToggleChat?: () => void;
  onUpdate: (relativePath: string, yaml: string, expectedYaml: string) => Promise<StudyResult>;
  onExportPdf: (document: EpartDocument) => void;
  /** Undefined when there is no local server to delete files. */
  onDelete?: (entry: StudyEntry) => Promise<void>;
  deleting: boolean;
}

/**
 * Page of the open study. What only matters while it is on screen is kept here: the list to change
 * studies and the menu of the score. The rest comes in `tools`, which outlive the page.
 */
export const PracticePage: React.FC<PracticePageProps> = ({
  entry,
  siblings,
  studies,
  planStrip,
  tools,
  playback,
  display,
  progress,
  favorite,
  onToggleFavorite,
  chatOpen,
  onToggleChat,
  onUpdate,
  onExportPdf,
  onDelete,
  deleting,
}) => {
  const { document, measures, assessment, isAssessing, review, isReviewing, parts, canEdit } = tools;
  const studyId = entry?.id ?? null;
  const position = siblings.findIndex(({ id }) => id === studyId);

  const [drawerOpen, setDrawerOpen] = useState(false);
  const closeDrawer = useCallback(() => setDrawerOpen(false), []);
  useEffect(closeDrawer, [closeDrawer, studyId]);

  const mainRef = useRef<HTMLElement | null>(null);
  usePinnedPanels(mainRef, true);
  usePlayerShortcuts({ playback, assessment: isAssessing ? assessment : undefined });

  const notes = reviewActions(document, review, measures, playback.store);
  const partTools = partActions(document, parts, measures, review, isReviewing, tools.openReview);
  const menu = useScoreMenu(document, isReviewing ? review : null, studyId ?? '');

  const showsParts =
    document !== null &&
    (parts.all.length > 0 ||
      (canEdit &&
        (partTools.target.range !== null || document.measures.length >= LONG_ENOUGH_FOR_PARTS)));
  const { loop } = playback;
  const isLocked = assessment.locksTempo || assessment.isBusy;

  return (
    <>
      <main className="workspace-main" ref={mainRef}>
        {entry ? (
          <>
            {planStrip}
            <StudyHeader
              key={entry.id}
              entry={entry}
              previous={siblings[position - 1] ?? null}
              next={siblings[position + 1] ?? null}
              progress={progress}
              favorite={favorite}
              onToggleFavorite={() => onToggleFavorite(entry.id)}
              details={
                document && (
                  <>
                    {isSong(entry) && canEdit && (
                      <SongInfo song={entry} document={document} onUpdate={onUpdate} />
                    )}
                    {entry.validation.warnings.length > 0 && (
                      <StudyWarnings
                        warnings={entry.validation.warnings}
                        onGoToMeasure={scrollToMeasure}
                      />
                    )}
                  </>
                )
              }
              view={document && <DisplayMenu document={document} display={display} />}
              onOpenList={() => setDrawerOpen(true)}
              chatOpen={chatOpen}
              onToggleChat={onToggleChat}
              reviewOpen={isReviewing}
              onToggleReview={tools.canReview ? tools.toggleReview : undefined}
              assessmentOpen={isAssessing}
              onToggleAssessment={tools.canAssess ? tools.toggleAssessment : undefined}
              onExportPdf={document ? () => onExportPdf(document) : undefined}
              onDelete={onDelete && (() => onDelete(entry))}
              deleting={deleting}
            />
            <DiagnosticsPanel filename={entry.relativePath} errors={entry.validation.errors} />
            {isReviewing && document && (
              <NoteReviewPanel
                document={document}
                review={review}
                onGoTo={notes.goTo}
                onListen={notes.listen}
                scope={
                  parts.scope
                    ? { name: parts.scope.name, onLeave: () => parts.setScope(null) }
                    : undefined
                }
                onClose={tools.closeReview}
              />
            )}
            {isAssessing && document && (
              <AssessmentPanel
                document={document}
                assessment={assessment}
                range={
                  loop.enabled
                    ? { start: loop.startMeasure, end: loop.endMeasure }
                    : { start: 0, end: document.measures.length - 1 }
                }
                onGoToMeasure={scrollToMeasure}
                onClose={tools.closeAssessment}
              />
            )}
            {document && (
              <StudyViews
                document={document}
                playback={playback}
                measures={measures}
                display={display}
                onMenu={menu.open}
                locked={isLocked}
                review={
                  isReviewing
                    ? {
                        selected: review.spans,
                        onSelect: notes.pick,
                        step: review.step,
                        onMove: (starts, ticks) => void review.move(starts, ticks),
                      }
                    : undefined
                }
                verdicts={isAssessing ? assessment.verdicts : undefined}
                scoreFirst
              >
                {showsParts && (
                  <PartsBar
                    key={entry.id}
                    document={document}
                    parts={parts.all}
                    playback={playback.store}
                    loop={measures.repeated}
                    locked={assessment.locksTempo}
                    onPick={partTools.pick}
                    onPlayFrom={measures.playFrom}
                    editing={
                      canEdit
                        ? {
                            ...partTools.target,
                            busy: review.busy || assessment.isBusy,
                            // The panel of the review shows these two when it is open
                            error: isReviewing ? null : review.error,
                            onUndo:
                              isReviewing || !review.undo ? undefined : () => void review.undo?.(),
                            onMark: partTools.mark,
                            notes: tools.canReview
                              ? {
                                  reviewed: parts.scope,
                                  onReview: partTools.review,
                                  onSelect: partTools.select,
                                  onApply: partTools.apply,
                                  onCopy: parts.copy,
                                  copied: parts.copied && {
                                    part: parts.copied,
                                    target: partTools.pasteHere,
                                    placeAt: (start) => partTools.pasteAt(start)!,
                                    onPaste: (start) => void partTools.paste(start),
                                    onClear: () => parts.copy(null),
                                  },
                                }
                              : undefined,
                          }
                        : undefined
                    }
                  />
                )}
              </StudyViews>
            )}
          </>
        ) : (
          <p className="empty-note">
            Nenhum estudo ainda. Adicione arquivos <code>.epart.yaml</code> na pasta{' '}
            <code>data/studies/</code> para começar a praticar.
          </p>
        )}
      </main>

      {drawerOpen && (
        <StudyDrawer studies={studies} selectedId={studyId} onClose={closeDrawer} />
      )}

      {menu.place && document && (
        <ScoreMenu
          key={`${menu.place.x},${menu.place.y}`}
          document={document}
          place={menu.place}
          byKeyboard={menu.place.byKeyboard}
          review={isReviewing ? { notes: review, onListen: notes.listen } : undefined}
          loop={measures.repeated}
          locked={isLocked}
          parts={{
            all: parts.all,
            markable: canEdit ? partTools.target.range : null,
            onMark: partTools.mark,
            part: (tools.canReview && partAt(parts.all, menu.place.measure)) || null,
            onCopy: parts.copy,
            paste:
              parts.copied && tools.canReview
                ? { name: parts.copied.name, ...partTools.pasteAt(menu.place.measure)! }
                : null,
            onPaste: (start) => void partTools.paste(start),
          }}
          onPlayFrom={measures.playFrom}
          onToggleLoop={(index) => measures.toggleRepeat({ start: index, end: index })}
          onClose={menu.close}
        />
      )}
    </>
  );
};
