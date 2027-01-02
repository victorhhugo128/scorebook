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
  type PlaybackStatus,
  type PlayOptions,
  type RampConfig,
} from '../audio/AudioEngine';
import { clampBpm } from '../audio/tempo';
import { changeSettings } from '../practice-data';
import { createPlaybackStore, type PlaybackStore } from '../playback-store';
import { practiceStore } from '../practice-store';
import {
  applyStored,
  changesFrom,
  defaultSettings,
  type StudySettings,
} from '../study-settings';
import { usePlaybackValue } from './usePlaybackValue';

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
  /**
   * Keeps tempo, loop, ramp and mixer of each study between visits. Without it, loop, ramp and
   * mixer only wait in memory for the player to come back.
   */
  rememberSettings?: boolean;
  /** Told of the settings the player changes, and not of the tempo a ramp reaches. */
  onSettingsChange?: (changed: Partial<StudySettings>) => void;
}

export interface UsePlaybackReturn {
  /** Where the music is, for each component to follow only what it shows. */
  store: PlaybackStore;
  /** Changes only when the music starts, pauses or stops, never on every frame. */
  status: PlaybackStatus;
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
  /**
   * Turns the guide bass on for a while, if it is off, and gives it back as it was. From the moment
   * the player picks one, or another study opens, there is nothing to give back.
   */
  lendGuideBass: (lend: boolean) => void;
  loop: LoopConfig;
  setLoop: (next: LoopConfig) => void;
  ramp: RampConfig;
  setRamp: (next: RampConfig) => void;
  mixer: MixerState;
  setMixer: (next: MixerState) => void;
  /** Puts the mixer back to what the study asks for; undefined when it already is. */
  resetMixer?: () => void;
  /** Changes tempo, loop or both for now, without remembering them as settings of the study. */
  tryOut: (settings: Partial<Pick<StudySettings, 'bpm' | 'loop'>>) => void;
  /** Changes the loop that waits for the player in the study they have just left. */
  setLoopOfLeft: (loop: LoopConfig) => void;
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
  const storeRef = useRef<PlaybackStore | null>(null);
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
  /** While the guide bass is lent, whether the bass was muted before. */
  const lentBassRef = useRef<{ muteBass: boolean } | null>(null);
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

  // Only called by the player's own changes: the tempo a ramp reaches is not a setting
  const rememberRef = useRef<(changed: Partial<StudySettings>) => void>(() => {});
  const defaults = doc && defaultSettings(doc, guideBassMode !== 'off');
  rememberRef.current = (changed) => {
    options.onSettingsChange?.(changed);
    if (defaults && options.rememberSettings) {
      const changes = changesFrom(defaults, changed);
      practiceStore().change((data) => changeSettings(data, studyKey, changes, Date.now()));
    }
  };

  // Lazily instantiate engine once
  if (!engineRef.current || !storeRef.current) {
    const engine = new AudioEngine({
      onBpmChange: (nextBpm) => {
        setBpmState(nextBpm);
      },
      onStatusChange: () => store.refresh(),
      onLoopWrap: (iteration) => {
        onLoopWrapRef.current?.(iteration);
      },
    });
    const store = createPlaybackStore(() => engine.getSnapshot());
    engineRef.current = engine;
    storeRef.current = store;
  }
  const store = storeRef.current;
  const status = usePlaybackValue(store, (now) => now.status);

  const lastStudyKeyRef = useRef<string>('');
  /** Whether the settings of the open study are only kept in memory. */
  const inMemoryRef = useRef(false);
  /** How the last of those studies was left. */
  const leftRef = useRef<{ key: string; settings: Omit<StudySettings, 'bpm'> } | null>(null);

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
    // A study that cannot be read yet still has to load its settings once it is fixed. With no
    // study at all, the next one is new even if it has the name of the last
    if (isNewStudy && lastStudyKeyRef.current && inMemoryRef.current) {
      const lent = lentBassRef.current;
      leftRef.current = {
        key: lastStudyKeyRef.current,
        settings: { loop, ramp, mixer: lent ? { ...mixer, muteBass: lent.muteBass } : mixer },
      };
    }
    if (doc || !studyKey) {
      lastStudyKeyRef.current = studyKey;
      inMemoryRef.current = !options.rememberSettings;
    }

    const preservePlayback = !isNewStudy && Boolean(options.preservePlaybackOnDocChange);
    // A pause is of the study it was made in: the next one begins from the start, and so does this
    // one if it could not be read. An edit to it does not lose the place
    if (isNewStudy || !doc) engine.stop();
    else if (!preservePlayback) engine.pause();
    const { currentMeasureIndex } = engine.getSnapshot();
    const cuedBeat = engine.getCuedBeat();
    engine.setDocument(doc, { preservePlayback });
    if (!isNewStudy && engine.getStatus() !== 'playing') {
      engine.seekMeasure(currentMeasureIndex, cuedBeat);
    }

    // A guide bass that was lent is not for the study that opens now
    const guide = isNewStudy && lentBassRef.current ? 'off' : guideBassMode;
    if (isNewStudy) lentBassRef.current = null;
    if (guide !== guideBassMode) setGuideBassModeState(guide);

    if (doc) {
      const maxIdx = Math.max(0, doc.measures.length - 1);
      lastMaxMeasureIdxRef.current = maxIdx;
      lastCompRef.current = doc.backing.comp;

      if (isNewStudy) {
        const asked = defaultSettings(doc, guide !== 'off');
        const left = leftRef.current?.key === studyKey ? leftRef.current.settings : {};
        const settings = applyStored(
          asked,
          options.rememberSettings
            ? (practiceStore().get().settings[studyKey]?.value ?? {})
            : changesFrom(asked, left),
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
        // Not inside an update of the state, which may only run after another loop was set
        const wasFullPiece = loop.startMeasure === 0 && loop.endMeasure === prevMaxIdx;
        const clamped: LoopConfig = wasFullPiece
          ? { enabled: loop.enabled, startMeasure: 0, endMeasure: maxIdx }
          : {
              enabled: loop.enabled,
              startMeasure: Math.min(loop.startMeasure, maxIdx),
              endMeasure: Math.min(Math.max(loop.endMeasure, loop.startMeasure), maxIdx),
            };
        setLoopState(clamped);
        engine.setLoop(clamped);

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
      engine.setGuideBassMode(guide);
    }

    store.refresh();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [doc, studyKey]);

  const setBpm = useCallback((wanted: number) => {
    const nextBpm = clampBpm(wanted);
    setBpmState(nextBpm);
    engineRef.current?.setBpm(nextBpm);
    rememberRef.current({ bpm: nextBpm });
  }, []);

  const setTimeScale = useCallback((scale: TimeScaleMultiplier) => {
    setTimeScaleState(scale);
    engineRef.current?.setTimeScale(scale);
    store.refresh();
  }, [store]);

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
    lentBassRef.current = null;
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

  const lendGuideBass = (lend: boolean) => {
    const lent = lentBassRef.current;
    if (lend && !lent && guideBassMode === 'off') {
      setGuideBassMode('roots');
      lentBassRef.current = { muteBass: mixer.muteBass };
    } else if (!lend && lent) {
      setGuideBassMode('off');
      // Over the latest mixer, which another document may have just changed
      setMixerState((prev) => {
        const next: MixerState = { ...prev, muteBass: lent.muteBass };
        engineRef.current?.setMixer(next);
        return next;
      });
    }
  };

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

  const tryOut = useCallback<UsePlaybackReturn['tryOut']>((settings) => {
    if (settings.bpm !== undefined) {
      setBpmState(settings.bpm);
      engineRef.current?.setBpm(settings.bpm);
    }
    if (settings.loop) {
      setLoopState(settings.loop);
      engineRef.current?.setLoop(settings.loop);
    }
  }, []);

  const setLoopOfLeft = useCallback((next: LoopConfig) => {
    if (leftRef.current) leftRef.current.settings.loop = next;
  }, []);

  const play = useCallback((fromMeasure?: number, playOptions?: PlayOptions) => {
    const engine = engineRef.current;
    if (!engine) return;
    engine.play(fromMeasure, playOptions);
    store.refresh();
  }, [store]);

  const pause = useCallback(() => {
    const engine = engineRef.current;
    if (!engine) return;
    engine.pause();
    store.refresh();
  }, [store]);

  const stop = useCallback(() => {
    const engine = engineRef.current;
    if (!engine) return;
    engine.stop();
    store.refresh();
  }, [store]);

  const togglePlayPause = useCallback(() => {
    const engine = engineRef.current;
    if (!engine) return;
    if (engine.getStatus() === 'playing') {
      engine.pause();
    } else {
      engine.play();
    }
    store.refresh();
  }, [store]);

  const seekMeasure = useCallback((measureIndex: number, beat?: number) => {
    const engine = engineRef.current;
    if (!engine) return;
    engine.seekMeasure(measureIndex, beat);
    store.refresh();
  }, [store]);

  return {
    store,
    status,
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
    lendGuideBass,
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
    setLoopOfLeft,
    engine: engineRef.current,
    play,
    pause,
    stop,
    togglePlayPause,
    seekMeasure,
  };
}
