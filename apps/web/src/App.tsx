import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  measureTicks,
  noteAt,
  readNoteLine,
  type EpartDocument,
} from '@epart/core';
import { canAssess } from './assessment/score-notes';
import { AssessmentPanel } from './components/AssessmentPanel';
import { DiagnosticsPanel } from './components/DiagnosticsPanel';
import { EarPage } from './components/ear/EarPage';
import { LibraryPage } from './components/LibraryPage';
import { LiveLabPage } from './components/LiveLabPage';
import { NoteReviewPanel } from './components/NoteReviewPanel';
import { PartsBar } from './components/PartsBar';
import { PrintSheet, type PrintJob } from './components/PrintSheet';
import { PracticeLogger } from './components/PracticeLogger';
import { ProgressPage } from './components/ProgressPage';
import { RecordingForm } from './components/RecordingForm';
import { RepertoirePage } from './components/RepertoirePage';
import { ScoreMenu } from './components/ScoreMenu';
import type { NotePick } from './components/ScoreView';
import { SongInfo } from './components/SongInfo';
import { StudyChat } from './components/StudyChat';
import { StudyDrawer } from './components/StudyDrawer';
import { StudyGenerator } from './components/StudyGenerator';
import { StudyHeader } from './components/StudyHeader';
import { StudyViews } from './components/StudyViews';
import { ChangeToast, TopBar, UndoToast } from './components/TopBar';
import { TransportBar } from './components/TransportBar';
import { useAiEffort } from './hooks/useAiEffort';
import { useAssessment } from './hooks/useAssessment';
import { useLabRestart, useLiveLab } from './hooks/useLiveLab';
import { useNoteReview } from './hooks/useNoteReview';
import { useParts } from './hooks/useParts';
import { usePinnedPanels } from './hooks/usePinnedPanels';
import { usePlayback } from './hooks/usePlayback';
import { usePlayerShortcuts } from './hooks/usePlayerShortcuts';
import { usePractice } from './hooks/usePractice';
import { useProgress } from './hooks/useProgress';
import { useRoute } from './hooks/useRoute';
import { useScaffolding } from './hooks/useScaffolding';
import { useScoreMenu } from './hooks/useScoreMenu';
import { useStudies, type DeletedStudy } from './hooks/useStudies';
import { uniqueTitle } from './live-lab';
import { measureActions, scrollToMeasure } from './measure-actions';
import { partActions } from './part-actions';
import { partAt } from './parts';
import { shortcutLabels } from './player-shortcuts';
import { favoriteIds, toggleFavorite } from './practice-data';
import { practiceStore } from './practice-store';
import { isSong } from './repertoire';
import { REVIEW_SHORTCUTS } from './review-shortcuts';
import type { StudyEntry } from './types/studies';

const LAST_STUDY_STORAGE_KEY = 'epart-last-study-v1';

function loadLastStudyId(): string | null {
  try {
    return window.localStorage.getItem(LAST_STUDY_STORAGE_KEY);
  } catch {
    return null;
  }
}

export function App() {
  const {
    studies,
    updatedAt,
    lastChangeLabel,
    refresh,
    saveStudy,
    updateStudy,
    deleteStudy,
    deletedStudy,
    dismissDeleted,
    restoreStudy,
  } = useStudies();
  const [route, navigate] = useRoute();
  const [lastStudyId, setLastStudyId] = useState(loadLastStudyId);
  const lab = useLiveLab();
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [chatOpen, setChatOpen] = useState(false);
  const [reviewOpen, setReviewOpen] = useState(false);
  const [assessmentOpen, setAssessmentOpen] = useState(false);
  const [scaffolding, toggleScaffolding] = useScaffolding();
  const [aiEffort, setAiEffort] = useAiEffort();
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const [printJob, setPrintJob] = useState<PrintJob | null>(null);
  const practice = usePractice();
  const favorites = useMemo(() => favoriteIds(practice), [practice]);
  /** Study to go back to if its deletion is undone. */
  const reopenIdRef = useRef<string | null>(null);
  const hasLocalServer = import.meta.env.DEV;
  const closeDrawer = useCallback(() => setDrawerOpen(false), []);
  const closePrint = useCallback(() => setPrintJob(null), []);

  const isLabMode = route.page === 'live-lab';
  const isLibrary = route.page === 'library';
  const hasPlayer = isLabMode || route.page === 'practice';
  const isRepertoire = route.page === 'repertoire';
  const pageRef = useRef(route.page);
  pageRef.current = route.page;

  // The address names the study; other pages, and addresses that lead nowhere, keep the last one
  const indexOfStudy = (id: string | null) => studies.findIndex((s) => s.id === id);
  const routeIndex = route.page === 'practice' ? indexOfStudy(route.studyId) : -1;
  const selectedIndex = routeIndex >= 0 ? routeIndex : Math.max(0, indexOfStudy(lastStudyId));
  const selectedEntry: StudyEntry | null = studies[selectedIndex] ?? null;
  const selectedId = selectedEntry?.id ?? null;
  const songs = useMemo(() => studies.filter(isSong), [studies]);
  const ownStudies = useMemo(() => studies.filter((entry) => !isSong(entry)), [studies]);
  const selectedIsSong = selectedEntry !== null && isSong(selectedEntry);
  /** The list the open study belongs to, to go through with the arrows. */
  const siblings = selectedIsSong ? songs : ownStudies;
  const siblingIndex = siblings.findIndex((s) => s.id === selectedId);

  // Fixes addresses with no study, or with one that is gone
  useEffect(() => {
    if (route.page === 'practice' && selectedId && route.studyId !== selectedId) {
      navigate({ page: 'practice', studyId: selectedId }, { replace: true });
    }
  }, [route, selectedId, navigate]);

  useEffect(() => {
    if (route.page !== 'practice' || !selectedId) return;
    setLastStudyId(selectedId);
    try {
      window.localStorage.setItem(LAST_STUDY_STORAGE_KEY, selectedId);
    } catch {
      // ignore storage errors
    }
  }, [route.page, selectedId]);

  useEffect(() => {
    setDrawerOpen(false);
    setFileError(null);
  }, [route.page, selectedId]);

  const activeDocument = isLabMode
    ? lab.document
    : selectedEntry?.validation.valid
      ? selectedEntry.validation.document ?? null
      : null;

  const activeStudyKey = isLabMode ? '__live_lab__' : (selectedEntry?.id ?? '');

  const playback = usePlayback(activeDocument, activeStudyKey, {
    onLoopWrap: () => {
      if (isLabMode) lab.advance();
    },
    // Changes to a song, or to a note under review, are heard without stopping the music
    preservePlaybackOnDocChange: isLabMode
      ? !lab.restartsRef.current
      : reviewOpen || selectedIsSong,
    rememberSettings: !isLabMode,
  });
  const isPlaying = playback.status === 'playing';
  /** For event handlers: how it is when they run, not when the page was drawn. */
  const isPlayingNow = () => playback.store.get().status === 'playing';
  const progress = useProgress();

  const isAssessable = useMemo(
    () => route.page === 'practice' && activeDocument !== null && canAssess(activeDocument),
    [route.page, activeDocument],
  );
  const isAssessing = isAssessable && assessmentOpen;
  const assessment = useAssessment(selectedId, activeDocument, playback, isAssessing);

  // Without a transport bar to stop it, nothing may keep sounding
  const { pause } = playback;
  useEffect(() => {
    if (!hasPlayer) pause();
  }, [hasPlayer, pause]);

  useLabRestart(lab, playback.play);

  /** Two studies with the same title would be hard to tell apart. */
  const saveAs = (name: string, write: (title: string) => string) => {
    const title = uniqueTitle(
      name,
      studies.map((s) => s.validation.document?.title ?? ''),
    );
    return saveStudy(title, write(title));
  };

  const handleDeleteStudy = useCallback(
    async (entry: StudyEntry) => {
      setDeletingId(entry.id);
      setFileError(null);

      const isDeletingCurrent = !isLabMode && selectedId === entry.id;
      let nextSelectedId: string | null = null;
      if (isDeletingCurrent) {
        playback.stop();
        const neighbour = siblings[siblingIndex + 1] ?? siblings[siblingIndex - 1];
        nextSelectedId = (neighbour ?? studies.find((s) => s.id !== entry.id))?.id ?? null;
      }

      const res = await deleteStudy(entry);
      setDeletingId(null);

      if (!res.ok) {
        setFileError(res.error);
        return;
      }
      reopenIdRef.current = isDeletingCurrent && route.page === 'practice' ? entry.id : null;

      if (nextSelectedId) {
        setLastStudyId(nextSelectedId);
        if (route.page === 'practice') {
          navigate({ page: 'practice', studyId: nextSelectedId }, { replace: true });
        }
      }
    },
    [deleteStudy, isLabMode, navigate, playback, route.page, selectedId, siblingIndex, siblings, studies],
  );

  const handleUndoDelete = async (deleted: DeletedStudy) => {
    setFileError(null);
    const res = await restoreStudy(deleted);
    if (!res.ok) setFileError(res.error);
    else if (reopenIdRef.current === deleted.id && route.page === 'practice') {
      navigate({ page: 'practice', studyId: deleted.id }, { replace: true });
    }
  };

  const handleExportPdf = (document: EpartDocument) => {
    // The print dialog freezes the page, and the music with it
    pause();
    setPrintJob({ id: Date.now(), document, scaffolding });
  };

  const handleToggleFavorite = (studyId: string) =>
    practiceStore().change((data) => toggleFavorite(data, studyId, Date.now()));

  usePlayerShortcuts(
    route.page === 'practice'
      ? { playback, assessment: isAssessing ? assessment : undefined }
      : null,
  );

  const measures = measureActions(activeDocument, playback, assessment.locksTempo);

  const parts = useParts(isLabMode ? null : activeDocument, selectedId, reviewOpen);
  const review = useNoteReview(
    selectedEntry,
    isLabMode ? null : activeDocument,
    updateStudy,
    parts.scope,
  );
  const canReview =
    hasLocalServer &&
    route.page === 'practice' &&
    activeDocument !== null &&
    activeDocument.instrumentProfile.strings.length > 0 &&
    activeDocument.measures.some((m) => m.events.length > 0);
  const isReviewing = canReview && reviewOpen;

  // One at a time: both want the clicks and the colors of the score
  const toggleReview = () => {
    setReviewOpen(!reviewOpen);
    setAssessmentOpen(false);
  };
  const toggleAssessment = () => {
    setAssessmentOpen(!assessmentOpen);
    setReviewOpen(false);
    if (!assessmentOpen) assessment.open();
  };

  const pickNote = (tick: number, pick: NotePick) => {
    if (!activeDocument) return;
    if (pick === 'toggle') return review.toggle(tick);
    if (pick === 'range') return review.selectTo(tick);
    review.select(tick);
    // The click may fall on the end of a tied note
    measures.seekTick(noteAt(readNoteLine(activeDocument), tick)?.start ?? tick);
  };

  // An edit may move the note, and confirming it goes on to the next one
  const reviewedStart = isReviewing ? review.spans[0]?.start : undefined;
  useEffect(() => {
    if (reviewedStart !== undefined && !isPlaying) measures.seekTick(reviewedStart);
    // Not when the music stops, which would bring it back to the note
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reviewedStart]);

  const goToNote = (tick: number) => {
    if (!activeDocument) return;
    review.select(tick);
    const index = Math.floor(tick / measureTicks(activeDocument.time));
    if (!isPlayingNow()) measures.seekTick(tick);
    scrollToMeasure(index);
  };

  const listenToNote = () => {
    const { spans } = review;
    if (!activeDocument || spans.length === 0) return;
    const size = measureTicks(activeDocument.time);
    const start = Math.floor(Math.min(...spans.map((s) => s.start)) / size);
    const end = Math.floor((Math.max(...spans.map((s) => s.start + s.length)) - 1) / size);
    measures.listen({ start, end });
  };

  const openReview = () => {
    setReviewOpen(true);
    setAssessmentOpen(false);
  };
  const partTools =
    activeDocument && partActions(activeDocument, parts, measures, review, isReviewing, openReview);
  const canMarkParts = hasLocalServer && !isLabMode;
  // In a short study there is no use for parts until a stretch is chosen
  const showsParts =
    !isLabMode &&
    activeDocument !== null &&
    (parts.all.length > 0 ||
      (canMarkParts && (partTools?.target.range || activeDocument.measures.length >= 8)));

  const practiceRef = useRef<HTMLElement | null>(null);
  usePinnedPanels(practiceRef, route.page === 'practice');

  const menu = useScoreMenu(
    activeDocument,
    isReviewing ? review : null,
    `${route.page}/${selectedId}`,
  );

  const practiceViews = activeDocument && partTools && (
    <StudyViews
      document={activeDocument}
      playback={playback}
      measures={measures}
      scaffolding={scaffolding}
      onMenu={menu.open}
      review={
        isReviewing
          ? {
              selected: review.spans,
              onSelect: pickNote,
              step: review.step,
              onMove: (starts, ticks) => void review.move(starts, ticks),
            }
          : undefined
      }
      verdicts={isAssessing ? assessment.verdicts : undefined}
    >
      {showsParts && (
        <PartsBar
          key={selectedId}
          document={activeDocument}
          parts={parts.all}
          playback={playback.store}
          loop={measures.repeated}
          locked={assessment.locksTempo}
          onPick={partTools.pick}
          onPlayFrom={measures.playFrom}
          editing={
            canMarkParts
              ? {
                  ...partTools.target,
                  busy: review.busy || assessment.isBusy,
                  // The panel of the review shows these two when it is open
                  error: isReviewing ? null : review.error,
                  onUndo: isReviewing || !review.undo ? undefined : () => void review.undo?.(),
                  onMark: partTools.mark,
                  notes: canReview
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
  );

  return (
    <div className={`studio-shell${isPlaying ? ' is-playing' : ''}`}>
      <PracticeLogger
        studyId={isLabMode ? null : selectedId}
        measureCount={activeDocument?.measures.length ?? 0}
        playback={playback.store}
      />
      <TopBar
        page={route.page}
        studyId={selectedId}
        instrument={hasPlayer ? (activeDocument?.instrumentProfile ?? null) : null}
        scaffolding={scaffolding}
        onToggleScaffolding={toggleScaffolding}
      />
      <div className="toast-region" role="status">
        {deletedStudy ? (
          <UndoToast
            deleted={deletedStudy}
            onUndo={() => void handleUndoDelete(deletedStudy)}
            onExpire={dismissDeleted}
          />
        ) : (
          <ChangeToast label={lastChangeLabel} updatedAt={updatedAt} />
        )}
      </div>

      <div className="studio-body">
        {fileError && (
          <div className="status-banner is-error" role="alert">
            <span>{fileError}</span>
            <button type="button" className="btn" onClick={() => setFileError(null)}>
              Fechar
            </button>
          </div>
        )}

        <div className="studio-page">
          {/* Stays mounted, to keep its filters and a study the AI may still be writing */}
          <LibraryPage
            active={isLibrary}
            studies={ownStudies}
            selectedId={selectedId}
            progress={progress}
            favorites={favorites}
            onToggleFavorite={handleToggleFavorite}
            onDelete={hasLocalServer ? handleDeleteStudy : undefined}
            deletingId={deletingId}
            generator={
              hasLocalServer && (
                <StudyGenerator
                  effort={aiEffort}
                  onEffortChange={setAiEffort}
                  onSave={(title, yaml) => saveAs(title, () => yaml)}
                  onCreated={(filename) => {
                    // Never pull the player out of what they moved on to
                    if (pageRef.current !== 'library') return;
                    navigate({
                      page: 'practice',
                      studyId: filename.replace(/\.epart\.yaml$/i, ''),
                    });
                  }}
                />
              )
            }
          />

          {/* Stays mounted too, for the transcription that may be under way */}
          <RepertoirePage
            active={isRepertoire}
            songs={songs}
            selectedId={selectedId}
            progress={progress}
            recorder={
              hasLocalServer && (
                <RecordingForm
                  onCreated={async (songId) => {
                    await refresh();
                    if (pageRef.current !== 'repertoire') return;
                    setReviewOpen(true);
                    navigate({ page: 'practice', studyId: songId });
                  }}
                />
              )
            }
          />

          {isLabMode && (
            <LiveLabPage
              lab={lab}
              playback={playback}
              scaffolding={scaffolding}
              onSave={hasLocalServer ? saveAs : undefined}
            />
          )}

          {route.page === 'ear' && <EarPage />}

          {route.page === 'progress' && (
            <ProgressPage
              studies={studies}
              sessions={practice.sessions}
              takes={practice.takes}
              progress={progress}
            />
          )}

          {route.page === 'practice' && (
            <main className="workspace-main" ref={practiceRef}>
              {selectedEntry ? (
                <>
                  <StudyHeader
                    key={selectedEntry.id}
                    entry={selectedEntry}
                    previous={siblings[siblingIndex - 1] ?? null}
                    next={siblings[siblingIndex + 1] ?? null}
                    progress={progress[selectedEntry.id]}
                    favorite={favorites.includes(selectedEntry.id)}
                    onToggleFavorite={() => handleToggleFavorite(selectedEntry.id)}
                    onOpenList={() => setDrawerOpen(true)}
                    chatOpen={chatOpen}
                    onToggleChat={hasLocalServer ? () => setChatOpen((v) => !v) : undefined}
                    reviewOpen={isReviewing}
                    onToggleReview={canReview ? toggleReview : undefined}
                    assessmentOpen={isAssessing}
                    onToggleAssessment={isAssessable ? toggleAssessment : undefined}
                    onExportPdf={activeDocument ? () => handleExportPdf(activeDocument) : undefined}
                    onDelete={hasLocalServer ? () => handleDeleteStudy(selectedEntry) : undefined}
                    deleting={deletingId === selectedEntry.id}
                  />
                  <DiagnosticsPanel
                    filename={selectedEntry.relativePath}
                    errors={selectedEntry.validation.errors}
                    warnings={selectedEntry.validation.warnings}
                  />
                  {selectedIsSong && activeDocument && hasLocalServer && (
                    <SongInfo
                      key={`info-${selectedEntry.id}`}
                      song={selectedEntry}
                      document={activeDocument}
                      onUpdate={updateStudy}
                    />
                  )}
                  {isReviewing && (
                    <NoteReviewPanel
                      document={activeDocument}
                      review={review}
                      onGoTo={goToNote}
                      onListen={listenToNote}
                      scope={
                        parts.scope
                          ? { name: parts.scope.name, onLeave: () => parts.setScope(null) }
                          : undefined
                      }
                      onClose={() => setReviewOpen(false)}
                    />
                  )}
                  {isAssessing && activeDocument && (
                    <AssessmentPanel
                      document={activeDocument}
                      assessment={assessment}
                      range={
                        playback.loop.enabled
                          ? { start: playback.loop.startMeasure, end: playback.loop.endMeasure }
                          : { start: 0, end: activeDocument.measures.length - 1 }
                      }
                      onGoToMeasure={scrollToMeasure}
                      onClose={() => setAssessmentOpen(false)}
                    />
                  )}
                  {practiceViews}
                </>
              ) : (
                <p className="empty-note">
                  Nenhum estudo ainda. Adicione arquivos <code>.epart.yaml</code> na pasta{' '}
                  <code>data/studies/</code> para começar a praticar.
                </p>
              )}
            </main>
          )}

          {hasLocalServer && selectedEntry && (
            <StudyChat
              open={chatOpen && route.page === 'practice'}
              onClose={() => setChatOpen(false)}
              entry={selectedEntry}
              selection={measures.repeated}
              effort={aiEffort}
              onEffortChange={setAiEffort}
              onUpdate={updateStudy}
            />
          )}
        </div>

        {drawerOpen && (
          <StudyDrawer studies={siblings} selectedId={selectedId} onClose={closeDrawer} />
        )}
      </div>

      {hasPlayer && (
        <TransportBar
          document={activeDocument}
          playback={playback.store}
          bpm={playback.bpm}
          onBpmChange={playback.setBpm}
          timeScale={playback.timeScale}
          onTimeScaleChange={playback.setTimeScale}
          countIn={playback.countIn}
          onCountInChange={playback.setCountIn}
          rhythmMode={playback.rhythmMode}
          onRhythmModeChange={playback.setRhythmMode}
          loop={playback.loop}
          onLoopChange={playback.setLoop}
          ramp={playback.ramp}
          onRampChange={playback.setRamp}
          mixer={playback.mixer}
          onMixerChange={playback.setMixer}
          onMixerReset={playback.resetMixer}
          onPlay={() => playback.play()}
          onPause={() => playback.pause()}
          onStop={() => playback.stop()}
          tempoLocked={assessment.locksTempo}
          playLocked={assessment.isBusy}
          shortcuts={
            isReviewing
              ? [...shortcutLabels(), ...REVIEW_SHORTCUTS]
              : shortcutLabels(isLabMode ? 'live-lab' : isAssessing ? 'assessment' : undefined)
          }
        />
      )}

      {!isLabMode && menu.place && activeDocument && partTools && (
        <ScoreMenu
          key={`${menu.place.x},${menu.place.y}`}
          document={activeDocument}
          place={menu.place}
          byKeyboard={menu.place.byKeyboard}
          review={isReviewing ? { notes: review, onListen: listenToNote } : undefined}
          loop={measures.repeated}
          locked={assessment.locksTempo || assessment.isBusy}
          parts={{
            all: parts.all,
            markable: canMarkParts ? partTools.target.range : null,
            onMark: partTools.mark,
            part: (canReview && partAt(parts.all, menu.place.measure)) || null,
            onCopy: parts.copy,
            paste:
              parts.copied && canReview
                ? { name: parts.copied.name, ...partTools.pasteAt(menu.place.measure)! }
                : null,
            onPaste: (start) => void partTools.paste(start),
          }}
          onPlayFrom={measures.playFrom}
          onToggleLoop={(index) => measures.toggleRepeat({ start: index, end: index })}
          onClose={menu.close}
        />
      )}

      {printJob && <PrintSheet key={printJob.id} job={printJob} onDone={closePrint} />}
    </div>
  );
}
export default App;
