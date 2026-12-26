/** Harmonics of a note that are looked for. */
const HARMONICS = 5;
/** Harmonics of the other notes that may be mistaken for them. */
const OTHER_HARMONICS = 16;
/** Closer than this, in half steps, two harmonics cannot be told apart. */
const BLUR = 0.8;
/** What is this far below the strongest harmonic of the sound is not there, in dB. */
const FAINT = 32;
/** From here on, a harmonic is surely being played. */
const CLEAR = 22;
/** How much a harmonic stands out of what is a half step away on each side, in dB. */
const PEAK = 1.5;

const frequencyOf = (midi: number) => 440 * 2 ** ((midi - 69) / 12);
const halfSteps = (ratio: number) => 12 * Math.log2(ratio);

/** Whether a note seems to be in the sound; null when there is no telling. */
export type Presence = boolean | null;

/** Whether a pitch is a harmonic of a lower one, and hides inside it. */
export function isHarmonic(low: number, high: number): boolean {
  const ratio = 2 ** ((high - low) / 12);
  return high > low && Math.abs(halfSteps(ratio / Math.round(ratio))) < 0.4;
}

/** A piece of a note as it rings, kept to look for the pitches it is made of. */
export class PitchProfile {
  private readonly levels = new Map<number, number>();
  private strongest: number | null = null;
  /** Faded in and out, or its ends would sound like pitches that are not there. */
  private readonly sound: Float32Array;

  constructor(
    sound: Float32Array,
    private readonly rate: number,
  ) {
    const turn = (2 * Math.PI) / Math.max(1, sound.length - 1);
    this.sound = sound.map((v, i) => v * (0.5 - 0.5 * Math.cos(turn * i)));
  }

  /** Tells if one of the notes that should sound together does, by the harmonics only it has. */
  hears(midi: number, others: readonly number[]): Presence {
    const own: boolean[] = [];
    for (let harmonic = 1; harmonic <= HARMONICS; harmonic++) {
      const hz = harmonic * frequencyOf(midi);
      if (hz > this.rate * 0.4 || others.some((other) => this.isShared(hz, other))) continue;
      const level = this.levelAt(hz) - this.loudest();
      const step = 2 ** (1 / 12);
      const beside = Math.max(this.levelAt(hz / step), this.levelAt(hz * step)) - this.loudest();
      const standsOut = level - beside >= PEAK;
      if (standsOut && level > -CLEAR) return true;
      own.push(standsOut && level > -FAINT);
    }
    if (own.length === 0) return null;
    // A faint trace may be the note played softly, or another string ringing along
    return own.some(Boolean) ? null : false;
  }

  private isShared(hz: number, other: number): boolean {
    const base = frequencyOf(other);
    const nearest = Math.max(1, Math.round(hz / base));
    return nearest <= OTHER_HARMONICS && Math.abs(halfSteps(hz / (nearest * base))) < BLUR;
  }

  /** The strongest harmonic a bass may have in the sound, to compare the others with. */
  private loudest(): number {
    if (this.strongest === null) {
      let strongest = -Infinity;
      for (let midi = 23; midi <= 79; midi++) {
        strongest = Math.max(strongest, this.levelAt(frequencyOf(midi)));
      }
      this.strongest = strongest;
    }
    return this.strongest;
  }

  /** Loudness of a frequency, in dB, with the string a little out of tune if need be. */
  private levelAt(hz: number): number {
    const known = this.levels.get(hz);
    if (known !== undefined) return known;
    const level = Math.max(...[0.994, 1, 1.006].map((bend) => this.measure(hz * bend)));
    this.levels.set(hz, level);
    return level;
  }

  /** Goertzel over the whole piece. */
  private measure(hz: number): number {
    const { sound, rate } = this;
    const turn = (2 * Math.PI * hz) / rate;
    const factor = 2 * Math.cos(turn);
    let [before, last] = [0, 0];
    for (let i = 0; i < sound.length; i++) {
      const next = sound[i] + factor * last - before;
      before = last;
      last = next;
    }
    const power = last * last + before * before - factor * last * before;
    return 10 * Math.log10(power / (sound.length * sound.length) + 1e-14);
  }
}
