import { beforeEach, describe, expect, it, vi } from 'vitest';
import { validateEpartYaml } from '@epart/core';
import { AudioEngine } from './AudioEngine';
import { RETRY_AFTER_MS } from './timbres';

/** Sounds that were asked for, what each one played, and whether they can be fetched. */
const sounds = vi.hoisted(() => ({ online: false, asked: [] as string[], played: [] as string[] }));

vi.mock('smplr', () => ({
  Soundfont: class {
    load = sounds.online ? Promise.resolve(this) : Promise.reject(new Error('offline'));
    group = { regions: [{ sampleName: 'A1', midiPitch: 33 }] };
    player: { buffers: Record<string, unknown> };
    constructor(_context: unknown, { instrument }: { instrument: string }) {
      sounds.asked.push(instrument);
      this.player = { buffers: { A1: { instrument } } };
    }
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
  buffer: (ReturnType<typeof createSound> & { instrument?: string }) | null = null;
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
    if (!this.buffer?.instrument) return;
    const note = 33 + Math.round(12 * Math.log2(this.playbackRate.value));
    sounds.played.push(`${this.buffer.instrument} ${note}`);
  }
  stop() {}
}

let clock = 0;
/** What the sound takes to leave the speakers. */
let outputLatency = 0;
let sources: FakeNode[] = [];
let tick: () => void = () => {};

function createSource(): FakeNode {
  const node = new FakeNode();
  sources.push(node);
  return node;
}

function createSound(samples: Float32Array) {
  return {
    numberOfChannels: 1,
    sampleRate: 100,
    length: samples.length,
    getChannelData: () => samples,
  };
}

class FakeAudioContext {
  sampleRate = 100;
  state = 'running';
  destination = new FakeNode();
  outputLatency = outputLatency;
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
  createBuffer = (_channels: number, length: number) => createSound(new Float32Array(length));
  /** The "file" is a ramp, so each sample tells its own place in the recording. */
  decodeAudioData = async () => createSound(Float32Array.from({ length: 1000 }, (_, i) => i));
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
  outputLatency = 0;
  sources = [];
  Object.assign(sounds, { online: false, asked: [], played: [] });
  vi.stubGlobal('window', {
    AudioContext: FakeAudioContext,
    OfflineAudioContext: FakeAudioContext,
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

  it.each(['off', 'walking'] as const)(
    'tells of the same notes and chords with the same objects (guide bass: %s)',
    (guideBass) => {
      const engine = createEngine();
      engine.setGuideBassMode(guideBass);
      const read = () => {
        const { activeEvent, nextEvent, activeChord, nextChord } = engine.getSnapshot();
        return [activeEvent, nextEvent, activeChord, nextChord];
      };
      const expectSame = () => {
        const before = read();
        clock += 0.01;
        read().forEach((value, i) => expect(value).toBe(before[i]));
      };
      expectSame();
      engine.play();
      advanceTo(0.5);
      expectSame();
      expect(read()[0] !== null).toBe(guideBass !== 'off');
      engine.pause();
      expectSame();
    },
  );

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

  it('plays at the exact BPM, also with a ramp on it', () => {
    const measures: number[] = [];
    const engine = createEngine();
    engine.setLoop({ enabled: true, startMeasure: 0, endMeasure: 0 });
    engine.setRamp({ enabled: true, stepBpm: 5, targetBpm: 120 });
    engine.setBpm(97.5);
    engine.onMeasureScheduled = ({ secPerQuarter }) => measures.push(60 / secPerQuarter);
    engine.play();
    advanceTo(3);
    expect(measures.map((bpm) => Number(bpm.toFixed(3)))).toEqual([97.5, 102.5]);
  });

  it('shows what is heard, and not what is still on its way to the speakers', () => {
    outputLatency = 0.4;
    const starts: number[] = [];
    const engine = createEngine();
    engine.onMeasureScheduled = ({ startTime }) => starts.push(startTime);
    engine.play();
    advanceTo(0.3);
    expect(engine.getSnapshot()).toMatchObject({ currentMeasureIndex: 0, currentBeat: 0 });
    advanceTo(4.3);
    expect(engine.getSnapshot().currentMeasureIndex).toBe(0);
    expect(engine.getSnapshot().currentBeat).toBeCloseTo(clock - 0.06 - 0.4);
    // It pauses where the player is hearing it
    engine.pause();
    expect(engine.getSnapshot().currentMeasureIndex).toBe(0);
    engine.stop();
    engine.play();
    advanceTo(clock + 4.6);
    expect(engine.getSnapshot().currentMeasureIndex).toBe(1);
    // The sound itself is scheduled as always
    expect(starts[0]).toBeCloseTo(0.06);
    expect(starts[1]).toBeCloseTo(4.06);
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

const SONG = `
title: "Teste"
mode: study
instrument: bass_4_eadg
key: C
time: 4/4
tempo: { default: 120, min: 40, max: 240 }
`;

describe('AudioEngine loop changed while a measure sounds', () => {
  const six = validateEpartYaml(
    `${SONG}measures:\n${'  - { notes: "C2/1" }\n'.repeat(6)}`,
  ).document!;
  /** At 120 BPM, each measure lasts two seconds. */
  const SEC = 2;
  const loopOf = (first: number, last: number) => ({
    enabled: true,
    startMeasure: first - 1,
    endMeasure: last - 1,
  });

  /** Plays until the middle of a measure counted from the first one that sounds. */
  function playUntilMiddleOf(count: number, loop: ReturnType<typeof loopOf>, from = loop.startMeasure) {
    const measures: number[] = [];
    const wraps: number[] = [];
    const engine = new AudioEngine({ onLoopWrap: (iteration) => wraps.push(iteration) });
    engine.setDocument(six);
    engine.setCountIn(false);
    engine.setLoop(loop);
    engine.setRamp({ enabled: true, stepBpm: 10, targetBpm: 240 });
    engine.onMeasureScheduled = ({ measureIndex }) => measures.push(measureIndex + 1);
    engine.play(from);
    advanceTo((count - 0.5) * SEC);
    return { engine, measures, wraps };
  }

  it('ends the song when the loop is turned off in its last measure', () => {
    const { engine, measures, wraps } = playUntilMiddleOf(6, loopOf(1, 6));
    engine.setLoop({ ...loopOf(1, 6), enabled: false });
    advanceTo(8 * SEC);
    expect(measures).toEqual([1, 2, 3, 4, 5, 6]);
    expect(wraps).toEqual([]);
    expect(engine.getSnapshot()).toMatchObject({ status: 'stopped', currentBpm: 120 });
  });

  it('goes on to the next measure when the loop is turned off in the last one of it', () => {
    const { engine, measures } = playUntilMiddleOf(2, loopOf(2, 3));
    engine.setLoop({ ...loopOf(2, 3), enabled: false });
    advanceTo(8 * SEC);
    expect(measures).toEqual([2, 3, 4, 5, 6]);
    expect(engine.getStatus()).toBe('stopped');
  });

  it('goes around when the loop is turned on in the last measure', () => {
    const { engine, measures, wraps } = playUntilMiddleOf(6, { ...loopOf(1, 6), enabled: false }, 0);
    engine.setLoop(loopOf(1, 6));
    advanceTo(6.5 * SEC);
    expect(measures).toEqual([1, 2, 3, 4, 5, 6, 1]);
    expect(wraps).toEqual([2]);
    expect(engine.getSnapshot()).toMatchObject({ status: 'playing', currentBpm: 130 });
  });

  it('repeats a measure alone from the next time on, without playing the one after it', () => {
    const { engine, measures } = playUntilMiddleOf(3, loopOf(1, 6));
    engine.setLoop(loopOf(3, 3));
    advanceTo(4.5 * SEC);
    expect(measures).toEqual([1, 2, 3, 3, 3]);
  });

  it('comes back from outside of the loop without counting a pass', () => {
    const { engine, measures, wraps } = playUntilMiddleOf(4, loopOf(1, 6));
    engine.setLoop(loopOf(2, 3));
    advanceTo(4.5 * SEC);
    expect(measures).toEqual([1, 2, 3, 4, 2]);
    expect(wraps).toEqual([]);
    expect(engine.getSnapshot()).toMatchObject({ loopIteration: 1, currentBpm: 120 });
    advanceTo(6.2 * SEC);
    expect(wraps).toEqual([2]);
  });

  it('takes the pass back when the loop is turned off after it was announced', () => {
    const { engine, measures, wraps } = playUntilMiddleOf(6, loopOf(1, 6));
    advanceTo(6 * SEC - 0.25);
    expect(wraps).toEqual([2]);
    engine.setLoop({ ...loopOf(1, 6), enabled: false });
    advanceTo(6 * SEC);
    expect(engine.getSnapshot()).toMatchObject({ loopIteration: 1, currentBpm: 120 });
    advanceTo(8 * SEC);
    expect(measures).toEqual([1, 2, 3, 4, 5, 6]);
    expect(engine.getStatus()).toBe('stopped');
  });

  it('tells of a pass in time for the document to be changed for it', () => {
    const { measures, wraps } = playUntilMiddleOf(1, loopOf(1, 1));
    advanceTo(SEC - 0.4);
    expect(wraps).toEqual([]);
    advanceTo(SEC - 0.25);
    expect(wraps).toEqual([2]);
    expect(measures).toEqual([1]);
  });
});

describe('AudioEngine notes held across a barline', () => {
  /** Pitch and length in seconds of each note struck during one pass of the loop. */
  function struck(
    first: string,
    second: string,
    loop?: { from: number; to: number },
    { song = SONG, voice = 'notes' } = {},
  ) {
    clock = 0;
    const engine = new AudioEngine();
    const yaml = `${song}measures:\n  - { ${voice}: "${first}" }\n  - { ${voice}: "${second}" }\n`;
    engine.setDocument(validateEpartYaml(yaml).document!);
    engine.setCountIn(false);
    if (loop) engine.setLoop({ enabled: true, startMeasure: loop.from, endMeasure: loop.to });
    const strike = vi.spyOn(
      engine as unknown as {
        triggerLeadNotes: (midis: number[], time: number, sec: number, velocity: number) => void;
      },
      'triggerLeadNotes',
    );
    engine.play(loop?.from);
    advanceTo((loop ? 2 : 4) - 0.3);
    engine.stop();
    return strike.mock.calls.map(([midis, , sec]) => [midis[0], Number((sec / 0.92).toFixed(2))]);
  }

  it('holds the note tied from the measure before instead of striking it again', () => {
    expect(struck('C2/2 G2/2', 'G2/2 C2/2').slice(0, 4)).toEqual([[36, 1], [43, 1], [43, 1], [36, 1]]);
    expect(struck('C2/2 G2/2_', 'G2/2 C2/2').slice(0, 3)).toEqual([[36, 1], [43, 2], [36, 1]]);
  });

  it('holds it in the left hand of the piano too, whatever the right one does', () => {
    const piano = { song: SONG.replace('bass_4_eadg', 'piano_88'), voice: 'left' };
    expect(struck('C2/2 G2/2_', 'G2/2 C2/2', undefined, piano)).toEqual([[36, 1], [43, 2], [36, 1]]);
    expect(struck('C2/2 G2/2_', 'G2/2 C2/2', { from: 1, to: 1 }, piano)[0]).toEqual([43, 1]);
    // One hand holds and the other does not
    const both = { ...piano, voice: 'notes: "E4/1", left' };
    const notes = struck('C2/1_', 'C2/1', undefined, both);
    expect(notes).toEqual([[64, 2], [36, 4], [64, 2]]);
  });

  it('strikes it when the loop begins on it, and lets it go where the loop ends', () => {
    expect(struck('C2/2 G2/2_', 'G2/2 C2/2', { from: 1, to: 1 })[0]).toEqual([43, 1]);
    expect(struck('C2/2 G2/2_', 'G2/2 C2/2', { from: 0, to: 0 })[1]).toEqual([43, 1]);
  });
});

describe('AudioEngine techniques', () => {
  type Strike = { midis: number[]; at: number; sec: number; velocity: number };

  /** What is struck in the first pass, at 120 BPM: half a second for each quarter note. */
  function play(measures: string[], loop?: { from: number; to: number }, seconds = 2 * measures.length) {
    clock = 0;
    const engine = new AudioEngine();
    const lines = measures.map((notes) => `  - { notes: "${notes}" }`).join('\n');
    engine.setDocument(validateEpartYaml(`${SONG}measures:\n${lines}\n`).document!);
    engine.setCountIn(false);
    if (loop) engine.setLoop({ enabled: true, startMeasure: loop.from, endMeasure: loop.to });
    const strikes: Strike[] = [];
    vi.spyOn(
      engine as unknown as {
        triggerLeadNotes: (midis: number[], time: number, sec: number, velocity: number) => void;
      },
      'triggerLeadNotes',
    ).mockImplementation((midis, time, sec, velocity) => {
      strikes.push({ midis, at: time - 0.06, sec, velocity });
    });
    engine.play(loop?.from);
    advanceTo(seconds - 0.3);
    engine.stop();
    return strikes.sort((a, b) => a.at - b.at);
  }

  it('brings a hammered note in softly, without a gap before it', () => {
    const [struck, hammered, pulled, last] = play(['D2/4@A5 E2@A7[h] D2@A5[p] D2@A5']);
    expect(struck.sec).toBeGreaterThan(0.5);
    expect(hammered.at).toBeCloseTo(0.5);
    expect(hammered.sec).toBeGreaterThan(0.5);
    expect(hammered.velocity).toBeLessThan(struck.velocity);
    expect(pulled.velocity).toBe(hammered.velocity);
    // The next one is struck again, after the usual breath
    expect(pulled.sec).toBeLessThan(0.5);
    expect(last.velocity).toBe(struck.velocity);
  });

  it('slides over the frets on the way, and arrives in time', () => {
    const strikes = play(['D2/4@A5 F2@A8[/] D2@A5[\\\\] r']);
    expect(strikes.map((s) => s.midis[0])).toEqual([38, 39, 40, 41, 40, 39, 38]);
    const [start, first, , top] = strikes;
    expect(top.at).toBeCloseTo(0.5);
    expect(first.at).toBeGreaterThan(0.4);
    expect(start.sec).toBeCloseTo(first.at);
    // A long slide out of a short note still leaves most of it to be heard
    const [short] = play(['D2/16@A5 D3@A17[/] r/8 r/2.']);
    expect(short.sec).toBeCloseTo(0.125 * 0.6);
  });

  it('slides each of the notes struck together on its own string', () => {
    const strikes = play(['C2/4@A3+E3@G9 D2@A5+F#3@G11[/] r/2']);
    expect(strikes.map((s) => s.midis)).toEqual([[36, 52], [37, 53], [38, 54]]);
    // One of them may have a shorter way to go
    const uneven = play(['C2/4@A3+E3@G9 C#2@A4+F#3@G11[/] r/2']);
    expect(uneven.map((s) => s.midis)).toEqual([[36, 52], [53], [37, 54]]);
  });

  it('links across the barline, also a note that was held through it', () => {
    const strikes = play(['r/2. D2/4@A5', 'E2/4@A7[h] r/2.']);
    expect(strikes[0].sec).toBeGreaterThan(0.5);
    expect(strikes[1].velocity).toBeLessThan(strikes[0].velocity);
    const [held, hammered] = play(['r/2. D2/4@A5_', 'D2/4@A5 E2@A7[h] r/2']);
    expect(held.sec).toBeGreaterThan(1);
    expect(hammered.velocity).toBeLessThan(held.velocity);
  });

  describe('slap', () => {
    async function open(notes: string, instrument = 'bass_4_eadg') {
      const engine = new AudioEngine();
      const yaml = `${SONG}measures:\n  - { notes: "${notes}" }\n`;
      engine.setDocument(validateEpartYaml(yaml.replace('bass_4_eadg', instrument)).document!);
      engine.setCountIn(false);
      engine.getContext();
      await new Promise((resolve) => setTimeout(resolve, 0));
      return engine;
    }
    const lead = () => sounds.played.filter((s) => s.includes('bass'));

    it('has its own sound, loaded only by the songs that use it', async () => {
      sounds.online = true;
      const engine = await open('D2/4@A5 r/2.');
      expect(sounds.asked).toContain('electric_bass_finger');
      expect(sounds.asked).not.toContain('slap_bass_1');
      const slaps = 'E1/4@E0[S] E2@D2[P] E1@E0 r';
      engine.setDocument(validateEpartYaml(`${SONG}measures:\n  - { notes: "${slaps}" }\n`).document!);
      expect(sounds.asked).toContain('slap_bass_1');
      await new Promise((resolve) => setTimeout(resolve, 0));
      engine.play();
      expect(lead()).toEqual(['slap_bass_1 28', 'slap_bass_1 40', 'electric_bass_finger 28']);
    });

    it('is synthesized without the internet, with the click of the string', async () => {
      const count = async (notes: string) => {
        const engine = await open(notes);
        sources = [];
        engine.play();
        engine.stop();
        return sources.length;
      };
      const plucked = await count('E1/4@E0 r/2.');
      expect(await count('E1/4@E0[S] r/2.')).toBe(plucked + 1);
      expect(lead()).toEqual([]);
    });

    it('is only for the bass', async () => {
      sounds.online = true;
      await open('E2/4@E0[S] r/2.', 'electric_guitar_6');
      expect(sounds.asked).not.toContain('slap_bass_1');
    });
  });

  it('strikes a linked note when nothing sounds before it', () => {
    // The loop begins on it, and ends on the one it comes from
    const alone = play(['r/2. D2/4@A5', 'E2/4@A7[h] r/2.'], { from: 1, to: 1 }, 2);
    expect(alone[0].velocity).toBeCloseTo(0.84);
    const left = play(['r/2. D2/4@A5', 'E2/4@A7[h] r/2.'], { from: 0, to: 0 }, 2);
    expect(left[0].sec).toBeLessThan(0.5);
    // Written, but on another string or after a rest
    for (const notes of ['D2/4@A5 A2@D7[h] r/2', 'D2/4@A5 r E2@A7[h] r']) {
      expect(play([notes])[1].velocity).toBeCloseTo(0.84);
    }
  });
});

describe('AudioEngine timbres', () => {
  const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
  let now = 0;
  beforeEach(() => {
    now = 0;
    const clockOfThePage = vi.spyOn(performance, 'now').mockImplementation(() => now);
    return () => clockOfThePage.mockRestore();
  });

  /** An engine that found no internet for any of its timbres. */
  async function openOffline() {
    const engine = new AudioEngine();
    engine.setDocument(validateEpartYaml(`${SONG}measures:\n  - { notes: "D2/1@A5" }\n`).document!);
    engine.setCountIn(false);
    engine.play();
    await settle();
    expect(engine.getSnapshot().soundfontStatus).toBe('fallback');
    return engine;
  }

  it('tries again the ones that failed, also in the middle of the music', async () => {
    const engine = await openOffline();
    sounds.online = true;
    now = RETRY_AFTER_MS;
    engine.play();
    expect(engine.getSnapshot().soundfontStatus).toBe('loading');
    expect(sounds.played).toEqual([]);
    await settle();
    expect(engine.getSnapshot().soundfontStatus).toBe('ready');
    advanceTo(2);
    expect(sounds.played).toEqual(['electric_bass_finger 38']);
    // What is here is not asked for again
    const { length } = sounds.asked;
    now = 10 * RETRY_AFTER_MS;
    engine.play();
    expect(sounds.asked).toHaveLength(length);
  });

  it.each(['stop', 'pause'] as const)('cuts a sampled note that is sounding on %s', async (action) => {
    const engine = new AudioEngine();
    sounds.online = true;
    engine.setDocument(validateEpartYaml(`${SONG}measures:\n  - { notes: "D2/1@A5" }\n`).document!);
    engine.setCountIn(false);
    engine.getContext();
    await settle();
    engine.play();
    advanceTo(0.5);
    const [note] = sources.filter((s) => s.buffer?.instrument);
    expect(isRoutedToOutput(note)).toBe(true);
    engine[action]();
    expect(isRoutedToOutput(note)).toBe(false);
  });

  it('does not flood the network while offline', async () => {
    const engine = await openOffline();
    const first = [...sounds.asked];
    expect(new Set(first).size).toBe(first.length);
    for (now = 100; now < RETRY_AFTER_MS; now += 500) {
      engine.play();
      engine.stop();
      engine.setDocument(doc);
      await settle();
    }
    expect(sounds.asked).toEqual(first);
    // One more round, however many times it is asked for
    now = RETRY_AFTER_MS;
    engine.play();
    engine.play();
    await settle();
    engine.play();
    expect([...sounds.asked].sort()).toEqual([...first, ...first].sort());
    // Without a request, nothing seems to be loading
    expect(engine.getSnapshot().soundfontStatus).toBe('fallback');
  });
});

describe('AudioEngine picked note', () => {
  const measures = 'measures:\n  - { notes: "C2/4 D2 E2 F2" }\n  - { notes: "G2/1" }\n';

  function createSong() {
    const engine = new AudioEngine();
    engine.setDocument(validateEpartYaml(`${SONG}${measures}`).document!);
    const strike = vi.spyOn(
      engine as unknown as { triggerLeadNotes: (midis: number[], time: number) => void },
      'triggerLeadNotes',
    );
    const struck = () =>
      strike.mock.calls.map(([midis, time]) => [midis[0], Number((time as number).toFixed(2))]);
    return { engine, strike, struck };
  }

  it('shows the place and begins on it, without a count-in, and goes on in time', () => {
    const { engine, struck } = createSong();
    engine.seekMeasure(0, 2);
    expect(engine.getSnapshot()).toMatchObject({ status: 'stopped', currentBeat: 2 });
    expect(engine.getSnapshot().activeEvent?.midi).toBe(40);

    engine.play();
    expect(engine.getSnapshot()).toMatchObject({ isCountingIn: false, currentBeat: 2 });
    advanceTo(1.2);
    expect(struck()).toEqual([[40, 0.06], [41, 0.56], [43, 1.06]]);
    // The next pass of the loop is whole again
    advanceTo(4);
    expect(struck().slice(3, 5)).toEqual([[36, 3.06], [38, 3.56]]);
  });

  it('jumps while playing, and leaves nothing of the old place sounding', () => {
    const { engine, strike, struck } = createSong();
    engine.setCountIn(false);
    engine.play();
    advanceTo(1.7);
    strike.mockClear();
    engine.seekMeasure(0, 1);
    expect(engine.getSnapshot()).toMatchObject({ status: 'playing', currentBeat: 1 });
    advanceTo(2);
    expect(struck().map(([midi]) => midi)).toEqual([38, 40, 41]);
  });

  it('forgets the note after a stop, or when another stretch is chosen', () => {
    const { engine } = createSong();
    engine.seekMeasure(0, 2);
    engine.setLoop({ enabled: true, startMeasure: 1, endMeasure: 1 });
    expect(engine.getCuedBeat()).toBeUndefined();
    engine.seekMeasure(1, 0);
    expect(engine.getCuedBeat()).toBe(0);
    engine.stop();
    expect(engine.getCuedBeat()).toBeUndefined();
  });
});

describe('AudioEngine recording', () => {
  const openSong = (skip = '') => {
    const engine = new AudioEngine();
    engine.setDocument(
      validateEpartYaml(
        `${SONG}recording: { file: take.wav, bpm: 120, offset: 1${skip} }\nmeasures:\n  - { notes: "C2/1" }\n  - { notes: "D2/1" }\n`,
      ).document!,
    );
    engine.setCountIn(false);
    engine.setBpm(120);
    return engine;
  };
  /** Place in the "file" and moment of each slice of the recording. */
  const slices = () =>
    sources
      .filter((s) => s.buffer && s.buffer.length > 20 && s.buffer.getChannelData()[0] >= 100)
      .map((s) => ({ from: s.buffer!.getChannelData()[0], at: s.startTime }));

  it('is ready for the first play when the song was already open', async () => {
    vi.stubGlobal('fetch', async () => ({ ok: true, arrayBuffer: async () => new ArrayBuffer(8) }));
    const engine = openSong();
    await new Promise((resolve) => setTimeout(resolve, 0));
    engine.play();
    expect(slices()[0].from).toBe(100);
    expect(slices()[0].at).toBeCloseTo(0.06);
  });

  it('skips the measures that were taken out of the tab', async () => {
    vi.stubGlobal('fetch', async () => ({ ok: true, arrayBuffer: async () => new ArrayBuffer(8) }));
    const engine = openSong(', skip: [2]');
    await new Promise((resolve) => setTimeout(resolve, 0));
    engine.play();
    advanceTo(2.5);
    expect(slices().map((s) => s.from)).toEqual([100, 500]);
  });

  it('joins in the middle of the measure when it is late, in time with the tab', async () => {
    let arrive = () => {};
    const file = new Promise<void>((resolve) => (arrive = resolve));
    vi.stubGlobal('fetch', async () => {
      await file;
      return { ok: true, arrayBuffer: async () => new ArrayBuffer(8) };
    });
    openSong().play();
    advanceTo(0.76);
    expect(slices()).toEqual([]);
    arrive();
    await new Promise((resolve) => setTimeout(resolve, 0));

    const [joined] = slices();
    expect(joined.at).toBeGreaterThan(clock);
    expect(joined.at).toBeLessThan(clock + 0.1);
    // The song began at 0.06, one second into the "file" of 100 samples per second
    expect(Math.abs(joined.from - (100 + (joined.at - 0.06) * 100))).toBeLessThanOrEqual(1);
    advanceTo(2);
    expect(slices()).toHaveLength(2);
    expect(slices()[1].from).toBe(300);
  });

  it.each([
    ['muted from the start', 0],
    ['muted for a moment', 0.5],
  ])('comes back in the middle of the measure, and only once, when %s', async (_, mutedAt) => {
    vi.stubGlobal('fetch', async () => ({ ok: true, arrayBuffer: async () => new ArrayBuffer(8) }));
    const engine = openSong();
    await new Promise((resolve) => setTimeout(resolve, 0));
    const mute = (muteRecording: boolean) =>
      engine.setMixer({
        bass: 1,
        comp: 1,
        drums: 1,
        recording: 1,
        muteBass: false,
        muteComp: false,
        muteDrums: false,
        muteRecording,
      });
    if (mutedAt === 0) mute(true);
    engine.play();
    advanceTo(mutedAt);
    mute(true);
    advanceTo(0.76);
    mute(false);

    const heard = sources.filter(
      (s) => s.buffer && s.buffer.length > 20 && s.buffer.getChannelData()[0] >= 100 && isRoutedToOutput(s),
    );
    expect(heard).toHaveLength(1);
    expect(heard[0].startTime).toBeGreaterThan(clock);
    expect(heard[0].startTime).toBeLessThan(clock + 0.1);
    // In time with the tab, which began at 0.06, one second into the "file"
    const from = heard[0].buffer!.getChannelData()[0];
    expect(Math.abs(from - (100 + (heard[0].startTime - 0.06) * 100))).toBeLessThanOrEqual(1);
  });

  it.each([
    [120, 200],
    [60, 400],
  ])('plays each measure of the recording under its own bars at %s BPM', async (bpm, samples) => {
    vi.stubGlobal('fetch', async () => ({ ok: true, arrayBuffer: async () => new ArrayBuffer(8) }));
    const engine = new AudioEngine();
    engine.setDocument(
      validateEpartYaml(
        `${SONG}recording: { file: take.wav, bpm: 120, offset: 1 }\nmeasures:\n  - { notes: "C2/1" }\n  - { notes: "D2/1" }\n`,
      ).document!,
    );
    engine.setCountIn(false);
    engine.setBpm(bpm);
    engine.play();
    engine.stop();
    await new Promise((resolve) => setTimeout(resolve, 0));
    sources = [];
    engine.play();
    advanceTo((samples / 100) * 1.5);
    const slices = sources.filter((s) => s.buffer && s.buffer.length >= samples);
    // The "file" peaks around 950, and its bus brings that to a level that leaves the tab heard
    const bus = slices[0].output!.output!.output!;
    expect(bus.gain.value * 950).toBeCloseTo(0.3 * 0.8, 1);
    expect(slices).toHaveLength(2);
    // Beat 1 is one second into the recording, and a measure of it lasts two
    expect(slices.map((s) => Math.round(s.buffer!.getChannelData()[0] / 10) * 10)).toEqual([100, 300]);
    expect(slices[1].startTime - slices[0].startTime).toBeCloseTo(samples / 100);

    // From the third beat of the second measure: four seconds in, with half a measure to go
    engine.stop();
    sources = [];
    engine.seekMeasure(1, 2);
    engine.play();
    const [slice] = sources.filter((s) => s.buffer && s.buffer.length >= samples / 2);
    expect(Math.round(slice.buffer!.getChannelData()[0] / 10) * 10).toBe(400);
    expect(Math.round(slice.buffer!.length / 10) * 10).toBe(samples / 2);
    expect(slice.startTime - clock).toBeCloseTo(0.06);
    vi.unstubAllGlobals();
  });
});

describe('AudioEngine for the assessment', () => {
  it('counts in, plays the loop a single time and tells when each measure sounds', () => {
    const statuses: string[] = [];
    const measures: Array<[number, number]> = [];
    const engine = createEngine({ onStatusChange: (status) => statuses.push(status) });
    engine.setLoop({ enabled: true, startMeasure: 0, endMeasure: 1 });
    engine.onMeasureScheduled = (m) => measures.push([m.measureIndex, m.startTime]);
    engine.play(0, { forceCountIn: true, once: true });
    advanceTo(20);
    expect(measures.map(([index]) => index)).toEqual([0, 1]);
    // Four beats of count-in, and then four of the first measure
    expect(measures[0][1]).toBeGreaterThanOrEqual(4);
    expect(measures[1][1] - measures[0][1]).toBeCloseTo(4);
    expect(statuses.at(-1)).toBe('stopped');

    engine.play(0);
    advanceTo(20 + 10);
    expect(measures.slice(2).map(([index]) => index)).toEqual([0, 1, 0]);
  });

  it('begins with the count-in on the measure asked for, even after a note was picked', () => {
    const measures: Array<[number, number]> = [];
    const engine = createEngine();
    engine.seekMeasure(1, 2);
    engine.onMeasureScheduled = (m) => measures.push([m.measureIndex, m.startTime]);
    const start = clock;
    engine.play(0, { forceCountIn: true, once: true });
    advanceTo(start + 6);
    expect(measures[0][0]).toBe(0);
    expect(measures[0][1] - start).toBeGreaterThanOrEqual(4);
  });

  it('leaves the lead out whatever the mixer says, until told otherwise', () => {
    const engine = createEngine();
    engine.getContext();
    const lead = () => (engine as unknown as { bassGain: FakeNode }).bassGain.gain.value;
    engine.silenceLead(true);
    expect(lead()).toBe(0);
    engine.setMixer({
      bass: 0.7,
      comp: 1,
      drums: 1,
      recording: 1,
      muteBass: false,
      muteComp: false,
      muteDrums: false,
      muteRecording: false,
    });
    expect(lead()).toBe(0);
    engine.silenceLead(false);
    expect(lead()).toBe(0.7);
  });

  it('tells when each click of the calibration sounds', () => {
    const engine = createEngine();
    const times = engine.playClicks(60, 3);
    expect(times.map((t) => Number((t - times[0]).toFixed(3)))).toEqual([0, 1, 2]);
    const played = new Set(sources.map((s) => Number(s.startTime.toFixed(3))));
    for (const time of times) expect(played).toContain(Number(time.toFixed(3)));
  });
});
