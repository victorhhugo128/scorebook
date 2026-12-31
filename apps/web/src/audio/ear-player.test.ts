import { EAR_CLICK, type EarNote } from '@epart/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EarPlayer } from './ear-player';
import { RETRY_AFTER_MS } from './timbres';

const sounds = vi.hoisted(() => ({
  /** Names of the timbres asked for. */
  asked: [] as string[],
  load: (() => Promise.resolve()) as () => Promise<void>,
  started: [] as Array<{ note: number; time: number }>,
}));

vi.mock('smplr', () => ({
  Soundfont: class {
    load: Promise<void>;
    constructor(_ctx: unknown, { instrument }: { instrument: string }) {
      sounds.asked.push(instrument);
      this.load = sounds.load();
    }
    group = { regions: [{ sampleName: 'C4', midiPitch: 60 }] };
    player = { buffers: { C4: {} } };
  },
}));

vi.mock('./DrumSynth', () => ({
  DrumSynth: class {
    trigger(voice: string, time: number) {
      clicks.push({ voice, time });
    }
  },
}));

const clicks: Array<{ voice: string; time: number }> = [];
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
  createBufferSource = () => {
    const playbackRate = { value: 1 };
    return {
      ...this.node(),
      playbackRate,
      start: (time: number) =>
        sounds.started.push({ note: 60 + Math.round(12 * Math.log2(playbackRate.value)), time }),
      stop: () => {},
    };
  };
}

const note = (midi: number, start = 0, part: EarNote['part'] = 'melody'): EarNote => ({
  midi,
  start,
  duration: 1,
  part,
});

beforeEach(() => {
  Object.assign(sounds, { asked: [], started: [], load: () => Promise.resolve() });
  oscillators.length = 0;
  clicks.length = 0;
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

  it('clicks in time with the notes, without a timbre for it', async () => {
    const first = note(EAR_CLICK.first, 0, 'click');
    const other = note(EAR_CLICK.other, 0.5, 'click');
    await new EarPlayer().play([first, other, note(60, 0.5)], 'piano', 1.5);
    expect(sounds.asked).toEqual(['acoustic_grand_piano']);
    expect(sounds.started.map((s) => s.note)).toEqual([60]);
    expect(clicks.map((c) => c.voice)).toEqual(['click_accent', 'click']);
    expect(clicks[1].time).toBeCloseTo(sounds.started[0].time);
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
    // Not at every question, while it is probably still offline
    await player.play([note(62)], 'piano', 1);
    expect(sounds.asked).toHaveLength(1);
    vi.advanceTimersByTime(RETRY_AFTER_MS);
    await player.play([note(64)], 'piano', 1);
    expect(sounds.asked).toHaveLength(2);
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
