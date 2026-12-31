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

/** A sampled instrument, which comes from the internet. */
export class Timbre {
  private sf: Soundfont | null = null;
  private isReady = false;
  /** Fails when the samples cannot be fetched. */
  readonly loaded: Promise<void>;

  constructor(ctx: AudioContext, destination: AudioNode, spec: TimbreSpec) {
    this.loaded = this.load(ctx, destination, spec);
    // Whoever does not wait for it finds out in `play`
    this.loaded.catch(() => undefined);
  }

  private async load(ctx: AudioContext, destination: AudioNode, spec: TimbreSpec): Promise<void> {
    this.sf = new Soundfont(ctx, { instrument: spec.name, destination, volume: spec.volume });
    await this.sf.load;
    this.isReady = true;
  }

  /** Plays some notes, or tells that it cannot, for a synthesizer to do it instead. */
  play(notes: readonly TimbreNote[]): boolean {
    if (!this.sf || !this.isReady) return false;
    try {
      for (const note of notes) this.sf.start(note);
      return true;
    } catch {
      return false;
    }
  }

  stop(): void {
    if (this.isReady) this.sf?.stop();
  }
}

/** The timbres that sound through one output, each loaded the first time it is asked for. */
export class TimbreSet {
  private readonly timbres = new Map<string, Timbre>();

  constructor(
    private readonly ctx: AudioContext,
    private readonly destination: AudioNode,
  ) {}

  load(spec: TimbreSpec): Timbre {
    const known = this.timbres.get(spec.name);
    if (known) return known;
    const timbre = new Timbre(this.ctx, this.destination, spec);
    this.timbres.set(spec.name, timbre);
    return timbre;
  }

  /** A timbre that was already asked for. */
  get(name: string): Timbre | undefined {
    return this.timbres.get(name);
  }

  /** Lets a timbre be loaded again. */
  forget(name: string): void {
    this.timbres.delete(name);
  }

  /** Silences everything, also what was scheduled. */
  stop(): void {
    for (const timbre of this.timbres.values()) timbre.stop();
  }
}
