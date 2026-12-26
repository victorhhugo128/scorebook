import type { EarNote } from '@epart/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EarPlayer } from './ear-player';

const sounds = vi.hoisted(() => ({
  /** Names of the timbres asked for. */
  asked: [] as string[],
  load: (() => Promise.resolve()) as () => Promise<void>,
  started: [] as Array<{ note: number; time: number }>,
  stops: 0,
}));

vi.mock('smplr', () => ({
  Soundfont: class {
    load: Promise<void>;
    constructor(_ctx: unknown, { instrument }: { instrument: string }) {
      sounds.asked.push(instrument);
      this.load = sounds.load();
    }
    start(sample: { note: number; time: number }) {
      sounds.started.push(sample);
    }
    stop() {
      sounds.stops += 1;
    }
  },
}));

const oscillators: number[] = [];

/** Enough of the Web Audio API for the synth. */
class FakeContext {
  state = 'running';
  currentTime = 10;
  destination = {};
  private node() {
    const param = () => ({
      value: 0,
      setValueAtTime: () => {},
      linearRampToValueAtTime: () => {},
      exponentialRampToValueAtTime: () => {},
      setTargetAtTime: () => {},
    });
    return { gain: param(), threshold: param(), ratio: param(), connect: () => {}, disconnect: () => {} };
  }
  createGain = () => this.node();
  createDynamicsCompressor = () => this.node();
  createOscillator = () => ({
    ...this.node(),
    type: 'sine',
    frequency: { value: 0 },
    start: (time: number) => oscillators.push(time),
    stop: () => {},
  });
}

const note = (midi: number, start = 0, part: EarNote['part'] = 'melody'): EarNote => ({
  midi,
  start,
  duration: 1,
  part,
});

beforeEach(() => {
  Object.assign(sounds, { asked: [], started: [], stops: 0, load: () => Promise.resolve() });
  oscillators.length = 0;
  vi.useFakeTimers();
  vi.stubGlobal('AudioContext', FakeContext);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('ear player', () => {
  it('plays each part with its own timbre, in time', async () => {
    const seconds = await new EarPlayer().play([note(60), note(36, 0.5, 'bass')], 'piano', 1.5);
    expect(sounds.asked).toEqual(['acoustic_grand_piano', 'electric_bass_finger']);
    expect(sounds.started.map((s) => s.note)).toEqual([60, 36]);
    expect(sounds.started[1].time - sounds.started[0].time).toBeCloseTo(0.5);
    expect(seconds).toBeGreaterThan(1.5);
  });

  it('only plays the latest sound when the timbre takes long to load', async () => {
    let finish = () => {};
    sounds.load = () => new Promise((resolve) => (finish = resolve));
    const player = new EarPlayer();
    const first = player.play([note(60)], 'piano', 1);
    const second = player.play([note(62)], 'piano', 1);
    finish();
    expect(await first).toBe(0);
    expect(await second).toBeGreaterThan(0);
    expect(sounds.started.map((s) => s.note)).toEqual([62]);
  });

  it('stays silent when stopped while loading', async () => {
    let finish = () => {};
    sounds.load = () => new Promise((resolve) => (finish = resolve));
    const player = new EarPlayer();
    const playing = player.play([note(60)], 'piano', 1);
    player.stop();
    finish();
    expect(await playing).toBe(0);
    expect(sounds.started).toEqual([]);
  });

  it('uses its own sound offline, and tries the timbre again later', async () => {
    sounds.load = () => Promise.reject(new Error('offline'));
    const player = new EarPlayer();
    expect(await player.play([note(60)], 'piano', 1)).toBeGreaterThan(0);
    expect(oscillators.length).toBeGreaterThan(0);
    expect(sounds.started).toEqual([]);
    sounds.load = () => Promise.resolve();
    await player.play([note(64)], 'piano', 1);
    expect(sounds.started.map((s) => s.note)).toEqual([64]);
  });

  it('does not wait forever for a timbre', async () => {
    sounds.load = () => new Promise(() => {});
    const playing = new EarPlayer().play([note(60)], 'piano', 1);
    await vi.advanceTimersByTimeAsync(4000);
    expect(await playing).toBeGreaterThan(0);
    expect(oscillators.length).toBeGreaterThan(0);
  });
});
