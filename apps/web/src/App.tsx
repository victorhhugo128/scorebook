import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { buildBackingYamlFromChords, validateEpartYaml } from '@epart/core';
import {
  BackingBuilder,
  createInitialBackingBuilderState,
  type BackingBuilderState,
} from './components/BackingBuilder';
import { DiagnosticsPanel } from './components/DiagnosticsPanel';
import { FretboardView } from './components/FretboardView';
import { ScoreView } from './components/ScoreView';
import { Sidebar } from './components/Sidebar';
import { TopBar } from './components/TopBar';
import { TransportBar } from './components/TransportBar';
import { usePlayback } from './hooks/usePlayback';
import { useStudies } from './hooks/useStudies';
import type { ScaffoldingSettings } from './types/studies';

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

const STYLE_LABELS: Record<string, string> = {
  metronome_only: 'Metrônomo',
  pop_rock: 'Pop / Rock',
  bossa: 'Bossa Nova',
  funk: 'Funk',
  jazz_swing: 'Jazz Swing',
  ballad: 'Ballad',
};

const COMP_LABELS: Record<string, string> = {
  rhodes: 'Rhodes',
  acoustic_guitar: 'Violão',
  none: 'Sem harmonia',
};

export function App() {
  const { studies, lastChangeLabel, refresh } = useStudies();
  const [selectedId, setSelectedId] = useState<string | null>(() => studies[0]?.id ?? null);
  const [workspaceMode, setWorkspaceMode] = useState<'library' | 'backing-builder'>('library');
  const [builderState, setBuilderState] = useState<BackingBuilderState>(
    createInitialBackingBuilderState,
  );
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [scaffolding, setScaffolding] = useState<ScaffoldingSettings>(loadScaffolding);
  const loopAnchorRef = useRef<number | null>(null);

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

  // Live in-memory backing track built from BackingBuilder state
  const builderBuilt = useMemo(() => {
    const isMinorPreset =
      builderState.presetId === 'minor_natural' || builderState.presetId === 'ii_v_i_minor';
    const keyLabel = isMinorPreset ? `${builderState.key}m` : builderState.key;
    const built = buildBackingYamlFromChords(builderState.progressionText, {
      title: builderState.title.trim() || `Progressão em ${keyLabel}`,
      key: keyLabel,
      instrument: builderState.instrument,
      time: builderState.time,
      tempo: builderState.tempo,
      style: builderState.style,
      comp: builderState.comp,
    });
    const validation = validateEpartYaml(built.yaml);
    return {
      yaml: built.yaml,
      invalidChords: built.invalidChords,
      validation,
    };
  }, [builderState]);

  const isBuilderMode = workspaceMode === 'backing-builder';

  const activeDocument = isBuilderMode
    ? builderBuilt.validation.valid
      ? builderBuilt.validation.document ?? null
      : null
    : selectedEntry?.validation.valid
      ? selectedEntry.validation.document ?? null
      : null;

  const activeStudyKey = isBuilderMode ? '__backing_builder__' : (selectedEntry?.id ?? '');
  const playback = usePlayback(activeDocument, activeStudyKey);

  const builderExportYaml = useMemo(() => {
    if (!isBuilderMode) return builderBuilt.yaml;
    const tempoMin = Math.max(40, Math.round(playback.bpm * 0.65));
    const tempoMax = Math.min(220, Math.round(playback.bpm * 1.45));
    return builderBuilt.yaml.replace(
      /^tempo: \{ default: \d+, min: \d+, max: \d+ \}$/m,
      `tempo: { default: ${playback.bpm}, min: ${tempoMin}, max: ${tempoMax} }`,
    );
  }, [isBuilderMode, builderBuilt.yaml, playback.bpm]);

  const handleBuilderChange = useCallback(
    (next: BackingBuilderState) => {
      if (next.tempo !== builderState.tempo) {
        playback.setBpm(next.tempo);
      }
      setBuilderState(next);
    },
    [builderState.tempo, playback],
  );

  const handleToggleBackingBuilder = useCallback(() => {
    loopAnchorRef.current = null;
    setWorkspaceMode((mode) => (mode === 'backing-builder' ? 'library' : 'backing-builder'));
  }, []);

  // Hands-free practice keyboard shortcuts (Space, R, H, D, C, L, M, [ and ])
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.tagName === 'BUTTON' ||
          target.isContentEditable)
      ) {
        return;
      }

      if (e.code === 'Space') {
        e.preventDefault();
        playback.togglePlayPause();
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

  // Clicking measures selects loop A -> B intuitively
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
        // Clicking the same single measure again resets to full piece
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

  return (
    <div className="studio-shell">
      <TopBar
        scaffolding={scaffolding}
        onToggleScaffolding={handleToggleScaffolding}
        lastChangeLabel={lastChangeLabel}
        sidebarOpen={sidebarOpen}
        onToggleSidebar={() => setSidebarOpen((v) => !v)}
        backingBuilderActive={isBuilderMode}
        onToggleBackingBuilder={handleToggleBackingBuilder}
      />

      <div className={`studio-body${sidebarOpen ? '' : ' sidebar-collapsed'}`}>
        <Sidebar
          studies={studies}
          selectedId={selectedEntry?.id ?? null}
          backingBuilderActive={isBuilderMode}
          onSelect={(id) => {
            loopAnchorRef.current = null;
            setWorkspaceMode('library');
            setSelectedId(id);
          }}
          onOpenBackingBuilder={() => {
            loopAnchorRef.current = null;
            setWorkspaceMode('backing-builder');
          }}
        />

        <main className="workspace-main">
          {isBuilderMode ? (
            <>
              <BackingBuilder
                state={builderState}
                onChange={handleBuilderChange}
                generatedYaml={builderExportYaml}
                validation={builderBuilt.validation}
                invalidChords={builderBuilt.invalidChords}
                onSavedToStudies={() => {
                  void refresh();
                }}
              />

              <DiagnosticsPanel
                filename="gerador-backing.epart.yaml"
                errors={builderBuilt.validation.errors}
                warnings={builderBuilt.validation.warnings}
              />

              {activeDocument && (
                <>
                  {/* Interactive Bass Fretboard (SVG) */}
                  {scaffolding.showFretboard && (
                    <FretboardView
                      instrument={activeDocument.instrumentProfile}
                      activeChord={activeChord}
                      activeEvent={playback.snapshot.activeEvent}
                      activeMeasure={activeMeasure}
                      scaffolding={scaffolding}
                    />
                  )}

                  {/* Backing Chord Chart */}
                  <ScoreView
                    document={activeDocument}
                    scaffolding={scaffolding}
                    activeMeasureIndex={playback.snapshot.currentMeasureIndex}
                    activeBeat={playback.snapshot.currentBeat}
                    activeEventId={playback.snapshot.activeEventId}
                    isPlaying={playback.snapshot.status === 'playing'}
                    loopEnabled={playback.loop.enabled}
                    loopStart={playback.loop.startMeasure}
                    loopEnd={playback.loop.endMeasure}
                    onMeasureClick={handleMeasureClick}
                    onResetLoop={handleResetLoop}
                  />
                </>
              )}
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
              {/* Validation errors or warnings */}
              <DiagnosticsPanel
                filename={selectedEntry.relativePath}
                errors={selectedEntry.validation.errors}
                warnings={selectedEntry.validation.warnings}
              />

              {activeDocument && (
                <>
                  {/* Study Header & Metadata */}
                  <section className="study-header-card">
                    <div>
                      <h1 className="study-header-title">{activeDocument.title}</h1>
                      <div className="study-meta-row">
                        <span className="meta-chip">{activeDocument.instrumentProfile.name}</span>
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
                          Estilo: {STYLE_LABELS[activeDocument.backing.style] ?? activeDocument.backing.style}
                        </span>
                        <span className="meta-chip">
                          Cama: {COMP_LABELS[activeDocument.backing.comp] ?? activeDocument.backing.comp}
                        </span>
                      </div>
                    </div>
                  </section>

                  {/* Contextual Tip Banner for the Current Measure */}
                  {scaffolding.showChordsAndTips && activeMeasure?.tip && (
                    <div className="active-tip-banner">
                      <span className="active-tip-tag">
                        Compasso {activeMeasure.number}
                        {activeChord ? ` · ${activeChord.symbol}` : ''}
                      </span>
                      <span>{activeMeasure.tip}</span>
                    </div>
                  )}

                  {/* Interactive Bass Fretboard (SVG) */}
                  {scaffolding.showFretboard && (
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

                  {/* VexFlow Score + Tablature (or Backing Chord Chart) */}
                  <ScoreView
                    document={activeDocument}
                    scaffolding={scaffolding}
                    activeMeasureIndex={playback.snapshot.currentMeasureIndex}
                    activeBeat={playback.snapshot.currentBeat}
                    activeEventId={playback.snapshot.activeEventId}
                    isPlaying={playback.snapshot.status === 'playing'}
                    loopEnabled={playback.loop.enabled}
                    loopStart={playback.loop.startMeasure}
                    loopEnd={playback.loop.endMeasure}
                    onMeasureClick={handleMeasureClick}
                    onResetLoop={handleResetLoop}
                  />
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
