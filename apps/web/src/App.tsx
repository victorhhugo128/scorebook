import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  copyMeasures,
  measureTicks,
  noteAt,
  pastePart,
  readNoteLine,
  readParts,
  setPart,
  TICKS_PER_QUARTER,
  type EpartDocument,
  type Part,
} from '@epart/core';
import { canAssess } from './assessment/score-notes';
import { AssessmentPanel } from './components/AssessmentPanel';
import { DiagnosticsPanel } from './components/DiagnosticsPanel';
import { EarPage } from './components/ear/EarPage';
import { FretboardView } from './components/FretboardView';
import { KeyboardView } from './components/KeyboardView';
import { LibraryPage } from './components/LibraryPage';
import { LiveLab } from './components/LiveLab';
import { NoteReviewPanel } from './components/NoteReviewPanel';
import { PartsBar } from './components/PartsBar';
import { PrintSheet, type PrintJob } from './components/PrintSheet';
import { ProgressPage } from './components/ProgressPage';
import { RecordingForm } from './components/RecordingForm';
import { RepertoirePage } from './components/RepertoirePage';
import { ScoreMenu } from './components/ScoreMenu';
import { ScoreView, type NotePick, type ScorePlace } from './components/ScoreView';
import { SongInfo } from './components/SongInfo';
import { StudyChat } from './components/StudyChat';
import { StudyDrawer } from './components/StudyDrawer';
import { StudyGenerator } from './components/StudyGenerator';
import { StudyHeader } from './components/StudyHeader';
import { ChangeToast, TopBar, UndoToast } from './components/TopBar';
import { TransportBar } from './components/TransportBar';
import { useAiEffort } from './hooks/useAiEffort';
import { useAssessment } from './hooks/useAssessment';
import { useNoteReview } from './hooks/useNoteReview';
import { usePinnedPanels } from './hooks/usePinnedPanels';
import { usePlayback } from './hooks/usePlayback';
import { usePractice } from './hooks/usePractice';
import { useProgress } from './hooks/useProgress';
import { useRoute } from './hooks/useRoute';
import { useStudies, type DeletedStudy } from './hooks/useStudies';
import {
  advanceOnLoop,
  buildLabDocument,
  createInitialLiveLabState,
  enterProgression,
  rollProgression,
  submitProgression,
  uniqueTitle,
} from './live-lab';
import { favoriteIds, toggleFavorite } from './practice-data';
import { practiceStore } from './practice-store';
import { loopAfterClick } from './loop-selection';
import { partTarget, pasteTarget, type MeasureRange } from './parts';
import { isSong } from './repertoire';
import { REVIEW_SHORTCUTS } from './review-shortcuts';
import type { ScaffoldingSettings, StudyEntry } from './types/studies';

const SCAFFOLDING_STORAGE_KEY = 'epart-scaffolding-v1';
const LAST_STUDY_STORAGE_KEY = 'epart-last-study-v1';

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

function loadLastStudyId(): string | null {
  try {
    return window.localStorage.getItem(LAST_STUDY_STORAGE_KEY);
  } catch {
    return null;
  }
}

type PartKey = Pick<Part, 'name' | 'start'>;

const LAB_SHORTCUTS = [['G', 'Gerar outra progressão']] as const;
const ASSESSMENT_SHORTCUTS = [['A', 'Começar ou parar a avaliação']] as const;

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
  const [lab, setLab] = useState(createInitialLiveLabState);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [chatOpen, setChatOpen] = useState(false);
  const [reviewOpen, setReviewOpen] = useState(false);
  const [assessmentOpen, setAssessmentOpen] = useState(false);
  const [scaffolding, setScaffolding] = useState<ScaffoldingSettings>(loadScaffolding);
  const [aiEffort, setAiEffort] = useAiEffort();
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const [printJob, setPrintJob] = useState<PrintJob | null>(null);
  const practice = usePractice();
  const favorites = useMemo(() => favoriteIds(practice), [practice]);
  /** Study to go back to if its deletion is undone. */
  const reopenIdRef = useRef<string | null>(null);
  const labRestartRef = useRef<boolean>(false);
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

  useEffect(() => {
    try {
      window.localStorage.setItem(SCAFFOLDING_STORAGE_KEY, JSON.stringify(scaffolding));
    } catch {
      // ignore storage errors
    }
  }, [scaffolding]);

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
    // Changes to a song, or to a note under review, are heard without stopping the music
    preservePlaybackOnDocChange: isLabMode
      ? !labRestartRef.current
      : reviewOpen || selectedIsSong,
    rememberSettings: !isLabMode,
  });
  const isPlaying = playback.snapshot.status === 'playing';
  const progress = useProgress(
    isLabMode ? null : selectedId,
    playback.snapshot,
    activeDocument?.measures.length ?? 0,
  );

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
        setFileError(res.error ?? 'Não foi possível deletar o estudo.');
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
    if (!res.ok) setFileError(res.error ?? 'Não foi possível restaurar o estudo.');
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

  // Hands-free practice keyboard shortcuts (Space, Shift+Space, R, H, D, C, L, M, [, ], G in Toque Livre and A in the assessment)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (!hasPlayer || e.ctrlKey || e.metaKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          // Space already activates these
          (['BUTTON', 'SUMMARY'].includes(target.tagName) && e.code === 'Space') ||
          target.isContentEditable)
      ) {
        return;
      }

      if (e.code === 'Space') {
        e.preventDefault();
        // Between the passes of a training there is nothing to pause, and playing would mix them up
        if (assessment.isBusy && !isPlaying) return;
        if (e.shiftKey && !isPlaying) playback.play(undefined, { skipCountIn: true });
        else playback.togglePlayPause();
      } else if (isLabMode && !e.repeat && (e.key === 'g' || e.key === 'G')) {
        e.preventDefault();
        handleLabGenerate();
      } else if (isAssessing && !e.repeat && (e.key === 'a' || e.key === 'A')) {
        e.preventDefault();
        if (assessment.isBusy) assessment.stop();
        else if (assessment.phase === 'ready') assessment.start();
      } else if (e.key === 'r' || e.key === 'R') {
        e.preventDefault();
        playback.stop();
      } else if (assessment.locksTempo && 'hdl[]'.includes(e.key.toLowerCase())) {
        e.preventDefault();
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
      if (!activeDocument || assessment.locksTempo) return;

      const { length } = activeDocument.measures;
      const next = loopAfterClick(playback.loop, measureIndex, length, shiftKey);
      playback.setLoop(next);
      // Clicking the only measure picked lets go of it, and the music goes on from where it is
      const { startMeasure, endMeasure } = playback.loop;
      const wasOnlyThis = startMeasure === measureIndex && endMeasure === measureIndex;
      if (!shiftKey && !wasOnlyThis) playback.seekMeasure(next.startMeasure);
    },
    [activeDocument, playback, assessment.locksTempo],
  );

  const handleResetLoop = useCallback(() => {
    if (!activeDocument || assessment.locksTempo) return;
    playback.setLoop({
      enabled: true,
      startMeasure: 0,
      endMeasure: Math.max(0, activeDocument.measures.length - 1),
    });
  }, [activeDocument, playback, assessment.locksTempo]);

  const parts = useMemo(() => (activeDocument ? readParts(activeDocument) : []), [activeDocument]);
  /** A part is known by its name and place, so that what is used is always how it is now. */
  const findPart = (key: PartKey | null) =>
    (key && parts.find(({ name, start }) => name === key.name && start === key.start)) || null;
  const [scopeKey, setScopeKey] = useState<PartKey | null>(null);
  const [copiedKey, setCopiedKey] = useState<PartKey | null>(null);
  const scope = reviewOpen ? findPart(scopeKey) : null;
  const copiedPart = findPart(copiedKey);
  useEffect(() => {
    setScopeKey(null);
    setCopiedKey(null);
  }, [selectedId]);
  useEffect(() => {
    if (!reviewOpen) setScopeKey(null);
  }, [reviewOpen]);

  const review = useNoteReview(
    selectedEntry,
    isLabMode ? null : activeDocument,
    updateStudy,
    scope,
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

  const scrollToMeasure = (index: number) =>
    window.document
      .querySelector(`.score-card [data-measure="${index}"]`)
      ?.scrollIntoView({ block: 'center', behavior: 'smooth' });

  /** Takes the music to where a note begins, letting go of a loop that leaves it out. */
  const seekNote = (tick: number) => {
    if (!activeDocument) return;
    const size = measureTicks(activeDocument.time);
    const index = Math.floor(tick / size);
    const { enabled, startMeasure, endMeasure } = playback.loop;
    if (enabled && (index < startMeasure || index > endMeasure)) handleResetLoop();
    playback.seekMeasure(index, (tick % size) / TICKS_PER_QUARTER);
  };

  const pickNote = (tick: number, pick: NotePick) => {
    if (!activeDocument) return;
    if (pick === 'toggle') return review.toggle(tick);
    if (pick === 'range') return review.selectTo(tick);
    review.select(tick);
    // The click may fall on the end of a tied note
    seekNote(noteAt(readNoteLine(activeDocument), tick)?.start ?? tick);
  };

  // An edit may move the note, and confirming it goes on to the next one
  const reviewedStart = isReviewing ? review.spans[0]?.start : undefined;
  useEffect(() => {
    if (reviewedStart !== undefined && !isPlaying) seekNote(reviewedStart);
    // Not when the music stops, which would bring it back to the note
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reviewedStart]);

  const goToNote = (tick: number) => {
    if (!activeDocument) return;
    review.select(tick);
    const index = Math.floor(tick / measureTicks(activeDocument.time));
    if (!isPlaying) seekNote(tick);
    scrollToMeasure(index);
  };

  const listenToNote = () => {
    const { spans } = review;
    if (!activeDocument || spans.length === 0) return;
    const size = measureTicks(activeDocument.time);
    const startMeasure = Math.floor(Math.min(...spans.map((s) => s.start)) / size);
    const endMeasure = Math.floor((Math.max(...spans.map((s) => s.start + s.length)) - 1) / size);
    playback.setLoop({ enabled: true, startMeasure, endMeasure });
    playback.stop();
    playback.play(startMeasure, { skipCountIn: true });
  };

  const activeMeasure = activeDocument?.measures[playback.snapshot.currentMeasureIndex];
  const activeChord = playback.snapshot.activeChord ?? activeMeasure?.chords[0];

  const { loop } = playback;
  const selectedMeasures =
    activeDocument &&
    loop.enabled &&
    (loop.startMeasure > 0 || loop.endMeasure < activeDocument.measures.length - 1)
      ? { start: loop.startMeasure, end: loop.endMeasure }
      : null;

  const { measures: reviewed } = review;
  const picked =
    isReviewing && reviewed.length > 0
      ? { start: reviewed[0], end: reviewed[reviewed.length - 1] }
      : null;
  const target = partTarget(parts, selectedMeasures, picked);
  const canMarkParts = hasLocalServer && !isLabMode;
  // In a short study there is no use for parts until a stretch is chosen
  const showsParts =
    !isLabMode &&
    activeDocument !== null &&
    (parts.length > 0 ||
      (canMarkParts && (target.range !== null || activeDocument.measures.length >= 8)));

  const practiceRef = useRef<HTMLElement | null>(null);
  usePinnedPanels(practiceRef, route.page === 'practice');

  const pickPart = ({ start, end }: MeasureRange) => {
    if (assessment.locksTempo) return;
    if (selectedMeasures?.start === start && selectedMeasures.end === end) {
      handleResetLoop();
      return;
    }
    playback.setLoop({ enabled: true, startMeasure: start, endMeasure: end });
    playback.seekMeasure(start);
    // Under review, the tools for the part are used next
    if (!isReviewing) scrollToMeasure(start);
  };

  const openReviewOf = (part: Part) => {
    setReviewOpen(true);
    setAssessmentOpen(false);
    playback.setLoop({ enabled: true, startMeasure: part.start, endMeasure: part.end });
  };

  /** Goes to the first doubt of a part and stays in it, or lets go of it. */
  const reviewPart = (part: Part) => {
    if (scope === part) return setScopeKey(null);
    openReviewOf(part);
    setScopeKey(part);
    if (!activeDocument) return;
    const size = measureTicks(activeDocument.time);
    const isInside = (tick: number) => tick >= part.start * size && tick < (part.end + 1) * size;
    const first =
      review.marks.find(isInside) ??
      readNoteLine(activeDocument).find((note) => isInside(note.start))?.start;
    if (first === undefined) return;
    review.select(first);
    scrollToMeasure(Math.floor(first / size));
  };

  const selectPart = (part: Part) => {
    openReviewOf(part);
    review.selectMeasures(part.start, part.end);
  };

  const pasteAt = (start: number) =>
    copiedPart && activeDocument
      ? pasteTarget(copiedPart, start, activeDocument.measures.length)
      : null;

  const pasteCopied = async (start: number) => {
    const place = pasteAt(start);
    if (!copiedPart || !place) return;
    const saved = await review.change((yaml, current) => pastePart(yaml, current, copiedPart, start));
    // Ready to be heard
    if (saved) {
      playback.setLoop({ enabled: true, startMeasure: start, endMeasure: place.range.end });
      playback.seekMeasure(start);
    }
  };

  const pasteStart = picked?.start ?? selectedMeasures?.start;
  /** The part itself, or where it was just pasted: not a place to paste it. */
  const isCopyThere = parts.some(
    ({ name, start }) => name === copiedPart?.name && start === pasteStart,
  );

  const [menu, setMenu] = useState<(ScorePlace & { byKeyboard?: boolean }) | null>(null);
  const closeMenu = useCallback(() => setMenu(null), []);
  // What it is about is gone
  useEffect(closeMenu, [closeMenu, route.page, selectedId, isReviewing]);

  const openMenu = (place: ScorePlace) => {
    const { tick } = place;
    // On one of the selected notes, the menu is about all of them
    const isSelected = review.spans.some(
      ({ start, length }) => tick !== null && tick >= start && tick < start + length,
    );
    if (tick !== null && !isSelected) review.select(tick);
    setMenu(place);
  };

  useEffect(() => {
    if (!isReviewing || reviewedStart === undefined || !activeDocument) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'ContextMenu' && !(e.key === 'F10' && e.shiftKey)) return;
      const target = e.target as HTMLElement | null;
      if (target?.closest('input, textarea, select, [role="dialog"], [role="menu"]')) return;
      const mark = window.document.querySelector('.score-card .note-mark.is-selected');
      if (!mark) return;
      e.preventDefault();
      const { left, top, height } = mark.getBoundingClientRect();
      setMenu({
        measure: Math.floor(reviewedStart / measureTicks(activeDocument.time)),
        tick: reviewedStart,
        x: left,
        y: top + height / 2,
        byKeyboard: true,
      });
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isReviewing, reviewedStart, activeDocument]);

  const playFrom = (index: number) => {
    const { enabled, startMeasure, endMeasure } = playback.loop;
    if (enabled && (index < startMeasure || index > endMeasure)) handleResetLoop();
    playback.stop();
    playback.play(index, { skipCountIn: true });
  };

  const toggleMeasureLoop = (index: number) => {
    if (selectedMeasures?.start === index && selectedMeasures.end === index) handleResetLoop();
    else {
      playback.setLoop({ enabled: true, startMeasure: index, endMeasure: index });
      playback.seekMeasure(index);
    }
  };

  const markPart = (range: MeasureRange, name: string | null) =>
    void review.change((yaml, current) => setPart(yaml, current, range, name));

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
          activeEvent={playback.snapshot.activeEvent}
          nextEvent={playback.snapshot.nextEvent}
          activeMeasure={activeMeasure}
          scaffolding={scaffolding}
        />
      )}

      {showsParts && (
        <PartsBar
          key={selectedId}
          document={activeDocument}
          parts={parts}
          activeMeasureIndex={playback.snapshot.currentMeasureIndex}
          loop={selectedMeasures}
          locked={assessment.locksTempo}
          onPick={pickPart}
          onPlayFrom={playFrom}
          editing={
            canMarkParts
              ? {
                  ...target,
                  busy: review.busy || assessment.isBusy,
                  // The panel of the review shows these two when it is open
                  error: isReviewing ? null : review.error,
                  onUndo: isReviewing || !review.undo ? undefined : () => void review.undo?.(),
                  onMark: markPart,
                  notes: canReview
                    ? {
                        reviewed: scope,
                        onReview: reviewPart,
                        onSelect: selectPart,
                        onApply: (copies) =>
                          void review.change((yaml, current) => copyMeasures(yaml, current, copies)),
                        onCopy: setCopiedKey,
                        copied: copiedPart && {
                          part: copiedPart,
                          target:
                            pasteStart === undefined || isCopyThere ? null : pasteAt(pasteStart),
                          placeAt: (start) =>
                            pasteTarget(copiedPart, start, activeDocument.measures.length),
                          onPaste: (start) => void pasteCopied(start),
                          onClear: () => setCopiedKey(null),
                        },
                      }
                    : undefined,
                }
              : undefined
          }
        />
      )}

      <ScoreView
        document={activeDocument}
        scaffolding={scaffolding}
        activeMeasureIndex={playback.snapshot.currentMeasureIndex}
        activeChordSymbol={activeChord?.symbol}
        activeBeat={playback.snapshot.currentBeat}
        activeEventId={playback.snapshot.activeEventId}
        activeLeftEventId={playback.snapshot.activeLeftEvent?.id ?? null}
        isPlaying={playback.snapshot.status === 'playing'}
        loopEnabled={playback.loop.enabled}
        loopStart={playback.loop.startMeasure}
        loopEnd={playback.loop.endMeasure}
        onMeasureClick={handleMeasureClick}
        onMenu={openMenu}
        onResetLoop={handleResetLoop}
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
      />
    </>
  );

  return (
    <div className={`studio-shell${isPlaying ? ' is-playing' : ''}`}>
      <TopBar
        page={route.page}
        studyId={selectedId}
        instrument={hasPlayer ? (activeDocument?.instrumentProfile ?? null) : null}
        scaffolding={scaffolding}
        onToggleScaffolding={handleToggleScaffolding}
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
                  onSave={(title, yaml) => saveStudy(uniqueStudyTitle(title), yaml)}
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
              onSave={hasLocalServer ? handleLabSave : undefined}
            >
              {practiceViews}
            </LiveLab>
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
                      scope={scope ? { name: scope.name, onLeave: () => setScopeKey(null) } : undefined}
                      onClose={() => setReviewOpen(false)}
                    />
                  )}
                  {isAssessing && activeDocument && (
                    <AssessmentPanel
                      document={activeDocument}
                      assessment={assessment}
                      range={
                        loop.enabled
                          ? { start: loop.startMeasure, end: loop.endMeasure }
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
              selection={selectedMeasures}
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
          onMixerReset={playback.resetMixer}
          onPlay={() => playback.play()}
          onPause={() => playback.pause()}
          onStop={() => playback.stop()}
          tempoLocked={assessment.locksTempo}
          playLocked={assessment.isBusy}
          extraShortcuts={
            isLabMode
              ? LAB_SHORTCUTS
              : isReviewing
                ? REVIEW_SHORTCUTS
                : isAssessing
                  ? ASSESSMENT_SHORTCUTS
                  : undefined
          }
        />
      )}

      {menu && activeDocument && activeDocument.measures[menu.measure] && (
        <ScoreMenu
          key={`${menu.x},${menu.y}`}
          document={activeDocument}
          place={menu}
          byKeyboard={menu.byKeyboard}
          review={isReviewing ? review : null}
          loop={selectedMeasures}
          locked={assessment.locksTempo || assessment.isBusy}
          parts={parts}
          markable={canMarkParts ? target.range : null}
          part={
            (canReview &&
              parts.find(({ start, end }) => menu.measure >= start && menu.measure <= end)) ||
            null
          }
          paste={
            copiedPart && canReview
              ? { name: copiedPart.name, ...pasteAt(menu.measure)! }
              : null
          }
          onCopyPart={setCopiedKey}
          onPastePart={(start) => void pasteCopied(start)}
          onPlayFrom={playFrom}
          onToggleLoop={toggleMeasureLoop}
          onListen={listenToNote}
          onMark={markPart}
          onClose={closeMenu}
        />
      )}

      {printJob && <PrintSheet key={printJob.id} job={printJob} onDone={closePrint} />}
    </div>
  );
}
export default App;
