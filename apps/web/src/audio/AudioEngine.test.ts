import { beforeEach, describe, expect, it, vi } from 'vitest';
import { validateEpartYaml } from '@epart/core';
import { AudioEngine } from './AudioEngine';

vi.mock('smplr', () => ({
  Soundfont: class {
    load = Promise.reject(new Error('offline'));
    start() {}
    stop() {}
  },
}));

/* Minimal Web Audio stand-in: a manual clock, and nodes that remember their routing. */
class FakeParam {
  value = 1;
  setValueAtTime(value: number) {
    this.value = value;
  }
  linearRampToValueAtTime = this.setValueAtTime;
  exponentialRampToValueAtTime = this.setValueAtTime;
  setTargetAtTime = this.setValueAtTime;
}

class FakeNode {
  output: FakeNode | null = null;
  startTime = Infinity;
  gain = new FakeParam();
  frequency = new FakeParam();
  Q = new FakeParam();
  threshold = new FakeParam();
  knee = new FakeParam();
  ratio = new FakeParam();
  attack = new FakeParam();
  release = new FakeParam();
  playbackRate = new FakeParam();
  connect(target: FakeNode) {
    this.output = target;
  }
  disconnect() {
    this.output = null;
  }
  start(time: number) {
    this.startTime = time;
  }
  stop() {}
}

let clock = 0;
let sources: FakeNode[] = [];
let tick: () => void = () => {};

function createSource(): FakeNode {
  const node = new FakeNode();
  sources.push(node);
  return node;
}

class FakeAudioContext {
  sampleRate = 100;
  state = 'running';
  destination = new FakeNode();
  get currentTime() {
    return clock;
  }
  createGain = () => new FakeNode();
  createDynamicsCompressor = () => new FakeNode();
  createBiquadFilter = () => new FakeNode();
  createWaveShaper = () => new FakeNode();
  createConvolver = () => new FakeNode();
  createOscillator = createSource;
  createBufferSource = createSource;
  createBuffer = (_channels: number, length: number) => ({
    getChannelData: () => new Float32Array(length),
  });
}

/** A source is audible when it reaches the output without crossing a bus that was shut. */
function isRoutedToOutput(source: FakeNode): boolean {
  let node = source.output;
  while (node?.output) {
    if (node.output.gain.value === 0) return false;
    node = node.output;
  }
  return node !== null;
}

const upcomingVoices = () => sources.filter((s) => s.startTime > clock && isRoutedToOutput(s));

function advanceTo(time: number) {
  while (clock < time) {
    clock += 0.025;
    tick();
  }
}

const doc = validateEpartYaml(`
title: "Teste"
mode: backing
instrument: bass_5_beadg
key: C
time: 4/4
tempo: { default: 60, min: 40, max: 120 }
backing: { style: rock, comp: rhodes }
measures:
  - { chord: C7 }
  - { chord: F7 }
`).document!;

function createEngine(callbacks?: ConstructorParameters<typeof AudioEngine>[0]): AudioEngine {
  const engine = new AudioEngine(callbacks);
  engine.setDocument(doc);
  engine.setCountIn(false);
  return engine;
}

beforeEach(() => {
  clock = 0;
  sources = [];
  vi.stubGlobal('window', {
    AudioContext: FakeAudioContext,
    setInterval: (fn: () => void) => {
      tick = fn;
      return 1;
    },
    clearInterval: () => {
      tick = () => {};
    },
  });
});

describe('AudioEngine transport', () => {
  it.each(['stop', 'pause'] as const)('silences voices already scheduled on %s', (action) => {
    const engine = createEngine();
    engine.play();
    clock = 0.5;
    expect(upcomingVoices().length).toBeGreaterThan(0);

    engine[action]();
    expect(upcomingVoices()).toEqual([]);

    engine.play();
    expect(upcomingVoices().length).toBeGreaterThan(0);
  });

  it('counts a pass once when paused and resumed on its last measure', () => {
    const wraps: number[] = [];
    const engine = createEngine({ onLoopWrap: (iteration) => wraps.push(iteration) });
    engine.setRamp({ enabled: true, stepBpm: 5, targetBpm: 120 });
    engine.play();
    advanceTo(5);
    engine.pause();
    expect(engine.getSnapshot()).toMatchObject({
      currentMeasureIndex: 1,
      loopIteration: 1,
      currentBpm: 60,
    });

    engine.play();
    advanceTo(9.5);
    expect(engine.getSnapshot()).toMatchObject({
      currentMeasureIndex: 0,
      loopIteration: 2,
      currentBpm: 65,
    });
    expect(wraps).toEqual([2]);
  });

  it('resumes from the next pass when it was already announced', () => {
    const wraps: number[] = [];
    const engine = createEngine({ onLoopWrap: (iteration) => wraps.push(iteration) });
    engine.play();
    advanceTo(7.8);
    expect(wraps).toEqual([2]);
    engine.pause();
    expect(engine.getSnapshot()).toMatchObject({ currentMeasureIndex: 0, loopIteration: 2 });
    engine.play();
    advanceTo(10);
    expect(wraps).toEqual([2]);
  });

  it('silences the count-in on stop', () => {
    const engine = createEngine();
    engine.setCountIn(true);
    engine.play();
    clock = 0.5;
    engine.stop();
    expect(upcomingVoices()).toEqual([]);
  });
});
