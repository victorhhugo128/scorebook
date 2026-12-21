import { useCallback, useEffect, useRef, useState } from 'react';
import type { EpartDocument } from '@epart/core';
import {
  AudioEngine,
  type LoopConfig,
  type MixerState,
  type PlaybackSnapshot,
  type RampConfig,
} from '../audio/AudioEngine';

export interface UsePlaybackReturn {
  snapshot: PlaybackSnapshot;
  bpm: number;
  setBpm: (bpm: number) => void;
  countIn: boolean;
  setCountIn: (enabled: boolean) => void;
  loop: LoopConfig;
  setLoop: (next: LoopConfig) => void;
  ramp: RampConfig;
  setRamp: (next: RampConfig) => void;
  mixer: MixerState;
  setMixer: (next: MixerState) => void;
  play: (fromMeasure?: number) => void;
  pause: () => void;
  stop: () => void;
  togglePlayPause: () => void;
  seekMeasure: (measureIndex: number) => void;
}

const DEFAULT_MIXER: MixerState = {
  bass: 0.85,
  comp: 0.72,
  drums: 0.65,
  muteBass: false,
  muteComp: false,
  muteDrums: false,
};

export function usePlayback(doc: EpartDocument | null, studyKey: string): UsePlaybackReturn {
  const engineRef = useRef<AudioEngine | null>(null);
  const [bpm, setBpmState] = useState(80);
  const [countIn, setCountInState] = useState(true);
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
    activeChord: undefined,
    currentBpm: 80,
    loopIteration: 1,
    soundfontStatus: 'idle',
  });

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
    });
  }

  // Dispose on unmount
  useEffect(() => {
    const engine = engineRef.current;
    return () => {
      engine?.dispose();
    };
  }, []);

  // Re-initialize document defaults when study changes or hot-reloads
  const lastStudyKeyRef = useRef<string>('');
  const lastMaxMeasureIdxRef = useRef<number>(0);
  const lastCompRef = useRef<string>('rhodes');
  useEffect(() => {
    const engine = engineRef.current;
    if (!engine) return;

    const isNewStudy = lastStudyKeyRef.current !== studyKey;
    const prevMaxIdx = lastMaxMeasureIdxRef.current;
    const prevComp = lastCompRef.current;
    lastStudyKeyRef.current = studyKey;

    engine.setDocument(doc);

    if (doc) {
      const maxIdx = Math.max(0, doc.measures.length - 1);
      lastMaxMeasureIdxRef.current = maxIdx;
      lastCompRef.current = doc.backing.comp;

      if (isNewStudy) {
        setBpmState(doc.tempo.default);
        const nextLoop: LoopConfig = {
          enabled: true,
          startMeasure: 0,
          endMeasure: maxIdx,
        };
        setLoopState(nextLoop);
        engine.setLoop(nextLoop);

        const nextRamp: RampConfig = {
          enabled: Boolean(doc.tempo.ramp_bpm),
          stepBpm: doc.tempo.ramp_bpm ?? 5,
          targetBpm: doc.tempo.max,
        };
        setRampState(nextRamp);
        engine.setRamp(nextRamp);

        const nextMixer: MixerState = {
          bass: doc.backing.mix.bass > 0 ? doc.backing.mix.bass : 0.85,
          comp: doc.backing.mix.comp > 0 ? doc.backing.mix.comp : 0.72,
          drums: doc.backing.mix.drums > 0 ? doc.backing.mix.drums : 0.65,
          muteBass: doc.backing.mix.bass === 0,
          muteComp: doc.backing.comp === 'none' || doc.backing.mix.comp === 0,
          muteDrums: doc.backing.mix.drums === 0,
        };
        setMixerState(nextMixer);
        engine.setMixer(nextMixer);
      } else {
        // Hot-reload or live edit (e.g. BackingBuilder):
        // Keep full-piece loop synced when measure count changes, otherwise clamp bounds.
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

        // If comp changed between 'none' and an active instrument, keep mute state sensible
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
      }
      engine.setCountIn(countIn);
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
  }, []);

  const setCountIn = useCallback((enabled: boolean) => {
    setCountInState(enabled);
    engineRef.current?.setCountIn(enabled);
  }, []);

  const setLoop = useCallback((next: LoopConfig) => {
    setLoopState(next);
    engineRef.current?.setLoop(next);
  }, []);

  const setRamp = useCallback((next: RampConfig) => {
    setRampState(next);
    engineRef.current?.setRamp(next);
  }, []);

  const setMixer = useCallback((next: MixerState) => {
    setMixerState(next);
    engineRef.current?.setMixer(next);
  }, []);

  const play = useCallback((fromMeasure?: number) => {
    const engine = engineRef.current;
    if (!engine) return;
    engine.play(fromMeasure);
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

  const seekMeasure = useCallback((measureIndex: number) => {
    const engine = engineRef.current;
    if (!engine) return;
    engine.seekMeasure(measureIndex);
    setSnapshot(engine.getSnapshot());
  }, []);

  return {
    snapshot,
    bpm,
    setBpm,
    countIn,
    setCountIn,
    loop,
    setLoop,
    ramp,
    setRamp,
    mixer,
    setMixer,
    play,
    pause,
    stop,
    togglePlayPause,
    seekMeasure,
  };
}
