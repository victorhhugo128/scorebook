import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { BACKING_STYLE_LIST } from '@epart/core';
import { DiagnosticsPanel } from './components/DiagnosticsPanel';
import { FretboardView } from './components/FretboardView';
import { KeyboardView } from './components/KeyboardView';
import { LiveLab } from './components/LiveLab';
import { ScoreView } from './components/ScoreView';
import { Sidebar } from './components/Sidebar';
import { StudyChat } from './components/StudyChat';
import { StudyGenerator } from './components/StudyGenerator';
import { TopBar } from './components/TopBar';
import { TransportBar } from './components/TransportBar';
import { useAiEffort } from './hooks/useAiEffort';
import { usePlayback } from './hooks/usePlayback';
import { useStudies } from './hooks/useStudies';
import {
  advanceOnLoop,
  buildLabDocument,
  createInitialLiveLabState,
  enterProgression,
  rollProgression,
  submitProgression,
  uniqueTitle,
} from './live-lab';
import type { ScaffoldingSettings, StudyEntry } from './types/studies';

const SCAFFOLDING_STORAGE_KEY = 'epart-scaffolding-v1';

const DEFAULT_SCAFFOLDING: ScaffoldingSettings = {
  showScore: true,
  showTab: true,
  showFretboard: true,
  showNoteNames: true,
  showDegrees: true,
  showFingering: true,
  showChordsAndTips: true,
  showHarmonicFunction: true,
};

function loadScaffolding(): ScaffoldingSettings {
  try {
    const raw = window.localStorage.getItem(SCAFFOLDING_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<ScaffoldingSettings>;
      return { ...DEFAULT_SCAFFOLDING, ...parsed };
    }
  } catch {
    // ignore storage errors
  }
  return DEFAULT_SCAFFOLDING;
}

const STYLE_LABELS: Record<string, string> = Object.fromEntries(
  BACKING_STYLE_LIST.map((s) => [s.id, s.label]),
);

const COMP_LABELS: Record<string, string> = {
  rhodes: 'Rhodes',
  acoustic_guitar: 'Violão',
  none: 'Sem harmonia',
};

export function App() {
  const { studies, lastChangeLabel, saveStudy, updateStudy, deleteStudy } = useStudies();
  const [selectedId, setSelectedId] = useState<string | null>(() => studies[0]?.id ?? null);
  const [workspaceMode, setWorkspaceMode] = useState<'library' | 'live-lab'>('library');
  const [lab, setLab] = useState(createInitialLiveLabState);
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [scaffolding, setScaffolding] = useState<ScaffoldingSettings>(loadScaffolding);
  const [aiEffort, setAiEffort] = useAiEffort();
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [confirmDeleteSelected, setConfirmDeleteSelected] = useState(false);
  const loopAnchorRef = useRef<number | null>(null);
  const labRestartRef = useRef<boolean>(false);
  const canDeleteStudies = import.meta.env.DEV;

  // Keep selectedId valid if files are added/removed via hot-reload
  useEffect(() => {
    if (studies.length === 0) {
      setSelectedId(null);
      return;
    }
    if (!selectedId || !studies.some((s) => s.id === selectedId)) {
      setSelectedId(studies[0].id);
    }
  }, [studies, selectedId]);

  useEffect(() => {
    try {
      window.localStorage.setItem(SCAFFOLDING_STORAGE_KEY, JSON.stringify(scaffolding));
    } catch {
      // ignore storage errors
    }
  }, [scaffolding]);

  const selectedEntry = useMemo(
    () => studies.find((s) => s.id === selectedId) ?? studies[0] ?? null,
    [studies, selectedId],
  );

  const isLabMode = workspaceMode === 'live-lab';

  // Toque Livre: the document only exists in memory
  const labDocument = useMemo(
    () => buildLabDocument(lab.current, lab.sound).validation.document ?? null,
    [lab.current, lab.sound],
  );

  const activeDocument = isLabMode
    ? labDocument
    : selectedEntry?.validation.valid
      ? selectedEntry.validation.document ?? null
      : null;

  const activeStudyKey = isLabMode ? '__live_lab__' : (selectedEntry?.id ?? '');

  const handleLoopWrap = () => {
    if (isLabMode) setLab(advanceOnLoop(lab));
  };

  const playback = usePlayback(activeDocument, activeStudyKey, {
    onLoopWrap: handleLoopWrap,
    preservePlaybackOnDocChange: isLabMode && !labRestartRef.current,
  });
  const isPlaying = playback.snapshot.status === 'playing';

  // "Entrar agora": must run after usePlayback has loaded the new document
  const { play } = playback;
  useEffect(() => {
    if (!labRestartRef.current) return;
    labRestartRef.current = false;
    play(0, { skipCountIn: true });
  }, [labDocument, play]);

  const handleLabGenerate = () => {
    const latest = lab.queued && !lab.queued.auto ? lab.queued.progression : lab.current;
    setLab(submitProgression(lab, rollProgression(lab, latest.text), isPlaying));
  };

  const handleLabEnterNow = () => {
    if (!lab.queued) return;
    labRestartRef.current = isPlaying;
    setLab(enterProgression(lab, lab.queued.progression));
  };

  // What is playing right now, including the live tempo, ready to be saved
  const labExport = (title: string) =>
    buildLabDocument(
      { ...lab.current, title },
      { ...lab.sound, tempo: playback.bpm },
      { countIn: playback.countIn, fills: playback.fillsEnabled },
    ).yaml;
  const labYaml = useMemo(
    () => (isLabMode ? labExport(lab.current.title) : ''),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [isLabMode, lab.current, lab.sound, playback.bpm, playback.countIn, playback.fillsEnabled],
  );

  const uniqueStudyTitle = (name: string) =>
    uniqueTitle(
      name,
      studies.map((s) => s.validation.document?.title ?? ''),
    );

  const handleLabSave = (name: string) => {
    const title = uniqueStudyTitle(name);
    return saveStudy(title, labExport(title));
  };

  const handleToggleLiveLab = useCallback(() => {
    loopAnchorRef.current = null;
    setConfirmDeleteSelected(false);
    setWorkspaceMode((mode) => (mode === 'live-lab' ? 'library' : 'live-lab'));
  }, []);

  useEffect(() => {
    setConfirmDeleteSelected(false);
  }, [selectedId, workspaceMode]);

  const handleDeleteStudy = useCallback(
    async (entry: StudyEntry) => {
      setDeletingId(entry.id);
      setDeleteError(null);

      const isDeletingCurrent = workspaceMode === 'library' && selectedEntry?.id === entry.id;
      let nextSelectedId: string | null | undefined;
      if (isDeletingCurrent) {
        playback.stop();
        loopAnchorRef.current = null;
        const idx = studies.findIndex((s) => s.id === entry.id);
        const remaining = studies.filter((s) => s.id !== entry.id);
        if (remaining.length === 0) {
          nextSelectedId = null;
        } else {
          const fallbackIdx = idx >= 0 ? Math.min(idx, remaining.length - 1) : 0;
          nextSelectedId = remaining[fallbackIdx].id;
        }
      }

      const res = await deleteStudy(entry);
      setDeletingId(null);

      if (!res.ok) {
        setDeleteError(res.error ?? 'Não foi possível deletar o estudo.');
        return;
      }

      setConfirmDeleteSelected(false);
      if (nextSelectedId !== undefined) {
        setSelectedId(nextSelectedId);
      }
    },
    [deleteStudy, workspaceMode, playback, selectedEntry?.id, studies],
  );

  // Hands-free practice keyboard shortcuts (Space, R, H, D, C, L, M, [, ], and G in Toque Livre)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          // Space already activates a focused button
          (target.tagName === 'BUTTON' && e.code === 'Space') ||
          target.isContentEditable)
      ) {
        return;
      }

      if (e.code === 'Space') {
        e.preventDefault();
        playback.togglePlayPause();
      } else if (isLabMode && !e.repeat && (e.key === 'g' || e.key === 'G')) {
        e.preventDefault();
        handleLabGenerate();
      } else if (e.key === 'r' || e.key === 'R') {
        e.preventDefault();
        playback.stop();
      } else if (e.key === 'h' || e.key === 'H') {
        e.preventDefault();
        playback.setTimeScale(playback.timeScale === 0.5 ? 1 : 0.5);
      } else if (e.key === 'd' || e.key === 'D') {
        e.preventDefault();
        playback.setTimeScale(playback.timeScale === 2 ? 1 : 2);
      } else if (e.key === 'c' || e.key === 'C') {
        e.preventDefault();
        playback.setCountIn(!playback.countIn);
      } else if (e.key === 'l' || e.key === 'L') {
        e.preventDefault();
        playback.setLoop({ ...playback.loop, enabled: !playback.loop.enabled });
      } else if (e.key === 'm' || e.key === 'M') {
        e.preventDefault();
        playback.setMixer({ ...playback.mixer, muteBass: !playback.mixer.muteBass });
      } else if (e.key === '[') {
        e.preventDefault();
        playback.setBpm(Math.max(25, playback.bpm - 5));
      } else if (e.key === ']') {
        e.preventDefault();
        playback.setBpm(Math.min(280, playback.bpm + 5));
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });

  const handleToggleScaffolding = useCallback((key: keyof ScaffoldingSettings) => {
    setScaffolding((prev) => ({ ...prev, [key]: !prev[key] }));
  }, []);

  const handleMeasureClick = useCallback(
    (measureIndex: number, shiftKey: boolean) => {
      if (!activeDocument) return;

      if (shiftKey && loopAnchorRef.current !== null) {
        const start = Math.min(loopAnchorRef.current, measureIndex);
        const end = Math.max(loopAnchorRef.current, measureIndex);
        playback.setLoop({ enabled: true, startMeasure: start, endMeasure: end });
        return;
      }

      if (loopAnchorRef.current === null) {
        loopAnchorRef.current = measureIndex;
        playback.setLoop({
          enabled: true,
          startMeasure: measureIndex,
          endMeasure: measureIndex,
        });
        playback.seekMeasure(measureIndex);
      } else if (loopAnchorRef.current === measureIndex) {
        loopAnchorRef.current = null;
        playback.setLoop({
          enabled: true,
          startMeasure: 0,
          endMeasure: Math.max(0, activeDocument.measures.length - 1),
        });
      } else {
        const start = Math.min(loopAnchorRef.current, measureIndex);
        const end = Math.max(loopAnchorRef.current, measureIndex);
        loopAnchorRef.current = null;
        playback.setLoop({ enabled: true, startMeasure: start, endMeasure: end });
        playback.seekMeasure(start);
      }
    },
    [activeDocument, playback],
  );

  const handleResetLoop = useCallback(() => {
    if (!activeDocument) return;
    loopAnchorRef.current = null;
    playback.setLoop({
      enabled: true,
      startMeasure: 0,
      endMeasure: Math.max(0, activeDocument.measures.length - 1),
    });
  }, [activeDocument, playback]);

  const activeMeasure = activeDocument?.measures[playback.snapshot.currentMeasureIndex];
  const activeChord = playback.snapshot.activeChord ?? activeMeasure?.chords[0];

  const { loop } = playback;
  const selectedMeasures =
    activeDocument &&
    loop.enabled &&
    (loop.startMeasure > 0 || loop.endMeasure < activeDocument.measures.length - 1)
      ? { start: loop.startMeasure, end: loop.endMeasure }
      : null;

  const practiceViews = activeDocument && (
    <>
      {scaffolding.showFretboard && activeDocument.instrumentProfile.family === 'piano' && (
        <KeyboardView
          instrument={activeDocument.instrumentProfile}
          activeChord={activeChord}
          nextChord={playback.snapshot.nextChord}
          activeEvent={playback.snapshot.activeEvent}
          activeLeftEvent={playback.snapshot.activeLeftEvent}
          nextEvent={playback.snapshot.nextEvent}
          scaffolding={scaffolding}
        />
      )}
      {scaffolding.showFretboard && activeDocument.instrumentProfile.family !== 'piano' && (
        <FretboardView
          instrument={activeDocument.instrumentProfile}
          activeChord={activeChord}
          nextChord={playback.snapshot.nextChord}
          isApproachingNextChord={playback.snapshot.isApproachingNextChord}
          documentKey={activeDocument.key}
          activeEvent={playback.snapshot.activeEvent}
          nextEvent={playback.snapshot.nextEvent}
          activeMeasure={activeMeasure}
          scaffolding={scaffolding}
        />
      )}

      <ScoreView
        document={activeDocument}
        scaffolding={scaffolding}
        activeMeasureIndex={playback.snapshot.currentMeasureIndex}
        activeBeat={playback.snapshot.currentBeat}
        activeEventId={playback.snapshot.activeEventId}
        activeLeftEventId={playback.snapshot.activeLeftEvent?.id ?? null}
        isPlaying={playback.snapshot.status === 'playing'}
        loopEnabled={playback.loop.enabled}
        loopStart={playback.loop.startMeasure}
        loopEnd={playback.loop.endMeasure}
        onMeasureClick={handleMeasureClick}
        onResetLoop={handleResetLoop}
      />
    </>
  );

  const studyChat = import.meta.env.DEV && selectedEntry && (
    <StudyChat
      entry={selectedEntry}
      selection={selectedMeasures}
      effort={aiEffort}
      onEffortChange={setAiEffort}
      onUpdate={updateStudy}
    />
  );

  return (
    <div className="studio-shell">
      <TopBar
        scaffolding={scaffolding}
        onToggleScaffolding={handleToggleScaffolding}
        lastChangeLabel={lastChangeLabel}
        sidebarOpen={sidebarOpen}
        onToggleSidebar={() => setSidebarOpen((v) => !v)}
        liveLabActive={isLabMode}
        onToggleLiveLab={handleToggleLiveLab}
      />

      <div className={`studio-body${sidebarOpen ? '' : ' sidebar-collapsed'}`}>
        <Sidebar
          studies={studies}
          selectedId={selectedEntry?.id ?? null}
          onSelect={(id) => {
            loopAnchorRef.current = null;
            setDeleteError(null);
            setWorkspaceMode('library');
            setSelectedId(id);
          }}
          liveLabActive={isLabMode}
          onOpenLiveLab={() => {
            loopAnchorRef.current = null;
            setDeleteError(null);
            setWorkspaceMode('live-lab');
          }}
          canDelete={canDeleteStudies}
          deletingId={deletingId}
          onDelete={handleDeleteStudy}
        >
          {import.meta.env.DEV && (
            <StudyGenerator
              effort={aiEffort}
              onEffortChange={setAiEffort}
              onSave={(title, yaml) => saveStudy(uniqueStudyTitle(title), yaml)}
              onCreated={(filename) => {
                loopAnchorRef.current = null;
                setWorkspaceMode('library');
                setSelectedId(filename.replace(/\.epart\.yaml$/i, ''));
              }}
            />
          )}
        </Sidebar>

        <main className="workspace-main">
          {deleteError && (
            <div
              className="builder-status-banner is-error study-delete-error-banner"
              role="alert"
            >
              <span>{deleteError}</span>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => setDeleteError(null)}
              >
                Fechar
              </button>
            </div>
          )}

          {isLabMode ? (
            <>
              <LiveLab
                state={lab}
                onChange={setLab}
                isPlaying={isPlaying}
                onGenerate={handleLabGenerate}
                onEnterNow={handleLabEnterNow}
                onTempoChange={playback.setBpm}
                guideBassMode={playback.guideBassMode}
                onGuideBassChange={playback.setGuideBassMode}
                fillsEnabled={playback.fillsEnabled}
                onFillsChange={playback.setFillsEnabled}
                yaml={labYaml}
                onSave={import.meta.env.DEV ? handleLabSave : undefined}
              />
              {practiceViews}
            </>
          ) : !selectedEntry ? (
            <div className="study-header-card">
              <div>
                <h1 className="study-header-title">Nenhum estudo encontrado</h1>
                <p style={{ margin: 0, fontSize: 13 }}>
                  Adicione arquivos <code>.epart.yaml</code> na pasta <code>studies/</code> para
                  começar a praticar com hot-reload automático.
                </p>
              </div>
            </div>
          ) : (
            <>
              <DiagnosticsPanel
                filename={selectedEntry.relativePath}
                errors={selectedEntry.validation.errors}
                warnings={selectedEntry.validation.warnings}
              />

              {!activeDocument && canDeleteStudies && (
                <section className="study-header-card">
                  <div>
                    <h1 className="study-header-title">{selectedEntry.filename}</h1>
                    <div className="study-meta-row">
                      <span className="meta-chip">{selectedEntry.relativePath}</span>
                    </div>
                  </div>
                  <div className="study-header-actions">
                    {confirmDeleteSelected ? (
                      <div className="study-delete-confirm" role="alert">
                        <span className="study-delete-confirm-label">
                          Deletar <code>{selectedEntry.filename}</code>?
                        </span>
                        <button
                          type="button"
                          className="btn btn-sm"
                          disabled={deletingId === selectedEntry.id}
                          onClick={() => setConfirmDeleteSelected(false)}
                        >
                          Cancelar
                        </button>
                        <button
                          type="button"
                          className="btn btn-sm btn-danger"
                          disabled={deletingId === selectedEntry.id}
                          onClick={() => void handleDeleteStudy(selectedEntry)}
                        >
                          {deletingId === selectedEntry.id ? 'Deletando…' : 'Confirmar'}
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        className="btn btn-sm btn-danger-ghost"
                        disabled={deletingId === selectedEntry.id}
                        onClick={() => setConfirmDeleteSelected(true)}
                        title={`Deletar ${selectedEntry.relativePath}`}
                      >
                        Deletar arquivo
                      </button>
                    )}
                  </div>
                </section>
              )}

              {!activeDocument && studyChat}

              {activeDocument && (
                <>
                  <section className="study-header-card">
                    <div>
                      <h1 className="study-header-title">{activeDocument.title}</h1>
                      <div className="study-meta-row">
                        <span className="meta-chip">{activeDocument.instrumentProfile.label}</span>
                        <span className="meta-chip">
                          {activeDocument.mode === 'backing' ? 'Modo Backing' : 'Modo Estudo'}
                        </span>
                        {activeDocument.key && (
                          <span className="meta-chip">Tom: {activeDocument.key}</span>
                        )}
                        <span className="meta-chip">Compasso: {activeDocument.time.raw}</span>
                        <span className="meta-chip">
                          {activeDocument.measures.length} compassos
                        </span>
                        <span className="meta-chip">
                          Estilo:{' '}
                          {STYLE_LABELS[activeDocument.backing.style] ??
                            activeDocument.backing.style}
                        </span>
                        <span className="meta-chip">
                          Cama:{' '}
                          {COMP_LABELS[activeDocument.backing.comp] ?? activeDocument.backing.comp}
                        </span>
                      </div>
                    </div>

                    {canDeleteStudies && (
                      <div className="study-header-actions">
                        {confirmDeleteSelected ? (
                          <div className="study-delete-confirm" role="alert">
                            <span className="study-delete-confirm-label">
                              Deletar{' '}
                              {activeDocument.mode === 'backing' ? 'esta track' : 'este estudo'}?
                            </span>
                            <button
                              type="button"
                              className="btn btn-sm"
                              disabled={deletingId === selectedEntry.id}
                              onClick={() => setConfirmDeleteSelected(false)}
                            >
                              Cancelar
                            </button>
                            <button
                              type="button"
                              className="btn btn-sm btn-danger"
                              disabled={deletingId === selectedEntry.id}
                              onClick={() => void handleDeleteStudy(selectedEntry)}
                            >
                              {deletingId === selectedEntry.id ? 'Deletando…' : 'Confirmar'}
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            className="btn btn-sm btn-danger-ghost"
                            disabled={deletingId === selectedEntry.id}
                            onClick={() => setConfirmDeleteSelected(true)}
                            title={`Deletar ${selectedEntry.relativePath}`}
                          >
                            Deletar {activeDocument.mode === 'backing' ? 'track' : 'estudo'}
                          </button>
                        )}
                      </div>
                    )}
                  </section>

                  {studyChat}

                  {scaffolding.showChordsAndTips && activeMeasure?.tip && (
                    <div className="active-tip-banner">
                      <span className="active-tip-tag">
                        Compasso {activeMeasure.number}
                        {activeChord ? ` · ${activeChord.symbol}` : ''}
                      </span>
                      <span>{activeMeasure.tip}</span>
                    </div>
                  )}

                  {practiceViews}
                </>
              )}
            </>
          )}
        </main>
      </div>

      <TransportBar
        document={activeDocument}
        snapshot={playback.snapshot}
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
        onPlay={() => playback.play()}
        onPlayDirect={() => playback.play(undefined, { skipCountIn: true })}
        onPause={() => playback.pause()}
        onStop={() => playback.stop()}
      />
    </div>
  );
}
export default App;
