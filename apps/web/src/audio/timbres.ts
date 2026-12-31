import { Soundfont } from 'smplr';

/** A sampled instrument, by its name in the sound bank, and how loud it is there. */
export interface TimbreSpec {
  name: string;
  volume: number;
}

export interface TimbreNote {
  /** As a MIDI number. */
  note: number;
  time: number;
  duration: number;
  /** From 0 to 127. */
  velocity: number;
}

/** The samples come from the bank much quieter than the synthesizers. */
const EXTRA_GAIN = 5;
/** How long a note takes to fade once its time is over. */
const RELEASE_SEC = 0.2;

/** The bank counts volumes and velocities as MIDI does. */
const midiToGain = (value: number) => (value * value) / 16129;

/** How long one that failed rests before another try, so that being offline does not flood the network. */
export const RETRY_AFTER_MS = 10_000;

/**
 * A sampled instrument, which comes from the internet. `smplr` finds and decodes the samples, but
 * does not play them: once a note has its length, it cannot be cut short there. Here each one goes
 * through the output it is given, for who shuts that to silence it.
 */
export class Timbre {
  private sf: Soundfont | null = null;
  private isReady = false;
  /** When it failed to load, on the clock of the page. */
  private failedAt: number | null = null;
  /** Fails when the samples cannot be fetched. */
  readonly loaded: Promise<void>;

  constructor(
    private readonly ctx: AudioContext,
    private readonly spec: TimbreSpec,
  ) {
    this.loaded = this.load();
    // Whoever does not wait for it finds out in `play`
    this.loaded.catch(() => {
      this.failedAt = performance.now();
    });
  }

  private async load(): Promise<void> {
    this.sf = new Soundfont(this.ctx, { instrument: this.spec.name });
    await this.sf.load;
    this.isReady = true;
  }

  get isLoading(): boolean {
    return !this.isReady && this.failedAt === null;
  }

  /** Whether it failed long enough ago to be worth another try. */
  get canRetry(): boolean {
    return this.failedAt !== null && performance.now() - this.failedAt >= RETRY_AFTER_MS;
  }

  /** Plays some notes, or tells that it cannot, for a synthesizer to do it instead. */
  play(notes: readonly TimbreNote[], output: AudioNode): boolean {
    if (!this.sf || !this.isReady) return false;
    try {
      for (const note of notes) this.start(this.sf, note, output);
      return true;
    } catch {
      return false;
    }
  }

  private start(sf: Soundfont, { note, time, duration, velocity }: TimbreNote, output: AudioNode): void {
    const region = sf.group.regions.find(
      ({ midiLow = 0, midiHigh = 127 }) => note >= midiLow && note <= midiHigh,
    );
    const buffers: Record<string, AudioBuffer | undefined> = sf['player'].buffers;
    const buffer = region?.sampleName && buffers[region.sampleName];
    if (!buffer) throw new Error(`No sample for ${note}`);

    const { ctx } = this;
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    // Not `detune`, which some browsers do not have here
    source.playbackRate.value = 2 ** ((note - region.midiPitch) / 12);
    const amp = ctx.createGain();
    const peak = midiToGain(velocity) * midiToGain(this.spec.volume) * EXTRA_GAIN;
    const end = Math.max(time, ctx.currentTime) + duration;
    amp.gain.setValueAtTime(peak, time);
    amp.gain.setValueAtTime(peak, end);
    amp.gain.linearRampToValueAtTime(0, end + RELEASE_SEC);
    source.connect(amp);
    amp.connect(output);
    source.start(time);
    source.stop(end + RELEASE_SEC);
  }
}

/**
 * Timbres, each loaded the first time it is asked for. One that failed is loaded again when
 * somebody asks for it later.
 */
export class TimbreSet {
  private readonly timbres = new Map<string, Timbre>();

  constructor(private readonly ctx: AudioContext) {}

  load(spec: TimbreSpec): Timbre {
    const known = this.timbres.get(spec.name);
    if (known && !known.canRetry) return known;
    const timbre = new Timbre(this.ctx, spec);
    this.timbres.set(spec.name, timbre);
    return timbre;
  }

  /** A timbre that was already asked for. */
  get(name: string): Timbre | undefined {
    return this.timbres.get(name);
  }
}
