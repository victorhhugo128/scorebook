import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { EpartDocument } from '@epart/core';
import { align, REACH_SEC, type Alignment, type Judgement, type Verdict } from '../assessment/align';
import {
  inputErrorMessage,
  listDevices,
  openInput,
  type AudioInput,
  type InputDevice,
} from '../assessment/audio-input';
import { adoptDelays, delayKey, hasDelay, measureDelay, type Delays } from '../assessment/calibration';
import { NoteListener, type HeardNote } from '../assessment/listener';
import { buildReport, weakMeasures, type TakeReport } from '../assessment/report';
import { expectedNotes, musicSpan, scoreNotes, type MeasureNotes } from '../assessment/score-notes';
import {
  afterPass,
  planTraining,
  type Training,
  type TrainingStep,
} from '../assessment/training';
import type { LoopConfig, ScheduledMeasure } from '../audio/AudioEngine';
import { soundingBpm } from '../audio/tempo';
import { createLiveValue, type LiveValue } from '../live-value';
import { discardTake, MAX_WEAK, newId, recordTake } from '../practice-data';
import { practiceStore } from '../practice-store';
import type { UsePlaybackReturn } from './usePlayback';
import { usePractice } from './usePractice';
import { useStored } from './useStored';

export type Tolerance = 'relaxed' | 'normal' | 'strict';
export type Sensitivity = 'low' | 'medium' | 'high';

const TOLERANCE_SEC: Record<Tolerance, number> = { relaxed: 0.09, normal: 0.06, strict: 0.035 };
const SENSITIVITY: Record<Sensitivity, number> = { low: 0.7, medium: 1, high: 1.5 };

export interface AssessmentSettings {
  deviceId: string | null;
  /** Measured or chosen delay of each input with each output, in seconds; see `delayKey`. */
  delays: Delays;
  tolerance: Tolerance;
  sensitivity: Sensitivity;
  /** Whether the app also plays the line being assessed. */
  hearLead: boolean;
}

const DEFAULT_SETTINGS: AssessmentSettings = {
  deviceId: null,
  delays: {},
  tolerance: 'normal',
  sensitivity: 'medium',
  hearLead: false,
};

/** How often to check that the sound still goes out through the same place. */
const OUTPUT_CHECK_MS = 3000;

/** What each measure shows: the verdict of its figures, by event id. */
export type ScoreVerdicts = Readonly<Record<number, Readonly<Record<string, Verdict>>>>;

export type AssessmentPhase =
  /** The input is not open. */
  | 'off'
  | 'opening'
  | 'ready'
  | 'calibrating'
  | 'playing'
  /** The music is over and the last notes are still being recognized. */
  | 'judging';

export interface TrainingStatus extends Training {
  /** What was decided after the last pass, and how it went. */
  last: { step: TrainingStep; precision: number } | null;
  /** The player stopped in the middle of a pass. */
  paused: boolean;
  finished: boolean;
}

interface Take {
  id: string;
  score: MeasureNotes[];
  played: ScheduledMeasure[];
  /** Length of a measure. */
  quarterBeats: number;
  heard: HeardNote[];
  from: number;
  to: number;
  bpm: number;
  isTraining: boolean;
  /** When the player stopped it before the end. */
  stoppedAt: number | null;
  /** Once it is over, the delay it was judged with, and the devices it is the delay of. */
  judgedWith: { delay: number; key: string } | null;
}

/** Time the listener takes to be sure of a note, in seconds. */
const LISTEN_SEC = 0.35;
const UPDATE_MS = 100;
/** Time to read how the pass went before the next count-in. */
const PASS_PAUSE_MS = 1200;
const CALIBRATION_BPM = 90;
/** The first ones only give the tempo. */
const CALIBRATION_LEAD = 4;
const CALIBRATION_CLICKS = 12;

const NO_VERDICTS: ScoreVerdicts = {};

/** Verdicts by measure, keeping the objects of the measures where nothing changed. */
export function toVerdicts(
  judgements: readonly Judgement[],
  measureOf: ReadonlyMap<string, number>,
  previous: ScoreVerdicts,
): ScoreVerdicts {
  const next: Record<number, Record<string, Verdict>> = {};
  for (const { note, verdict } of judgements) {
    if (!verdict) continue;
    for (const id of note.eventIds) {
      const measure = measureOf.get(id);
      if (measure !== undefined) (next[measure] ??= {})[id] = verdict;
    }
  }
  const isSame = (a: Record<string, Verdict>, b: Readonly<Record<string, Verdict>> = {}) => {
    const ids = Object.keys(a);
    return ids.length === Object.keys(b).length && ids.every((id) => a[id] === b[id]);
  };
  let changed = Object.keys(next).length !== Object.keys(previous).length;
  const kept = Object.fromEntries(
    Object.entries(next).map(([key, verdicts]) => {
      const before = previous[Number(key)];
      if (isSame(verdicts, before)) return [key, before];
      changed = true;
      return [key, verdicts];
    }),
  );
  return changed ? kept : previous;
}

export interface Assessment {
  phase: AssessmentPhase;
  error: string | null;
  devices: InputDevice[];
  settings: AssessmentSettings;
  changeSettings: (changes: Partial<AssessmentSettings>) => void;
  /** Delay in use, in seconds, and whether it was measured or only estimated. */
  delay: number;
  isCalibrated: boolean;
  /** The delay was measured with this input, but through another output. */
  outputChanged: boolean;
  setDelay: (delay: number) => void;
  open: (deviceId?: string) => void;
  calibrate: () => void;
  /** Undefined until a calibration ends; null when it did not work. */
  calibration: { delay: number; spread: number } | null | undefined;
  /** What is coming in right now, for the meter. */
  readInput: () => { level: number; pitch: number | null };
  start: () => void;
  /** Ends the take or the calibration under way. */
  stop: () => void;
  /** Verdicts to paint on the score. */
  verdicts: ScoreVerdicts;
  /** The take so far, while it is played. */
  live: LiveValue<Alignment | null>;
  report: TakeReport | null;
  /** Counts the usual delay of the last take as being of the equipment, and judges it again. */
  discountBias: () => void;
  /** Whether the player left the take of the report out of the progress. */
  isDiscarded: boolean;
  toggleDiscarded: () => void;
  training: TrainingStatus | null;
  startTraining: () => void;
  resumeTraining: () => void;
  endTraining: () => void;
  /** Whether a click on the score would get in the way. */
  isBusy: boolean;
  /** Whether tempo and loop belong to the assessment for now, and must not be changed. */
  locksTempo: boolean;
}

/** Listens to the player and compares what they play with the open study. */
export function useAssessment(
  studyId: string | null,
  doc: EpartDocument | null,
  playback: UsePlaybackReturn,
  /** Closing the panel turns the input off. */
  active: boolean,
): Assessment {
  const { engine } = playback;
  const [settings, storeSettings] = useStored('epart-assessment-v1', DEFAULT_SETTINGS);
  const [phase, setPhase] = useState<AssessmentPhase>('off');
  const [error, setError] = useState<string | null>(null);
  const [devices, setDevices] = useState<InputDevice[]>([]);
  const [output, setOutput] = useState('');
  const [input, setInput] = useState<AudioInput | null>(null);
  const [calibration, setCalibration] = useState<Assessment['calibration']>(undefined);
  const [verdicts, setVerdicts] = useState<ScoreVerdicts>(NO_VERDICTS);
  // Judged again ten times a second: as a state, it would draw the whole app each time
  const [live] = useState(() => createLiveValue<Alignment | null>(null));
  const [report, setReport] = useState<TakeReport | null>(null);
  const [training, setTraining] = useState<TrainingStatus | null>(null);

  const listenerRef = useRef<NoteListener | null>(null);
  /** Where the notes heard go: to a take, to a calibration or nowhere. */
  const onNoteRef = useRef<(note: HeardNote) => void>(() => {});
  const takeRef = useRef<Take | null>(null);
  const timerRef = useRef<number | undefined>(undefined);
  /** Whether the clicks of a calibration, all scheduled at once, may still be sounding. */
  const isClickingRef = useRef(false);
  /** Tempo and loop from before the training, to put them back. */
  const beforeTrainingRef = useRef<{ bpm: number; loop: LoopConfig } | null>(null);
  const inputRef = useRef(input);
  inputRef.current = input;
  /** Tells a request to open an input from the ones that came after it. */
  const openingRef = useRef(0);

  const inputKey = input?.key ?? settings.deviceId ?? '';
  const currentKey = delayKey(inputKey, output);
  const measured = settings.delays[currentKey];
  const outputChanged = measured === undefined && hasDelay(settings.delays, inputKey);
  const delay = measured ?? input?.estimatedDelay ?? 0;
  const tolerance = TOLERANCE_SEC[settings.tolerance] ?? TOLERANCE_SEC.normal;
  // The timers read these when they fire
  const judgingRef = useRef({ delay, key: currentKey, tolerance });
  judgingRef.current = { delay, key: currentKey, tolerance };

  const range = doc?.instrumentProfile.range;
  const sensitivity = SENSITIVITY[settings.sensitivity] ?? 1;
  const measureOf = useMemo(
    () => new Map(doc?.measures.flatMap((m) => m.events.map((e) => [e.id, m.index] as const)) ?? []),
    [doc],
  );

  useEffect(() => {
    if (!input || !range) return;
    listenerRef.current = new NoteListener(engine.getContext().sampleRate, {
      range,
      sensitivity,
      onNote: (note) => onNoteRef.current(note),
    });
    return () => {
      listenerRef.current = null;
    };
  }, [input, engine, range?.low, range?.high, sensitivity]);

  const changeSettings = useCallback(
    (changes: Partial<AssessmentSettings>) => storeSettings((prev) => ({ ...prev, ...changes })),
    [storeSettings],
  );

  const setDelay = (next: number, key = currentKey) => {
    storeSettings((prev) => ({ ...prev, delays: { ...prev.delays, [key]: next } }));
  };

  const readDevices = useCallback(async () => {
    const request = openingRef.current;
    const found = await listDevices().catch(() => null);
    if (!found || openingRef.current !== request) return;
    setDevices((prev) =>
      JSON.stringify(prev) === JSON.stringify(found.inputs) ? prev : found.inputs,
    );
    setOutput(found.output);
  }, []);

  /** Forgets the take or the calibration under way, if any, without judging it. */
  const drop = useCallback(() => {
    window.clearTimeout(timerRef.current);
    if (isClickingRef.current) engine.stop();
    isClickingRef.current = false;
    takeRef.current = null;
    onNoteRef.current = () => {};
    engine.onMeasureScheduled = null;
    engine.silenceLead(false);
    live.set(null);
  }, [engine, live]);

  const closeInput = useCallback(() => {
    openingRef.current += 1;
    inputRef.current?.close();
    setInput(null);
    setPhase('off');
  }, []);

  const open = (wanted: string | null = settings.deviceId) => {
    closeInput();
    drop();
    setError(null);
    setPhase('opening');
    const request = openingRef.current;
    const isCurrent = () => openingRef.current === request;
    const feed = (samples: Float32Array, time: number) => listenerRef.current?.push(samples, time);
    const lost = () => {
      if (!isCurrent()) return;
      playback.pause();
      drop();
      closeInput();
      setTraining((prev) => prev && { ...prev, paused: !prev.finished });
      setError('A entrada de áudio foi desconectada. Ligue-a e tente de novo.');
    };
    const ctx = engine.getContext();
    openInput(ctx, wanted, feed, lost)
      .catch((reason: unknown) => {
        // The one used last time may be unplugged: any other will do
        const isGone =
          reason instanceof DOMException &&
          ['OverconstrainedError', 'NotFoundError'].includes(reason.name);
        if (!wanted || !isGone) throw reason;
        return openInput(ctx, null, feed, lost);
      })
      .then(async (opened) => {
        if (!isCurrent()) return opened.close();
        // Before it is ready, so the first take already uses the delay of this output
        await readDevices();
        if (!isCurrent()) return opened.close();
        setInput(opened);
        setPhase('ready');
        const { deviceId, key } = opened;
        storeSettings((prev) => ({
          ...prev,
          deviceId,
          delays: adoptDelays(prev.delays, deviceId, key),
        }));
      })
      .catch((reason: unknown) => {
        if (!isCurrent()) return;
        setPhase('off');
        setError(inputErrorMessage(reason));
      });
  };

  // Not in the middle of a take, which has to be judged with a single delay. A timer because
  // browsers do not always tell when only the default output changes.
  const canReadDevices = phase === 'ready';
  useEffect(() => {
    if (!canReadDevices) return;
    const read = () => void readDevices();
    const timer = window.setInterval(read, OUTPUT_CHECK_MS);
    navigator.mediaDevices.addEventListener('devicechange', read);
    return () => {
      window.clearInterval(timer);
      navigator.mediaDevices.removeEventListener('devicechange', read);
    };
  }, [canReadDevices, readDevices]);

  const { pause, tryOut } = playback;
  const isLoaded = doc !== null;
  const restoreTempo = useCallback(() => {
    // The player may have gone on to something else, which has a tempo of its own
    if (!isLoaded) return;
    if (beforeTrainingRef.current) tryOut(beforeTrainingRef.current);
    beforeTrainingRef.current = null;
  }, [tryOut, isLoaded]);

  // Another study, or an edit to this one: what was heard no longer matches the score
  const lastStudyRef = useRef(studyId);
  useEffect(() => {
    drop();
    setVerdicts(NO_VERDICTS);
    setReport(null);
    setTraining(null);
    // Another study has already loaded its own tempo
    if (lastStudyRef.current !== studyId) beforeTrainingRef.current = null;
    lastStudyRef.current = studyId;
    restoreTempo();
    setPhase((prev) => (prev === 'off' || prev === 'opening' ? prev : 'ready'));
  }, [studyId, doc, drop, restoreTempo]);

  useEffect(() => {
    if (active) return;
    if (phase === 'playing') pause();
    drop();
    closeInput();
    restoreTempo();
    setVerdicts(NO_VERDICTS);
    setReport(null);
    setTraining(null);
    setCalibration(undefined);
    setError(null);
    // Only when the panel closes
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active]);

  useEffect(
    () => () => {
      drop();
      closeInput();
    },
    [drop, closeInput],
  );

  const judge = (take: Take, now: number): Alignment => {
    const { tolerance: allowed } = judgingRef.current;
    const late = (take.judgedWith ?? judgingRef.current).delay;
    const heard = take.heard
      .map((note) => ({ ...note, time: note.time - late }))
      .sort((a, b) => a.time - b.time);
    const { start, end } = musicSpan(take.played, take.quarterBeats);
    return align(expectedNotes(take.score, take.played), heard, {
      tolerance: allowed,
      now,
      during: { start, end: Math.min(end, take.stoppedAt ?? Infinity) },
    });
  };

  const show = (alignment: Alignment) =>
    setVerdicts((prev) => toVerdicts(alignment.judgements, measureOf, prev));

  // While it plays, everything is judged again as more is heard
  const isListening = phase === 'playing' || phase === 'judging';
  useEffect(() => {
    if (!isListening) return;
    const timer = window.setInterval(() => {
      const take = takeRef.current;
      if (!take) return;
      const heardUntil = engine.getContext().currentTime - judgingRef.current.delay - LISTEN_SEC;
      const alignment = judge(take, Math.min(heardUntil, take.stoppedAt ?? Infinity));
      live.set(alignment);
      show(alignment);
    }, UPDATE_MS);
    return () => window.clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isListening, engine]);

  const beginTake = (loop: LoopConfig, bpm: number, isTraining: boolean) => {
    if (!doc || !input) return;
    drop();
    const last = Math.max(0, doc.measures.length - 1);
    const take: Take = {
      id: newId(Date.now()),
      score: scoreNotes(doc),
      played: [],
      quarterBeats: doc.time.quarterBeats,
      heard: [],
      from: loop.enabled ? loop.startMeasure : 0,
      to: loop.enabled ? Math.min(loop.endMeasure, last) : last,
      bpm: Math.round(soundingBpm(bpm, playback.timeScale)),
      isTraining,
      stoppedAt: null,
      judgedWith: null,
    };
    takeRef.current = take;
    onNoteRef.current = (note) => take.heard.push(note);
    setError(null);
    setReport(null);
    setCalibration(undefined);
    setVerdicts(NO_VERDICTS);
    playback.stop();
    engine.silenceLead(!settings.hearLead);
    engine.onMeasureScheduled = (measure) => take.played.push(measure);
    playback.play(take.from, { forceCountIn: true, once: true });
    setPhase('playing');
  };

  const save = (take: Take, result: TakeReport) => {
    if (!studyId) return;
    practiceStore().change((data) =>
      recordTake(data, take.id, {
        studyId,
        at: Date.now(),
        bpm: take.bpm,
        from: take.from,
        to: Math.max(take.from, ...result.measures.map((m) => m.measureIndex)),
        notes: result.notes,
        ...result.counts,
        extras: result.extras,
        ...(result.bias === null ? {} : { bias: Math.round(result.bias * 1000) }),
        weak: weakMeasures(result)
          .slice(0, MAX_WEAK)
          .map((m) => m.measureIndex),
      }),
    );
  };

  const playPass = (next: Training) => {
    const { start, end } = next.segments[next.current];
    const loop = { enabled: true, startMeasure: start, endMeasure: end };
    playback.tryOut({ bpm: next.bpm, loop });
    beginTake(loop, next.bpm, true);
  };

  const finishTake = () => {
    const take = takeRef.current;
    if (!take) return;
    listenerRef.current?.flush();
    const { delay: late, key } = judgingRef.current;
    take.judgedWith = { delay: late, key };
    const alignment = judge(take, take.stoppedAt ?? Infinity);
    const result = buildReport(alignment);
    drop();
    show(alignment);
    setPhase('ready');

    if (!take.isTraining) {
      // Stopped during the count-in: there is nothing to tell
      if (result.notes === 0) return;
      takeRef.current = take;
      setReport(result);
      save(take, result);
      return;
    }
    if (!training) return;
    if (take.stoppedAt !== null || result.notes === 0) {
      setTraining({ ...training, paused: true });
      return;
    }
    const { training: next, step } = afterPass(training, result.precision);
    const finished = step === 'finished';
    setTraining({ ...next, last: { step, precision: result.precision }, paused: false, finished });
    if (finished) restoreTempo();
    else timerRef.current = window.setTimeout(() => latestRef.current.playPass(next), PASS_PAUSE_MS);
  };

  const finishCalibration = (clicks: number[], attacks: number[]) => {
    drop();
    const result = measureDelay(clicks, attacks);
    setCalibration(result);
    if (result) setDelay(result.delay);
    setPhase('ready');
  };

  // The timers outlive the render that set them
  const latestRef = useRef({ playPass, finishTake });
  latestRef.current = { playPass, finishTake };

  // The music ended, or the player stopped it
  const { status } = playback;
  useEffect(() => {
    const take = takeRef.current;
    if (phase !== 'playing' || status === 'playing' || !take) return;
    const now = engine.getContext().currentTime;
    const last = take.played[take.played.length - 1];
    const { end } = musicSpan(take.played, take.quarterBeats);
    const isComplete = last?.measureIndex === take.to && now >= end - 0.05;
    if (!isComplete) take.stoppedAt = now;
    setPhase('judging');
    const wait = judgingRef.current.delay + LISTEN_SEC + (isComplete ? REACH_SEC : 0);
    timerRef.current = window.setTimeout(() => latestRef.current.finishTake(), wait * 1000);
  }, [phase, status, engine]);

  const calibrate = () => {
    if (!input) return;
    drop();
    setCalibration(undefined);
    setReport(null);
    setPhase('calibrating');
    const attacks: number[] = [];
    onNoteRef.current = ({ kind, time, level }) => {
      if (kind === 'attack' && level > -24) attacks.push(time);
    };
    playback.stop();
    const times = engine.playClicks(CALIBRATION_BPM, CALIBRATION_LEAD + CALIBRATION_CLICKS);
    isClickingRef.current = true;
    const wait = times[times.length - 1] - engine.getContext().currentTime + 0.5 + LISTEN_SEC;
    timerRef.current = window.setTimeout(
      () => finishCalibration(times.slice(CALIBRATION_LEAD), attacks),
      wait * 1000,
    );
  };

  const stop = () => {
    if (phase === 'calibrating') {
      drop();
      setPhase('ready');
    } else if (phase === 'playing') {
      playback.stop();
    }
  };

  const start = () => {
    // With tempo and loop still those of a training, there is only it to go on with
    if (training && !training.finished) return resumeTraining();
    setTraining(null);
    beginTake(playback.loop, playback.bpm, false);
  };

  const startTraining = () => {
    const plan = report && planTraining(report, playback.bpm);
    if (!plan) return;
    beforeTrainingRef.current = { bpm: playback.bpm, loop: playback.loop };
    setTraining({ ...plan, last: null, paused: false, finished: false });
    playPass(plan);
  };

  const resumeTraining = () => {
    if (!training || training.finished || phase !== 'ready') return;
    setTraining({ ...training, paused: false });
    playPass(training);
  };

  const endTraining = () => {
    if (phase === 'playing') playback.stop();
    drop();
    restoreTempo();
    setTraining(null);
    setVerdicts(NO_VERDICTS);
    setPhase((prev) => (prev === 'off' ? prev : 'ready'));
  };

  const discountBias = () => {
    const take = takeRef.current;
    if (!take?.judgedWith || !report?.bias) return;
    // Another output may be in use by now
    const { delay: late, key } = take.judgedWith;
    take.judgedWith = { delay: late + report.bias, key };
    setDelay(take.judgedWith.delay, key);
    const alignment = judge(take, take.stoppedAt ?? Infinity);
    const result = buildReport(alignment);
    show(alignment);
    setReport(result);
    save(take, result);
  };

  const { takes } = usePractice();
  const reportedId = report ? takeRef.current?.id : undefined;
  const isDiscarded = Boolean(reportedId && takes[reportedId]?.discarded);
  const toggleDiscarded = () => {
    if (reportedId) practiceStore().change((data) => discardTake(data, reportedId, !isDiscarded));
  };

  const isBusy =
    phase === 'calibrating' ||
    phase === 'playing' ||
    phase === 'judging' ||
    Boolean(training && !training.paused && !training.finished);

  return {
    phase,
    error,
    devices,
    settings,
    changeSettings,
    delay,
    isCalibrated: measured !== undefined,
    outputChanged,
    setDelay,
    open,
    calibrate,
    calibration,
    readInput: useCallback(
      () => ({
        level: listenerRef.current?.level ?? -Infinity,
        pitch: listenerRef.current?.pitch ?? null,
      }),
      [],
    ),
    start,
    stop,
    verdicts,
    live,
    report,
    discountBias,
    isDiscarded,
    toggleDiscarded,
    training,
    startTraining,
    resumeTraining,
    endTraining,
    isBusy,
    locksTempo: isBusy || Boolean(training && !training.finished),
  };
}
