import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  EpartDocument,
  GuideBassMode,
  RhythmTrainingMode,
  TimeScaleMultiplier,
} from '@epart/core';
import {
  AudioEngine,
  type LoopConfig,
  type MixerState,
  type PlaybackSnapshot,
  type PlayOptions,
  type RampConfig,
} from '../audio/AudioEngine';
import { changeSettings } from '../practice-data';
import { practiceStore } from '../practice-store';
import {
  applyStored,
  changesFrom,
  defaultSettings,
  type StudySettings,
} from '../study-settings';

const COUNT_IN_STORAGE_KEY = 'epart-count-in-v1';

function loadStoredCountIn(): boolean {
  try {
    const raw = window.localStorage.getItem(COUNT_IN_STORAGE_KEY);
    if (raw === 'false') return false;
    if (raw === 'true') return true;
  } catch {
    // ignore storage errors
  }
  return true;
}

export interface UsePlaybackOptions {
  onLoopWrap?: (iteration: number) => void;
  /** When true, document updates keep playback running seamlessly (e.g. key rotation). */
  preservePlaybackOnDocChange?: boolean;
  /** Keeps tempo, loop, ramp and mixer of each study between visits. */
  rememberSettings?: boolean;
}

export interface UsePlaybackReturn {
  snapshot: PlaybackSnapshot;
  bpm: number;
  setBpm: (bpm: number) => void;
  timeScale: TimeScaleMultiplier;
  setTimeScale: (scale: TimeScaleMultiplier) => void;
  countIn: boolean;
  setCountIn: (enabled: boolean) => void;
  rhythmMode: RhythmTrainingMode;
  setRhythmMode: (mode: RhythmTrainingMode) => void;
  fillsEnabled: boolean;
  setFillsEnabled: (enabled: boolean) => void;
  guideBassMode: GuideBassMode;
  setGuideBassMode: (mode: GuideBassMode) => void;
  loop: LoopConfig;
  setLoop: (next: LoopConfig) => void;
  ramp: RampConfig;
  setRamp: (next: RampConfig) => void;
  mixer: MixerState;
  setMixer: (next: MixerState) => void;
  /** Puts the mixer back to what the study asks for; undefined when it already is. */
  resetMixer?: () => void;
  /** Changes tempo and loop for now, without remembering them as settings of the study. */
  tryOut: (settings: Pick<StudySettings, 'bpm' | 'loop'>) => void;
  /** What makes the sound, for those who need its clock. */
  engine: AudioEngine;
  play: (fromMeasure?: number, options?: PlayOptions) => void;
  pause: () => void;
  stop: () => void;
  togglePlayPause: () => void;
  /** Goes to a measure or, with a beat (in quarters), to a place inside it. */
  seekMeasure: (measureIndex: number, beat?: number) => void;
}

const DEFAULT_MIXER: MixerState = {
  bass: 0.85,
  comp: 0.72,
  drums: 0.65,
  recording: 0.8,
  muteBass: false,
  muteComp: false,
  muteDrums: false,
  muteRecording: false,
};

export function usePlayback(
  doc: EpartDocument | null,
  studyKey: string,
  options: UsePlaybackOptions = {},
): UsePlaybackReturn {
  const engineRef = useRef<AudioEngine | null>(null);
  const onLoopWrapRef = useRef(options.onLoopWrap);
  onLoopWrapRef.current = options.onLoopWrap;

  const [bpm, setBpmState] = useState(80);
  const [timeScale, setTimeScaleState] = useState<TimeScaleMultiplier>(1);
  const [countIn, setCountInState] = useState<boolean>(loadStoredCountIn);
  const [rhythmMode, setRhythmModeState] = useState<RhythmTrainingMode>('normal');
  const [fillsEnabled, setFillsEnabledState] = useState<boolean>(true);
  // What the player chose, as opposed to what the open study asks for
  const preferredRef = useRef({ countIn, fills: fillsEnabled });
  const [guideBassMode, setGuideBassModeState] = useState<GuideBassMode>('off');
  const [loop, setLoopState] = useState<LoopConfig>({
    enabled: true,
    startMeasure: 0,
    endMeasure: 0,
  });
  const [ramp, setRampState] = useState<RampConfig>({
    enabled: false,
    stepBpm: 5,
    targetBpm: 120,
  });
  const [mixer, setMixerState] = useState<MixerState>(DEFAULT_MIXER);
  const [snapshot, setSnapshot] = useState<PlaybackSnapshot>({
    status: 'stopped',
    isCountingIn: false,
    countInBeat: 0,
    currentMeasureIndex: 0,
    currentBeat: 0,
    activeEventId: null,
    activeEvent: null,
    activeLeftEvent: null,
    nextEvent: null,
    activeChord: undefined,
    nextChord: undefined,
    isApproachingNextChord: false,
    currentBpm: 80,
    effectiveBpm: 80,
    timeScale: 1,
    loopIteration: 1,
    soundfontStatus: 'idle',
  });

  // Only called by the player's own changes: the tempo a ramp reaches is not a setting
  const rememberRef = useRef<(changed: Partial<StudySettings>) => void>(() => {});
  const defaults = doc && defaultSettings(doc, guideBassMode !== 'off');
  rememberRef.current = (changed) => {
    if (defaults && options.rememberSettings) {
      const changes = changesFrom(defaults, changed);
      practiceStore().change((data) => changeSettings(data, studyKey, changes, Date.now()));
    }
  };

  // Lazily instantiate engine once
  if (!engineRef.current) {
    engineRef.current = new AudioEngine({
      onBpmChange: (nextBpm) => {
        setBpmState(nextBpm);
      },
      onStatusChange: () => {
        if (engineRef.current) {
          setSnapshot(engineRef.current.getSnapshot());
        }
      },
      onLoopWrap: (iteration) => {
        onLoopWrapRef.current?.(iteration);
      },
    });
  }

  const lastStudyKeyRef = useRef<string>('');

  // Dispose on unmount
  useEffect(() => {
    const engine = engineRef.current;
    return () => {
      engine?.dispose();
      // Mounting again, as React's strict mode does, must load the study from scratch
      lastStudyKeyRef.current = '';
    };
  }, []);

  // Re-initialize document defaults when study changes or hot-reloads
  const lastMaxMeasureIdxRef = useRef<number>(0);
  const lastCompRef = useRef<string>('rhodes');
  useEffect(() => {
    const engine = engineRef.current;
    if (!engine) return;

    const isNewStudy = lastStudyKeyRef.current !== studyKey;
    const prevMaxIdx = lastMaxMeasureIdxRef.current;
    const prevComp = lastCompRef.current;
    // A study that cannot be read yet still has to load its settings once it is fixed
    if (doc) lastStudyKeyRef.current = studyKey;

    const preservePlayback = !isNewStudy && Boolean(options.preservePlaybackOnDocChange);
    const { currentMeasureIndex } = engine.getSnapshot();
    const cuedBeat = engine.getCuedBeat();
    engine.setDocument(doc, { preservePlayback });
    // An edit to the open study does not lose the place
    if (!isNewStudy && engine.getStatus() !== 'playing') {
      engine.seekMeasure(currentMeasureIndex, cuedBeat);
    }

    if (doc) {
      const maxIdx = Math.max(0, doc.measures.length - 1);
      lastMaxMeasureIdxRef.current = maxIdx;
      lastCompRef.current = doc.backing.comp;

      if (isNewStudy) {
        const settings = applyStored(
          defaultSettings(doc, guideBassMode !== 'off'),
          (options.rememberSettings && practiceStore().get().settings[studyKey]?.value) || {},
        );
        setBpmState(settings.bpm);
        engine.setBpm(settings.bpm);
        setLoopState(settings.loop);
        engine.setLoop(settings.loop);
        engine.seekMeasure(settings.loop.enabled ? settings.loop.startMeasure : 0);
        setRampState(settings.ramp);
        engine.setRamp(settings.ramp);
        setMixerState(settings.mixer);
        engine.setMixer(settings.mixer);

        const nextCountIn = doc.backing.count_in ?? preferredRef.current.countIn;
        setCountInState(nextCountIn);
        engine.setCountIn(nextCountIn);

        const nextFills = doc.backing.fills ?? preferredRef.current.fills;
        setFillsEnabledState(nextFills);
        engine.setFillsEnabled(nextFills);
      } else {
        setLoopState((prev) => {
          const wasFullPiece = prev.startMeasure === 0 && prev.endMeasure === prevMaxIdx;
          const clamped: LoopConfig = wasFullPiece
            ? { enabled: prev.enabled, startMeasure: 0, endMeasure: maxIdx }
            : {
                enabled: prev.enabled,
                startMeasure: Math.min(prev.startMeasure, maxIdx),
                endMeasure: Math.min(Math.max(prev.endMeasure, prev.startMeasure), maxIdx),
              };
          engine.setLoop(clamped);
          return clamped;
        });

        let effectiveMixer = mixer;
        if (prevComp === 'none' && doc.backing.comp !== 'none' && mixer.muteComp) {
          effectiveMixer = { ...mixer, muteComp: false };
          setMixerState(effectiveMixer);
        } else if (prevComp !== 'none' && doc.backing.comp === 'none' && !mixer.muteComp) {
          effectiveMixer = { ...mixer, muteComp: true };
          setMixerState(effectiveMixer);
        }

        engine.setBpm(bpm);
        engine.setMixer(effectiveMixer);
        engine.setRamp(ramp);
        engine.setCountIn(countIn);
      }

      engine.setTimeScale(timeScale);
      engine.setRhythmMode(rhythmMode);
      engine.setGuideBassMode(guideBassMode);
    }

    setSnapshot(engine.getSnapshot());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [doc, studyKey]);

  // requestAnimationFrame loop while playing for smooth 60fps cursor & fretboard sync
  useEffect(() => {
    if (snapshot.status !== 'playing') return;
    let rafId = 0;

    const tick = () => {
      if (engineRef.current) {
        const next = engineRef.current.getSnapshot();
        setSnapshot(next);
        if (next.status === 'playing') {
          rafId = window.requestAnimationFrame(tick);
        }
      }
    };

    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
  }, [snapshot.status]);

  const setBpm = useCallback((nextBpm: number) => {
    setBpmState(nextBpm);
    engineRef.current?.setBpm(nextBpm);
    rememberRef.current({ bpm: nextBpm });
  }, []);

  const setTimeScale = useCallback((scale: TimeScaleMultiplier) => {
    setTimeScaleState(scale);
    engineRef.current?.setTimeScale(scale);
    if (engineRef.current) {
      setSnapshot(engineRef.current.getSnapshot());
    }
  }, []);

  const setCountIn = useCallback((enabled: boolean) => {
    preferredRef.current.countIn = enabled;
    try {
      window.localStorage.setItem(COUNT_IN_STORAGE_KEY, String(enabled));
    } catch {
      // ignore storage errors
    }
    setCountInState(enabled);
    engineRef.current?.setCountIn(enabled);
  }, []);

  const setRhythmMode = useCallback((mode: RhythmTrainingMode) => {
    setRhythmModeState(mode);
    engineRef.current?.setRhythmMode(mode);
  }, []);

  const setFillsEnabled = useCallback((enabled: boolean) => {
    preferredRef.current.fills = enabled;
    setFillsEnabledState(enabled);
    engineRef.current?.setFillsEnabled(enabled);
  }, []);

  const setGuideBassMode = useCallback((mode: GuideBassMode) => {
    setGuideBassModeState(mode);
    engineRef.current?.setGuideBassMode(mode);
    // Automatically unmute bass when enabling Guide Bass in Backing Mode so user hears it immediately
    if (mode !== 'off') {
      setMixerState((prev) => {
        const next: MixerState = {
          ...prev,
          bass: prev.bass > 0 ? prev.bass : 0.8,
          muteBass: false,
        };
        engineRef.current?.setMixer(next);
        return next;
      });
    }
  }, []);

  const setLoop = useCallback((next: LoopConfig) => {
    setLoopState(next);
    engineRef.current?.setLoop(next);
    rememberRef.current({ loop: next });
  }, []);

  const setRamp = useCallback((next: RampConfig) => {
    setRampState(next);
    engineRef.current?.setRamp(next);
    rememberRef.current({ ramp: next });
  }, []);

  const setMixer = useCallback((next: MixerState) => {
    setMixerState(next);
    engineRef.current?.setMixer(next);
    rememberRef.current({ mixer: next });
  }, []);

  const tryOut = useCallback((settings: Pick<StudySettings, 'bpm' | 'loop'>) => {
    setBpmState(settings.bpm);
    engineRef.current?.setBpm(settings.bpm);
    setLoopState(settings.loop);
    engineRef.current?.setLoop(settings.loop);
  }, []);

  const play = useCallback((fromMeasure?: number, playOptions?: PlayOptions) => {
    const engine = engineRef.current;
    if (!engine) return;
    engine.play(fromMeasure, playOptions);
    setSnapshot(engine.getSnapshot());
  }, []);

  const pause = useCallback(() => {
    const engine = engineRef.current;
    if (!engine) return;
    engine.pause();
    setSnapshot(engine.getSnapshot());
  }, []);

  const stop = useCallback(() => {
    const engine = engineRef.current;
    if (!engine) return;
    engine.stop();
    setSnapshot(engine.getSnapshot());
  }, []);

  const togglePlayPause = useCallback(() => {
    const engine = engineRef.current;
    if (!engine) return;
    if (engine.getStatus() === 'playing') {
      engine.pause();
    } else {
      engine.play();
    }
    setSnapshot(engine.getSnapshot());
  }, []);

  const seekMeasure = useCallback((measureIndex: number, beat?: number) => {
    const engine = engineRef.current;
    if (!engine) return;
    engine.seekMeasure(measureIndex, beat);
    setSnapshot(engine.getSnapshot());
  }, []);

  return {
    snapshot,
    bpm,
    setBpm,
    timeScale,
    setTimeScale,
    countIn,
    setCountIn,
    rhythmMode,
    setRhythmMode,
    fillsEnabled,
    setFillsEnabled,
    guideBassMode,
    setGuideBassMode,
    loop,
    setLoop,
    ramp,
    setRamp,
    mixer,
    setMixer,
    resetMixer:
      defaults && changesFrom(defaults, { mixer }).mixer
        ? () => setMixer(defaults.mixer)
        : undefined,
    tryOut,
    engine: engineRef.current,
    play,
    pause,
    stop,
    togglePlayPause,
    seekMeasure,
  };
}
