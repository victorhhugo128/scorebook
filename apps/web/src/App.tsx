import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { EpartDocument } from '@epart/core';
import { EarPage } from './components/ear/EarPage';
import { LibraryPage } from './components/LibraryPage';
import { LiveLabPage } from './components/LiveLabPage';
import { PlanStrip } from './components/PlanStrip';
import { PracticePage } from './components/PracticePage';
import { PrintSheet, type PrintJob } from './components/PrintSheet';
import { PracticeLogger } from './components/PracticeLogger';
import { ProgressPage } from './components/ProgressPage';
import { RecordingForm } from './components/RecordingForm';
import { RepertoirePage } from './components/RepertoirePage';
import { StudyChat } from './components/StudyChat';
import { StudyGenerator } from './components/StudyGenerator';
import { StudyNotFound } from './components/StudyNotFound';
import { TodayPage } from './components/TodayPage';
import { ChangeToast, TopBar, UndoToast } from './components/TopBar';
import { TransportBar } from './components/TransportBar';
import { useAiEffort } from './hooks/useAiEffort';
import { useChordComparison } from './hooks/useChordComparison';
import { useLabRestart, useLiveLab } from './hooks/useLiveLab';
import { usePlayback } from './hooks/usePlayback';
import { usePractice } from './hooks/usePractice';
import { useProgress } from './hooks/useProgress';
import { useRoute } from './hooks/useRoute';
import { useDisplay } from './hooks/useDisplay';
import { useStudies, type DeletedStudy } from './hooks/useStudies';
import { useStretch } from './hooks/useStretch';
import { useStudyTools } from './hooks/useStudyTools';
import type { PlanItem } from './day-plan';
import { studyTitle } from './library';
import { uniqueTitle } from './live-lab';
import { shortcutLabels } from './player-shortcuts';
import { clearChoices, favoriteIds, toggleFavorite } from './practice-data';
import { practiceStore } from './practice-store';
import { isSong } from './repertoire';
import { REVIEW_SHORTCUTS } from './review-shortcuts';
import { PAGE_NAMES } from './routes';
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
  const [chatOpen, setChatOpen] = useState(false);
  const [reviewOpen, setReviewOpen] = useState(false);
  const display = useDisplay();
  const [aiEffort, setAiEffort] = useAiEffort();
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const [songNotice, setSongNotice] = useState<string | null>(null);
  const [printJob, setPrintJob] = useState<PrintJob | null>(null);
  /** The study opened from the plan of the day, until another one is. */
  const [plannedId, setPlannedId] = useState<string | null>(null);
  const practice = usePractice();
  const favorites = useMemo(() => favoriteIds(practice), [practice]);
  /** Study to go back to if its deletion is undone. */
  const reopenIdRef = useRef<string | null>(null);
  const hasLocalServer = import.meta.env.DEV;
  const closePrint = useCallback(() => setPrintJob(null), []);

  const isLabMode = route.page === 'live-lab';
  const isLibrary = route.page === 'library';
  const isRepertoire = route.page === 'repertoire';
  const pageRef = useRef(route.page);
  pageRef.current = route.page;

  // The address names the study; other pages, and addresses that lead nowhere, keep the last one
  const namedId = route.page === 'practice' ? route.studyId : null;
  const indexOfStudy = (id: string | null) => studies.findIndex((s) => s.id === id);
  const routeIndex = namedId === null ? -1 : indexOfStudy(namedId);
  const selectedIndex = routeIndex >= 0 ? routeIndex : Math.max(0, indexOfStudy(lastStudyId));
  const selectedEntry: StudyEntry | null = studies[selectedIndex] ?? null;
  const selectedId = selectedEntry?.id ?? null;
  const songs = useMemo(() => studies.filter(isSong), [studies]);
  const ownStudies = useMemo(() => studies.filter((entry) => !isSong(entry)), [studies]);
  const selectedIsSong = selectedEntry !== null && isSong(selectedEntry);
  /** The list the open study belongs to, to go through with the arrows. */
  const siblings = selectedIsSong ? songs : ownStudies;
  const siblingIndex = siblings.findIndex((s) => s.id === selectedId);
  /** One being deleted gives way to the next by itself. */
  const isMissing =
    namedId !== null && routeIndex < 0 && studies.length > 0 && namedId !== deletingId;
  const isPractice = route.page === 'practice' && !isMissing;
  const hasPlayer = isLabMode || isPractice;

  useEffect(() => {
    if (route.page === 'practice' && selectedId && route.studyId === null) {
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

  useEffect(() => setFileError(null), [route.page, selectedId]);

  const pageName = isMissing
    ? 'Não encontrado'
    : isPractice && selectedEntry
      ? studyTitle(selectedEntry)
      : PAGE_NAMES[route.page];
  useEffect(() => {
    document.title = `${pageName} · e-partitura`;
  }, [pageName]);

  useEffect(() => {
    setPlannedId((planned) => (planned === selectedId ? planned : null));
  }, [selectedId]);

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
    onSettingsChange: isLabMode ? lab.noteSettings : undefined,
  });
  const isPlaying = playback.status === 'playing';
  const progress = useProgress();

  const tools = useStudyTools({
    entry: selectedEntry,
    document: isLabMode ? null : activeDocument,
    playback,
    onScreen: isPractice,
    canEdit: hasLocalServer,
    onUpdate: updateStudy,
    reviewOpen,
    onReviewOpenChange: setReviewOpen,
  });

  const setStretch = useStretch(isLabMode ? null : selectedId, activeDocument, playback);
  const openPlanItem = ({ studyId, range }: PlanItem) => {
    if (studyId === null) {
      navigate({ page: 'ear' });
      return;
    }
    setStretch(studyId, range ?? null);
    setPlannedId(studyId);
    navigate({ page: 'practice', studyId });
  };

  // Without a transport bar to stop it, nothing may keep sounding
  const { pause } = playback;
  useEffect(() => {
    if (!hasPlayer) pause();
  }, [hasPlayer, pause]);

  useLabRestart(lab, playback.play);
  useChordComparison(lab, playback, isLabMode);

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
    setPrintJob({ id: Date.now(), document, scaffolding: display.scaffolding });
  };

  const handleToggleFavorite = (studyId: string) =>
    practiceStore().change((data) => toggleFavorite(data, studyId, Date.now()));

  return (
    <div className={`studio-shell${isPlaying ? ' is-playing' : ''}`}>
      <PracticeLogger
        studyId={isLabMode ? null : selectedId}
        measureCount={activeDocument?.measures.length ?? 0}
        measureBeats={activeDocument?.time.quarterBeats ?? 4}
        playback={playback.store}
      />
      <TopBar page={route.page} studyId={selectedId} />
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
        {songNotice && (
          <div className="status-banner" role="alert">
            <span>{songNotice}</span>
            <button type="button" className="btn" onClick={() => setSongNotice(null)}>
              Fechar
            </button>
          </div>
        )}

        <div className="studio-page">
          {route.page === 'today' && <TodayPage studies={studies} onOpen={openPlanItem} />}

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
            favorites={favorites}
            onToggleFavorite={handleToggleFavorite}
            onDelete={hasLocalServer ? handleDeleteStudy : undefined}
            deletingId={deletingId}
            recorder={
              hasLocalServer && (
                <RecordingForm
                  onCreated={async (songId, notice) => {
                    setSongNotice(notice);
                    practiceStore().change((data) => clearChoices(data, songId, Date.now()));
                    await refresh();
                    if (pageRef.current !== 'repertoire') return;
                    tools.openReview();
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
              display={display}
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

          {isMissing && <StudyNotFound studyId={namedId} />}

          {isPractice && (
            <PracticePage
              entry={selectedEntry}
              siblings={siblings}
              studies={studies}
              planStrip={
                plannedId !== null &&
                plannedId === selectedId && (
                  <PlanStrip
                    studies={studies}
                    studyId={plannedId}
                    onOpen={openPlanItem}
                    onClose={() => setPlannedId(null)}
                  />
                )
              }
              tools={tools}
              playback={playback}
              display={display}
              progress={selectedId === null ? undefined : progress[selectedId]}
              favorite={selectedId !== null && favorites.includes(selectedId)}
              onToggleFavorite={handleToggleFavorite}
              chatOpen={chatOpen}
              onToggleChat={hasLocalServer ? () => setChatOpen((v) => !v) : undefined}
              onUpdate={updateStudy}
              onExportPdf={handleExportPdf}
              onDelete={hasLocalServer ? handleDeleteStudy : undefined}
              deleting={deletingId !== null && deletingId === selectedId}
            />
          )}

          {hasLocalServer && selectedEntry && (
            <StudyChat
              open={chatOpen && isPractice}
              onClose={() => setChatOpen(false)}
              entry={selectedEntry}
              selection={tools.measures.repeated}
              effort={aiEffort}
              onEffortChange={setAiEffort}
              onUpdate={updateStudy}
            />
          )}
        </div>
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
          tempoLocked={tools.assessment.locksTempo}
          playLocked={tools.assessment.isBusy}
          shortcuts={
            tools.isReviewing
              ? [...shortcutLabels(), ...REVIEW_SHORTCUTS]
              : shortcutLabels(isLabMode ? 'live-lab' : tools.isAssessing ? 'assessment' : undefined)
          }
        />
      )}

      {printJob && <PrintSheet key={printJob.id} job={printJob} onDone={closePrint} />}
    </div>
  );
}
export default App;
