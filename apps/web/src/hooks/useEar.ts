import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import {
  earResolution,
  earSound,
  earSoundLength,
  type EarNote,
  type EarPlayback,
  type EarQuestion,
} from '@epart/core';
import { earPlayer } from '../audio/ear-player';
import type { EarData } from '../ear/ear-data';
import { earOverview } from '../ear/ear-review';
import {
  answerEarQuestion,
  DEFAULT_EAR_SETTINGS,
  nextEarQuestion,
  saveEarAnswer,
  startEarSession,
  type EarSession,
  type EarSessionMode,
  type EarSettings,
} from '../ear/ear-session';
import { earStore } from '../ear/ear-store';
import { useStored } from './useStored';

export function useEarData(): EarData {
  const store = earStore();
  useEffect(() => void store.sync(), [store]);
  return useSyncExternalStore(store.subscribe, store.get);
}

export function useEarSettings(): [
  EarSettings,
  (update: (previous: EarSettings) => EarSettings) => void,
] {
  const [stored, change] = useStored('epart-ear-settings-v1', DEFAULT_EAR_SETTINGS);
  // Settings saved by an earlier version may lack the newer ones
  const settings = useMemo(() => ({ ...DEFAULT_EAR_SETTINGS, ...stored }), [stored]);
  return [settings, change];
}

/** What is being heard. */
export type EarHearing = 'loading' | 'question' | 'given' | 'right' | 'option' | null;

interface Segment {
  hearing: Exclude<EarHearing, 'loading' | null>;
  notes: EarNote[];
}

/** Silence between the player's answer and the right one. */
const COMPARE_GAP_SEC = 0.5;

export interface EarRoundControls {
  session: EarSession | null;
  hearing: EarHearing;
  start: (mode: EarSessionMode) => void;
  answer: (given: readonly string[]) => void;
  next: () => void;
  leave: () => void;
  replay: (playback: EarPlayback) => void;
  /** Plays what another answer to the question would sound like. */
  hearAnswer: (answer: readonly string[]) => void;
  /** Plays the player's answer and then the right one. */
  compare: () => void;
  /** Takes the note of the question back to the tonic. */
  resolve: () => void;
  hearNote: (midi: number) => void;
}

/** How answers are compared: the key, or the beat, is still in the ear and is not needed again. */
const comparePlayback = ({ skill }: EarQuestion): EarPlayback =>
  skill === 'degrees' || skill === 'rhythm' ? 'focus' : 'normal';

/** A round of questions, with its sounds and its answers kept as they are given. */
export function useEarRound(settings: EarSettings): EarRoundControls {
  const [session, setSession] = useState<EarSession | null>(null);
  const [hearing, setHearing] = useState<EarHearing>(null);
  const timersRef = useRef<Array<ReturnType<typeof setTimeout>>>([]);
  /** When the current question was shown. */
  const shownAtRef = useRef(0);

  const clearTimers = () => {
    timersRef.current.forEach(clearTimeout);
    timersRef.current = [];
  };

  const silence = useCallback(() => {
    clearTimers();
    earPlayer().stop();
    setHearing(null);
  }, []);
  useEffect(() => silence, [silence]);

  const play = useCallback(
    (segments: readonly Segment[], timbre: EarSettings['timbre']) => {
      clearTimers();
      let length = 0;
      const starts: number[] = [];
      const notes = segments.flatMap((segment) => {
        const from = length;
        starts.push(from);
        length += earSoundLength(segment.notes) + COMPARE_GAP_SEC;
        return segment.notes.map((n) => ({ ...n, start: n.start + from }));
      });
      length -= COMPARE_GAP_SEC;
      // Only said when it takes long enough to be noticed
      timersRef.current = [setTimeout(() => setHearing('loading'), 250)];
      void earPlayer()
        .play(notes, timbre, length)
        .then((seconds) => {
          // Another sound took its place
          if (seconds === 0) return;
          clearTimers();
          setHearing(segments[0].hearing);
          timersRef.current = [
            ...segments
              .slice(1)
              .map(({ hearing: next }, i) => setTimeout(() => setHearing(next), starts[i + 1] * 1000)),
            setTimeout(() => setHearing(null), seconds * 1000),
          ];
        });
    },
    [],
  );

  const ask = (next: EarSession) => {
    setSession(next);
    shownAtRef.current = Date.now();
    play([{ hearing: 'question', notes: earSound(next.current.question) }], next.settings.timbre);
  };

  const compareIn = ({ current: { question }, answered, settings: { timbre } }: EarSession) => {
    if (!answered) return;
    const playback = comparePlayback(question);
    const right: Segment = { hearing: 'right', notes: earSound(question, question.answer, playback) };
    const given: Segment = { hearing: 'given', notes: earSound(question, answered.given, playback) };
    play(answered.grade.right ? [right] : [given, right], timbre);
  };

  return {
    session,
    hearing,
    start: (mode) => {
      const now = Date.now();
      ask(startEarSession(mode, settings, earOverview(earStore().get().rounds), now, Math.random));
    },
    answer: (given) => {
      if (!session || session.answered) return;
      const now = Date.now();
      const next = answerEarQuestion(session, given);
      setSession(next);
      earStore().change((data) =>
        saveEarAnswer(data, next, (now - shownAtRef.current) / 1000, now),
      );
      if (!next.answered?.grade.right) compareIn(next);
    },
    next: () => {
      if (!session) return;
      const next = nextEarQuestion(session, Date.now(), Math.random);
      if (next !== session) ask(next);
    },
    leave: () => {
      silence();
      setSession(null);
    },
    replay: (playback) => {
      if (!session) return;
      const { question } = session.current;
      const notes = earSound(question, question.answer, playback);
      play([{ hearing: session.answered ? 'right' : 'question', notes }], session.settings.timbre);
    },
    hearAnswer: (answer) => {
      if (!session) return;
      const { question } = session.current;
      const notes = earSound(question, answer, comparePlayback(question));
      play([{ hearing: 'option', notes }], session.settings.timbre);
    },
    compare: () => session && compareIn(session),
    resolve: () => {
      const notes = session && earResolution(session.current.question);
      if (notes) play([{ hearing: 'right', notes }], session.settings.timbre);
    },
    hearNote: (midi) =>
      play(
        [{ hearing: 'option', notes: [{ midi, start: 0, duration: 0.8, part: 'melody' }] }],
        session?.settings.timbre ?? settings.timbre,
      ),
  };
}
