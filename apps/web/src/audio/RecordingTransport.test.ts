import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RecordingTransport } from './RecordingTransport';

/* Minimal Web Audio stand-in: a manual clock, and nodes that remember what was asked of them. */
let clock = 0;
let sources: FakeNode[] = [];
let tones: FakeNode[] = [];

class FakeParam {
  value = 0;
  setValueAtTime() {}
  exponentialRampToValueAtTime() {}
  setTargetAtTime(value: number) {
    this.value = value;
  }
}

class FakeNode {
  isConnected = false;
  startTime = Infinity;
  startPlace = 0;
  gain = new FakeParam();
  frequency = new FakeParam();
  threshold = new FakeParam();
  ratio = new FakeParam();
  attack = new FakeParam();
  onended: () => void = () => {};
  connect() {
    this.isConnected = true;
  }
  disconnect() {
    this.isConnected = false;
  }
  start(time: number, place = 0) {
    this.startTime = time;
    this.startPlace = place;
  }
  stop() {}
}

const remember = (list: FakeNode[]) => {
  const node = new FakeNode();
  list.push(node);
  return node;
};

const context = {
  get currentTime() {
    return clock;
  },
  outputLatency: 0,
  createGain: () => new FakeNode(),
  createDynamicsCompressor: () => new FakeNode(),
  createBufferSource: () => remember(sources),
  createOscillator: () => remember(tones),
  resume: () => Promise.resolve(),
  close: () => Promise.resolve(),
};

const DURATION = 20;
const GRID = { bpm: 120, offset: 1, beatsPerMeasure: 4 };

/** Lets the music play, with the timers running along. */
function listen(seconds: number): void {
  for (let i = 0; i < Math.round(seconds * 10); i++) {
    clock += 0.1;
    vi.advanceTimersByTime(100);
  }
}

/** Where in the recording the clicks fall, for those not called off. */
function clickPlaces(): number[] {
  const source = sources[sources.length - 1];
  return tones
    .filter((tone) => tone.isConnected)
    .map((tone) => Number((tone.startTime - source.startTime + source.startPlace).toFixed(3)));
}

describe('RecordingTransport', () => {
  let transport: RecordingTransport;
  let states: boolean[];

  beforeEach(() => {
    vi.useFakeTimers();
    clock = 5;
    sources = [];
    tones = [];
    states = [];
    transport = new RecordingTransport(
      { duration: DURATION } as AudioBuffer,
      0.6,
      () => context as unknown as AudioContext,
    );
    transport.onPlayingChange = (playing) => states.push(playing);
    transport.setGrid(GRID);
  });
  afterEach(() => {
    transport.close();
    vi.useRealTimers();
  });

  it('clicks once on each beat, from the first one on', () => {
    transport.play();
    listen(4);
    expect(transport.position).toBeCloseTo(3.95);
    expect(clickPlaces().filter((place) => place <= 4)).toEqual([1, 1.5, 2, 2.5, 3, 3.5, 4]);
  });

  it('goes on from where it paused, with the clicks still on the beats', () => {
    transport.play();
    listen(2.3);
    transport.pause();
    const place = transport.position;
    listen(3);
    expect(transport.position).toBe(place);
    expect(tones.every((tone) => !tone.isConnected || tone.startTime <= clock)).toBe(true);

    tones = [];
    transport.play();
    expect(sources[1].startPlace).toBeCloseTo(place);
    listen(1);
    expect(clickPlaces()[0]).toBeCloseTo(2.5);
    expect(states).toEqual([true, false, true]);
  });

  it('jumps while playing, without stopping and within the recording', () => {
    transport.play();
    listen(1);
    tones = [];
    transport.seek(10.2);
    listen(1);
    expect(transport.position).toBeCloseTo(11.15);
    expect(clickPlaces().slice(0, 2)).toEqual([10.5, 11]);
    expect(states).toEqual([true]);
    transport.seek(-3);
    expect(transport.position).toBe(0);
  });

  it('corrects the clicks that did not sound yet when the beats change', () => {
    transport.play();
    listen(3.05);
    transport.setGrid({ ...GRID, bpm: 60, offset: 1.2 });
    listen(3);
    const places = clickPlaces();
    expect(places.filter((place) => place > 3.1 && place < 6)).toEqual([3.2, 4.2, 5.2]);
    expect(sources).toHaveLength(1);
    transport.setGrid(null);
    expect(tones.every((tone) => !tone.isConnected || tone.startTime <= clock)).toBe(true);
  });

  it('goes back to the beginning at the end', () => {
    transport.seek(DURATION - 1);
    transport.play();
    listen(1.1);
    sources[0].onended();
    expect(transport.playing).toBe(false);
    expect(transport.position).toBe(0);
    expect(states).toEqual([true, false]);
  });

  it('does not take the end of an old source, left by a jump, for the end of the music', () => {
    transport.play();
    transport.seek(5);
    sources[0].onended();
    expect(transport.playing).toBe(true);
  });
});
