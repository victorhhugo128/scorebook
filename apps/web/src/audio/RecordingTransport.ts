import { beatsBetween, boostFor, type BeatGrid } from '../recording-preview';

/** Clicks are scheduled this far ahead, as timers run once a second in a tab left in the back. */
const AHEAD_SEC = 1.5;
const TIMER_MS = 200;
/** Time for the sound card to be ready for what starts now. */
const START_DELAY_SEC = 0.05;

export interface RecordingLevels {
  recording: number;
  click: number;
}

/**
 * Plays a recording with a click on its beats. Both follow the clock of the same audio context, so
 * they stay together when the player pauses, jumps, or corrects the beats while listening.
 */
export class RecordingTransport {
  private ctx: AudioContext | null = null;
  private recordingGain: GainNode | null = null;
  private clickGain: GainNode | null = null;
  private source: AudioBufferSourceNode | null = null;
  private timer: ReturnType<typeof setInterval> | undefined;
  private clicks: Array<{ time: number; tone: OscillatorNode }> = [];
  /** Place in the recording, and the moment of the context when it sounds, or sounded. */
  private from = 0;
  private startedAt = 0;
  /** Up to where in the recording the clicks are already scheduled. */
  private scheduledTo = 0;
  private grid: BeatGrid | null = null;
  private levels: RecordingLevels = { recording: 0.8, click: 0.5 };
  private readonly boost: number;

  /** Told when it starts and stops, also by itself at the end. */
  onPlayingChange: (playing: boolean) => void = () => {};

  constructor(
    private readonly audio: AudioBuffer,
    /** How loud the recording is, from 0 to 1. */
    peak: number,
    private readonly createContext: () => AudioContext = () => new AudioContext(),
  ) {
    // Or the click would cover the quiet ones
    this.boost = boostFor(peak);
  }

  get playing(): boolean {
    return this.source !== null;
  }

  /** Place in the recording that is being heard, in seconds. */
  get position(): number {
    if (!this.ctx || !this.source) return this.from;
    // What was just played still takes a while to leave the speakers
    return this.placeAt(this.ctx.currentTime - (this.ctx.outputLatency || 0));
  }

  play(): void {
    if (this.source) return;
    const ctx = this.open();
    void ctx.resume();
    if (this.from >= this.audio.duration - 0.05) this.from = 0;
    this.start(ctx);
    this.timer = setInterval(() => this.schedule(), TIMER_MS);
    this.onPlayingChange(true);
  }

  pause(): void {
    if (!this.source) return;
    this.halt(this.position);
    this.onPlayingChange(false);
  }

  seek(place: number): void {
    const target = Math.min(this.audio.duration, Math.max(0, place));
    if (!this.source || !this.ctx) {
      this.from = target;
      return;
    }
    this.silence(target);
    this.start(this.ctx);
  }

  /** Changes the beats, also while playing; null leaves the recording without clicks. */
  setGrid(grid: BeatGrid | null): void {
    this.grid = grid;
    if (!this.source || !this.ctx) return;
    const now = this.ctx.currentTime;
    // The ones already sounding are left to end
    this.dropClicks(now);
    this.scheduledTo = this.placeAt(now);
    this.schedule();
  }

  setLevels(levels: RecordingLevels): void {
    this.levels = levels;
    if (!this.ctx) return;
    this.recordingGain?.gain.setTargetAtTime(levels.recording * this.boost, this.ctx.currentTime, 0.02);
    this.clickGain?.gain.setTargetAtTime(levels.click, this.ctx.currentTime, 0.02);
  }

  close(): void {
    this.halt(0);
    void this.ctx?.close();
    this.ctx = null;
  }

  private placeAt(contextTime: number): number {
    const elapsed = Math.max(0, contextTime - this.startedAt);
    return Math.min(this.audio.duration, this.from + elapsed);
  }

  /** The context is only created when the player asks for sound, as browsers require. */
  private open(): AudioContext {
    if (this.ctx) return this.ctx;
    const ctx = this.createContext();
    // A bump that the boost makes too loud must not hurt
    const limiter = ctx.createDynamicsCompressor();
    limiter.threshold.value = -3;
    limiter.ratio.value = 20;
    limiter.attack.value = 0.002;
    limiter.connect(ctx.destination);
    this.recordingGain = ctx.createGain();
    this.recordingGain.gain.value = this.levels.recording * this.boost;
    this.recordingGain.connect(limiter);
    this.clickGain = ctx.createGain();
    this.clickGain.gain.value = this.levels.click;
    this.clickGain.connect(limiter);
    this.ctx = ctx;
    return ctx;
  }

  private start(ctx: AudioContext): void {
    const source = ctx.createBufferSource();
    source.buffer = this.audio;
    source.connect(this.recordingGain!);
    source.onended = () => {
      if (this.source !== source) return;
      this.halt(0);
      this.onPlayingChange(false);
    };
    this.startedAt = ctx.currentTime + START_DELAY_SEC;
    this.scheduledTo = this.from;
    source.start(this.startedAt, this.from);
    this.source = source;
    this.schedule();
  }

  /** Stops the sound, to go on later from another place. */
  private silence(place: number): void {
    const { source } = this;
    this.source = null;
    source?.stop();
    source?.disconnect();
    this.dropClicks(-Infinity);
    this.from = place;
  }

  private halt(place: number): void {
    clearInterval(this.timer);
    this.silence(place);
  }

  private dropClicks(after: number): void {
    for (const { time, tone } of this.clicks) if (time > after) tone.disconnect();
    this.clicks = this.clicks.filter(({ time }) => time <= after);
  }

  private schedule(): void {
    const { ctx, grid } = this;
    if (!ctx || !this.source) return;
    this.clicks = this.clicks.filter(({ time }) => time > ctx.currentTime - 0.1);
    const to = Math.min(this.audio.duration, this.placeAt(ctx.currentTime) + AHEAD_SEC);
    if (to <= this.scheduledTo) return;
    if (grid) {
      for (const beat of beatsBetween(grid, this.scheduledTo, to)) {
        this.click(ctx, this.startedAt + beat.time - this.from, beat.accent);
      }
    }
    this.scheduledTo = to;
  }

  private click(ctx: AudioContext, time: number, accent: boolean): void {
    const tone = ctx.createOscillator();
    const level = ctx.createGain();
    tone.frequency.value = accent ? 1760 : 1175;
    level.gain.setValueAtTime(accent ? 0.9 : 0.6, time);
    level.gain.exponentialRampToValueAtTime(0.001, time + 0.05);
    tone.connect(level);
    level.connect(this.clickGain!);
    tone.start(time);
    tone.stop(time + 0.06);
    this.clicks.push({ time, tone });
  }
}
