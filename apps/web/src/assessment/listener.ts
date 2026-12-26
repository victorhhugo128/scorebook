import { PitchProfile } from './pitch-profile';
import { Spectrum } from './spectrum';

/** A note heard in what the player plays. */
export interface HeardNote {
  /** When it began, in seconds, on the clock of the samples. */
  time: number;
  /** Null when there was no clear pitch, as in a dead note. */
  midi: number | null;
  /** `attack` was plucked; `legato` only changed pitch, as in a hammer-on or a slide. */
  kind: 'attack' | 'legato';
  /** Loudness of the attack, in dB below the loudest moments of the performance. */
  level: number;
  /** Too weak to be sure that it is a new note, and not the last one still ringing. */
  doubtful: boolean;
  /** How much louder it got when it began, in dB; only of an attack. */
  rise?: number;
  /**
   * What sounds after an attack, to look for a second note. It comes a little after the note, and
   * not at all when the next one is too close.
   */
  profile?: PitchProfile;
  /**
   * It went to a harmonic of the note before: a string that rings on often seems to do that by
   * itself, so it only means something where the score asks for it.
   */
  harmonic?: boolean;
}

export interface ListenerOptions {
  /** Lowest and highest notes of the instrument. */
  range: { low: number; high: number };
  /** Above 1, softer notes count; below it, only the louder ones do. */
  sensitivity?: number;
  onNote: (note: HeardNote) => void;
}

/** Enough for a bass, whose attack is what sounds highest. */
const TARGET_RATE = 11025;

// Attacks
const SPECTRUM_SIZE = 256;
const HOP_SEC = 0.0058;
const BANDS = 30;
/** Frames between the two spectra compared to see what got louder. */
const LAG = 3;
/** What is this far below the loudest moment counts as silence, in dB. */
const DYNAMIC_RANGE = 60;
const ATTACK_THRESHOLD = 2.7;
/** Softer than this, an attack is more likely a finger brushing a string. */
const FAINT_LEVEL = -24;
const NEIGHBOURS = 5;
const MIN_GAP_SEC = 0.06;
/** The loudness reference forgets a loud moment at this pace, in dB per second. */
const PEAK_FALL = 0.6;
/** Pitches are not looked for this far below the loudest moment, in dB. */
const SILENCE = 45;
/** The attack is the climb of the flux, which reaches its top a little later. */
const PEAK_DELAY_SEC = 0.006;

/** Smaller holes are only the clock being rounded. */
const LOST_SEC = 0.01;
/** Enough silence for the listener to forget the sound from before a hole. */
const MAX_SILENCE_SEC = 1;

// Pitch
/** Above this there is little of the pitch and much of the pluck and of the frets. */
const TONE_HZ = 1000;
const TONE_TAPS = 33;
const PITCH_WINDOW_SEC = 0.04;
/** The noise of the pluck says nothing about the pitch. */
const PLUCK_SEC = 0.012;
/** How much of a note is heard before its pitch is told; one that is not clear yet gets more tries. */
const PITCH_EVIDENCE_SEC = 0.07;
const PITCH_TRIES = 3;
/** A dead note loses this much in the time it takes to hear the pitch of the others, in dB. */
const DEAD_FALL = 15;
const CLEAR_DIP = 0.12;
const FAINT_DIP = 0.2;
const LEGATO_FRAMES = 6;
/** How much of a note is needed to tell apart the pitches in it, and how much is better. */
const PROFILE_MIN_SEC = 0.12;
const PROFILE_SEC = 0.25;
/** The next pluck is noticed a little after the finger has already silenced the string. */
const PROFILE_END_SEC = 0.04;

export const frequencyToMidi = (hz: number) => 69 + 12 * Math.log2(hz / 440);
const midiToFrequency = (midi: number) => 440 * 2 ** ((midi - 69) / 12);

interface OpenNote {
  time: number;
  /** Sample where it was noticed, already past the noise of the pluck. */
  from: number;
  level: number;
  rise: number;
  /** Its attack is so weak that only another pitch tells it from the note before. */
  weak: boolean;
  /** Sum over its frames of how unlike itself the sound is when delayed by each lag. */
  sum: Float64Array;
  frames: number;
  /** Pitch of the frame that showed it best, for notes too short for a good average. */
  clearest: { dip: number; lag: number } | null;
  tries: number;
}

/**
 * Hears the notes of a bass line as it is played, one at a time. The samples may come in pieces of
 * any size. Attacks are found in the sudden growth of the spectrum, and pitches with YIN, whose
 * curve is averaged over the beginning of the note, because the low strings take long to show theirs.
 */
export class NoteListener {
  private readonly step: number;
  private readonly rate: number;
  private readonly filter: Float64Array;
  private readonly toneFilter: Float64Array;
  private readonly hop: number;
  private readonly pitchWindow: number;
  private readonly minLag: number;
  private readonly maxLag: number;
  private readonly spectrum = new Spectrum(SPECTRUM_SIZE);
  private readonly bandOf: Int16Array;
  private readonly bandSizes: Float64Array;

  /** Raw samples the filter still needs. */
  private raw: Float32Array = new Float32Array(0);
  /** Low-rate samples, the first of which was the number `origin` to be heard. */
  private sound: Float32Array = new Float32Array(0);
  /** The same samples without the high frequencies, as far as they are known. */
  private tone: Float32Array = new Float32Array(0);
  private origin = 0;
  private startTime: number | null = null;
  /** Raw samples so far. */
  private received = 0;
  private frame = 0;

  private peak = -Infinity;
  private levels: Float64Array[] = [];
  private flux: number[] = [];
  private loudness: number[] = [];
  private lastAttack = -Infinity;
  private open: OpenNote | null = null;
  private sounding: number | null = null;
  /** Harmonic of the note sounding that it seems to have gone to, or the note itself, once back. */
  private leapt: number | null = null;
  private run: { midi: number; start: number; length: number } | null = null;
  /** The last note plucked, while what sounds after it is still being gathered. */
  private ringing: { note: HeardNote; from: number } | null = null;

  /** Loudness of the latest instant, in dB below full scale. */
  level = -Infinity;
  /** Pitch of the latest instant, with its fraction of a semitone. */
  pitch: number | null = null;

  constructor(
    private readonly sampleRate: number,
    private readonly options: ListenerOptions,
  ) {
    this.step = Math.max(1, Math.round(sampleRate / TARGET_RATE));
    this.rate = sampleRate / this.step;
    this.filter = lowPass(this.step === 1 ? 1 : this.step * 12 + 1, 0.45 / this.step);
    this.toneFilter = lowPass(TONE_TAPS, TONE_HZ / this.rate);
    this.hop = Math.round(HOP_SEC * this.rate);
    this.pitchWindow = Math.round(PITCH_WINDOW_SEC * this.rate);
    this.minLag = Math.floor(this.rate / midiToFrequency(options.range.high + 1));
    this.maxLag = Math.ceil(this.rate / midiToFrequency(options.range.low - 1));

    this.bandOf = new Int16Array(SPECTRUM_SIZE / 2 + 1).fill(-1);
    this.bandSizes = new Float64Array(BANDS);
    const top = SPECTRUM_SIZE / 2;
    for (let bin = 1; bin <= top; bin++) {
      const band = Math.min(BANDS - 1, Math.floor((Math.log2(bin) / Math.log2(top)) * BANDS));
      this.bandOf[bin] = band;
      this.bandSizes[band] += 1;
    }
  }

  /** `time` is when the first of the samples sounded. */
  push(samples: Float32Array, time: number): void {
    this.startTime ??= time;
    // A busy browser may lose some of the sound: without it, all that follows would seem early
    const lost = time - (this.startTime + this.received / this.sampleRate);
    if (lost > LOST_SEC) {
      const silence = Math.round(Math.min(lost, MAX_SILENCE_SEC) * this.sampleRate);
      this.startTime += lost - silence / this.sampleRate;
      samples = concat(new Float32Array(silence), samples);
    }
    this.received += samples.length;
    const raw = concat(this.raw, samples);
    const low = applyFilter(raw, 0, this.filter, this.step);
    this.raw = raw.slice(low.length * this.step);
    this.sound = concat(this.sound, low);
    this.tone = concat(this.tone, applyFilter(this.sound, this.tone.length, this.toneFilter, 1));
    this.listen();
  }

  /** Tells the last note, when nothing else will come. */
  flush(): void {
    this.closeNote();
    this.describeRinging(this.origin + this.sound.length);
  }

  private timeOf(sample: number): number {
    return (this.startTime ?? 0) + (sample * this.step + this.filter.length / 2) / (this.rate * this.step);
  }

  private listen(): void {
    const needed = Math.max(SPECTRUM_SIZE, this.pitchWindow + this.maxLag + TONE_TAPS);
    for (;;) {
      const at = this.frame * this.hop - this.origin;
      if (at + needed > this.sound.length) break;
      this.hearAttack(at);
      this.hearPitch(at);
      this.frame += 1;
    }
    const heardUntil = this.origin + this.sound.length;
    if (this.ringing && heardUntil >= this.ringing.from + PROFILE_SEC * this.rate) {
      this.describeRinging(heardUntil);
    }
    const oldest = Math.min(
      this.frame * this.hop,
      this.ringing?.from ?? Infinity,
      this.open?.from ?? Infinity,
    );
    const keep = Math.max(0, oldest - this.origin);
    this.sound = this.sound.slice(keep);
    this.tone = this.tone.slice(keep);
    this.origin += keep;
  }

  /** Tells what pitches there are in the last note plucked, from what sounded until a sample. */
  private describeRinging(until: number): void {
    const ringing = this.ringing;
    if (!ringing) return;
    this.ringing = null;
    const length = Math.min(until - ringing.from, Math.round(PROFILE_SEC * this.rate));
    const first = ringing.from - this.origin;
    if (first < 0 || length < PROFILE_MIN_SEC * this.rate) return;
    ringing.note.profile = new PitchProfile(this.sound.slice(first, first + length), this.rate);
  }

  private hearAttack(at: number): void {
    const power = this.spectrum.measure(this.sound, at);
    const bands = new Float64Array(BANDS);
    let total = 0;
    for (let bin = 1; bin < power.length; bin++) {
      bands[this.bandOf[bin]] += power[bin];
      total += power[bin];
    }
    // A full-scale sine has about size²/16 of power here
    const reference = (SPECTRUM_SIZE * SPECTRUM_SIZE * 3) / 32;
    this.level = 10 * Math.log10(total / reference + 1e-12);
    this.peak = Math.max(this.level, this.peak - PEAK_FALL * (this.hop / this.rate), -45);
    const floor = this.peak - DYNAMIC_RANGE;
    for (let band = 0; band < BANDS; band++) {
      const mean = bands[band] / (reference * Math.max(1, this.bandSizes[band]));
      bands[band] = Math.max(floor, 10 * Math.log10(mean + 1e-12));
    }
    this.levels.push(bands);
    if (this.levels.length > LAG + 1) this.levels.shift();
    let growth = 0;
    const before = this.levels[0];
    let used = 0;
    for (let band = 0; band < BANDS; band++) {
      if (this.bandSizes[band] === 0) continue;
      used += 1;
      growth += Math.max(0, bands[band] - before[band]);
    }
    this.flux.push(growth / used);
    this.loudness.push(this.level);
    if (this.flux.length > 40) {
      this.flux.shift();
      this.loudness.shift();
    }

    const index = this.flux.length - 1 - NEIGHBOURS;
    if (index < LAG) return;
    const value = this.flux[index];
    for (let i = index - NEIGHBOURS; i <= index + NEIGHBOURS; i++) {
      if (i >= 0 && (this.flux[i] > value || (this.flux[i] === value && i < index))) return;
    }
    // The middle value, because a mean would grow with the attack of the note before
    const around = this.flux.slice(Math.max(0, index - 20)).sort((a, b) => a - b);
    const usual = around[Math.floor(around.length / 2)];
    const threshold = ATTACK_THRESHOLD / (this.options.sensitivity ?? 1);
    if (value < usual + threshold) return;
    const loudest = Math.max(...this.loudness.slice(index));
    if (loudest < this.peak - 38) return;

    const frame = this.frame - NEIGHBOURS;
    const time = this.timeOf(frame * this.hop + SPECTRUM_SIZE / 2) - PEAK_DELAY_SEC;
    if (time - this.lastAttack < MIN_GAP_SEC) return;
    this.lastAttack = time;
    this.closeNote();
    this.describeRinging(frame * this.hop - Math.round(PROFILE_END_SEC * this.rate));
    const quietest = Math.min(...this.loudness.slice(Math.max(0, index - 12), index + 1));
    this.open = {
      time,
      from: this.frame * this.hop,
      level: loudest - this.peak,
      rise: loudest - quietest,
      weak: value < usual + 2 * threshold && loudest - quietest < 3,
      sum: new Float64Array(this.maxLag + 1),
      frames: 0,
      clearest: null,
      tries: 1,
    };
    this.run = null;
  }

  private hearPitch(at: number): void {
    // Every other instant is enough
    if (this.frame % 2 !== 0) return;
    const begins = this.timeOf(this.frame * this.hop + TONE_TAPS / 2);
    if (this.level < this.peak - SILENCE) {
      this.pitch = null;
      this.run = null;
      if (this.open && begins >= this.open.time + PLUCK_SEC) this.closeNote();
      return;
    }
    const curve = this.difference(at);
    const lag = this.bestLag(curve, CLEAR_DIP);
    this.pitch = lag === null ? null : frequencyToMidi(this.rate / lag);

    if (this.open && begins >= this.open.time + PLUCK_SEC) {
      for (let i = 0; i < curve.length; i++) this.open.sum[i] += curve[i];
      this.open.frames += 1;
      if (lag !== null) {
        const dip = curve[Math.round(lag)];
        if (!this.open.clearest || dip < this.open.clearest.dip) this.open.clearest = { dip, lag };
      }
      if (begins - this.open.time >= PITCH_EVIDENCE_SEC * this.open.tries) this.tellPitch();
    } else if (!this.open) {
      this.followLegato(begins);
    }
  }

  /** Notices a new pitch that lasts, though nothing was plucked. */
  private followLegato(time: number): void {
    const midi = this.pitch === null ? null : Math.round(this.pitch);
    if (midi === null) {
      this.run = null;
      return;
    }
    if (this.run?.midi !== midi) {
      this.run = { midi, start: time, length: 1 };
      return;
    }
    this.run.length += 1;
    if (this.run.length !== LEGATO_FRAMES || midi === (this.leapt ?? this.sounding)) return;
    const jump = this.sounding === null ? 1 : Math.abs(midi - this.sounding);
    const harmonic = [0, 12, 19, 24].includes(jump);
    this.leapt = harmonic ? midi : null;
    if (!harmonic) this.sounding = midi;
    this.options.onNote({
      time: this.run.start + this.pitchWindow / this.rate / 2,
      midi,
      kind: 'legato',
      level: this.level - this.peak,
      doubtful: true,
      ...(harmonic ? { harmonic } : {}),
    });
  }

  private tellPitch(): void {
    const note = this.open;
    if (!note) return;
    const isGone = this.level - this.peak < note.level - DEAD_FALL;
    if (this.pitchOf(note) !== null || isGone || note.tries >= PITCH_TRIES) {
      return this.closeNote();
    }
    // What was heard so far may be the end of the note before
    note.sum.fill(0);
    note.frames = 0;
    note.clearest = null;
    note.tries += 1;
  }

  private pitchOf({ sum, frames, clearest }: OpenNote): number | null {
    if (frames === 0) return null;
    const average = sum.map((v) => v / frames);
    const lag = this.bestLag(average, FAINT_DIP) ?? clearest?.lag ?? null;
    return lag === null ? null : Math.round(frequencyToMidi(this.rate / lag));
  }

  private closeNote(): void {
    const note = this.open;
    if (!note) return;
    this.open = null;
    const midi = this.pitchOf(note);
    // Fingers touching the strings make faint noises, or ones without a pitch
    const doubtful =
      midi === null || note.level < FAINT_LEVEL || (note.weak && midi === this.sounding);
    this.sounding = midi;
    this.leapt = null;
    const { time, level, rise } = note;
    const heard: HeardNote = { time, midi, kind: 'attack', level, doubtful, rise };
    this.ringing = { note: heard, from: note.from };
    this.options.onNote(heard);
  }

  /** YIN: how unlike itself the sound is when delayed, relative to the shorter delays. */
  private difference(at: number): Float64Array {
    const { tone, pitchWindow, maxLag } = this;
    const curve = new Float64Array(maxLag + 1);
    curve[0] = 1;
    let running = 0;
    for (let lag = 1; lag <= maxLag; lag++) {
      let sum = 0;
      for (let i = at; i < at + pitchWindow; i++) {
        const delta = tone[i] - tone[i + lag];
        sum += delta * delta;
      }
      running += sum;
      curve[lag] = running > 0 ? (sum * lag) / running : 1;
    }
    return curve;
  }

  /** Delay after which the sound repeats itself; null when it does not do so clearly. */
  private bestLag(curve: Float64Array, limit: number): number | null {
    let lowest = this.minLag;
    for (let lag = this.minLag; lag <= this.maxLag; lag++) {
      if (curve[lag] < curve[lowest]) lowest = lag;
    }
    if (curve[lowest] > limit) return null;
    // The first dip almost as deep as the deepest; the later ones are its repetitions
    const enough = curve[lowest] + 0.1;
    let lag = this.minLag;
    while (curve[lag] > enough) lag += 1;
    while (lag < this.maxLag && curve[lag + 1] < curve[lag]) lag += 1;
    if (lag <= 1 || lag >= this.maxLag) return lag;
    const [a, b, c] = [curve[lag - 1], curve[lag], curve[lag + 1]];
    const bend = a - 2 * b + c;
    return bend > 0 ? lag + (a - c) / (2 * bend) : lag;
  }
}

function concat(a: Float32Array, b: Float32Array): Float32Array {
  if (a.length === 0) return b;
  const joined = new Float32Array(a.length + b.length);
  joined.set(a);
  joined.set(b, a.length);
  return joined;
}

/** Filters the samples from `from` on, as many as there are, keeping one of each `step`. */
function applyFilter(
  samples: Float32Array,
  from: number,
  filter: Float64Array,
  step: number,
): Float32Array {
  const count = Math.max(0, Math.floor((samples.length - from - filter.length) / step) + 1);
  const output = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    let sum = 0;
    for (let k = 0; k < filter.length; k++) sum += samples[from + i * step + k] * filter[k];
    output[i] = sum;
  }
  return output;
}

/** A filter that lets through what is below `cutoff`, a fraction of the sample rate. */
function lowPass(taps: number, cutoff: number): Float64Array {
  if (taps === 1) return Float64Array.of(1);
  const middle = (taps - 1) / 2;
  const filter = Float64Array.from({ length: taps }, (_, i) => {
    const x = i - middle;
    const sinc = x === 0 ? 2 * cutoff : Math.sin(2 * Math.PI * cutoff * x) / (Math.PI * x);
    return sinc * (0.54 + 0.46 * Math.cos((Math.PI * x) / middle));
  });
  const total = filter.reduce((sum, v) => sum + v, 0);
  return filter.map((v) => v / total);
}
