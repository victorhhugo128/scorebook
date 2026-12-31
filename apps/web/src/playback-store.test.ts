import { beforeEach, describe, expect, it } from 'vitest';
import { validateEpartYaml } from '@epart/core';
import type { PlaybackSnapshot } from './audio/playback-snapshot';
import { activeChordIn, createPlaybackStore, inMeasure, type PlaybackSelector } from './playback-store';

const STOPPED: PlaybackSnapshot = {
  status: 'stopped',
  isCountingIn: false,
  countInBeat: 0,
  currentMeasureIndex: 0,
  currentBeat: 0,
  activeEventId: null,
  activeEvent: null,
  activeLeftEvent: null,
  nextEvent: null,
  isApproachingNextChord: false,
  currentBpm: 80,
  effectiveBpm: 80,
  timeScale: 1,
  loopIteration: 1,
  soundfontStatus: 'idle',
};

/** Where the music is, as the engine would tell it. */
let now: PlaybackSnapshot;
/** The frames asked for and not drawn yet. */
let frames: Array<() => void>;
const move = (changes: Partial<PlaybackSnapshot>) => {
  now = { ...now, ...changes };
};
const nextFrame = () => frames.splice(0).forEach((draw) => draw());
const createStore = () =>
  createPlaybackStore(
    () => now,
    (draw) => frames.push(draw),
  );

beforeEach(() => {
  now = STOPPED;
  frames = [];
});

describe('playback store', () => {
  it('reads the music on every frame while it plays, and only then', () => {
    const store = createStore();
    let told = 0;
    store.subscribe(() => told++);
    store.refresh();
    expect(frames).toHaveLength(0);

    move({ status: 'playing' });
    // Two commands in a row, like stopping and playing again, still ask for a single frame
    store.refresh();
    store.refresh();
    expect(frames).toHaveLength(1);
    move({ currentBeat: 1 });
    expect(store.get().currentBeat).toBe(0);
    nextFrame();
    expect(store.get().currentBeat).toBe(1);
    expect(frames).toHaveLength(1);

    move({ status: 'stopped', currentBeat: 0 });
    nextFrame();
    expect(store.get()).toBe(now);
    expect(frames).toHaveLength(0);
    expect(told).toBe(5);

    move({ status: 'playing' });
    store.refresh();
    expect(frames).toHaveLength(1);
  });

  it('no longer tells who left', () => {
    const store = createStore();
    let told = 0;
    const leave = store.subscribe(() => told++);
    leave();
    store.refresh();
    expect(told).toBe(0);
  });
});

const doc = validateEpartYaml(`
title: "Teste"
mode: study
instrument: bass_4_eadg
key: C
time: 4/4
tempo: { default: 80, min: 40, max: 160 }
measures:
  - { chord: "C7(2) F7(2)", notes: "C2/1" }
  - { notes: "E2/1" }
`).document!;

describe('what the components follow', () => {
  const pick = <T>(select: PlaybackSelector<T>, changes: Partial<PlaybackSnapshot> = {}) =>
    select({ ...STOPPED, status: 'playing', ...changes });

  it('is the chord being played or the first one of the measure', () => {
    const [first, second] = doc.measures[0].chords;
    const chord = activeChordIn(doc);
    expect(pick(chord, { activeChord: second })).toBe(second);
    expect(pick(chord)).toBe(first);
    expect(pick(chord, { currentMeasureIndex: 1 })).toBeUndefined();
    // The document may have just lost the measures that still sound
    expect(pick(chord, { currentMeasureIndex: 9 })).toBeUndefined();
  });

  it('is nothing for the measures that are not being played', () => {
    const beat = inMeasure<number | null>(1, (now) => now.currentBeat, null);
    expect(pick(beat, { currentMeasureIndex: 1, currentBeat: 2 })).toBe(2);
    expect(pick(beat, { currentMeasureIndex: 0, currentBeat: 2 })).toBeNull();
  });
});
