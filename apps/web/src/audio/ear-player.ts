import { EAR_CLICK, type EarNote } from '@epart/core';
import { Soundfont } from 'smplr';
import type { EarTimbre } from '../ear/ear-session';
import { DrumSynth } from './DrumSynth';

const SOUNDS: Record<EarTimbre | 'bass', { name: string; volume: number }> = {
  rhodes: { name: 'electric_piano_1', volume: 95 },
  piano: { name: 'acoustic_grand_piano', volume: 105 },
  guitar: { name: 'electric_guitar_clean', volume: 100 },
  acoustic_guitar: { name: 'acoustic_guitar_nylon', volume: 105 },
  bass: { name: 'electric_bass_finger', volume: 115 },
};

/** How loud each part is, from 0 to 1. */
const LEVELS: Record<EarNote['part'], number> = { melody: 0.85, chord: 0.6, bass: 0.8, click: 0.7 };

/** The first question does not wait longer than this for the timbres, which come from the internet. */
const LOAD_TIMEOUT_MS = 4000;
/** Leaves room for the browser to schedule the first note. */
const LEAD_SEC = 0.06;

const midiToFreq = (midi: number) => 440 * 2 ** ((midi - 69) / 12);

interface Timbre {
  sf: Soundfont;
  ready: boolean;
  /** Settles when it is ready, when it fails or when it takes too long. */
  settled: Promise<void>;
}

/** Plays the short sounds of the ear training, apart from the engine that follows the studies. */
export class EarPlayer {
  private ctx: AudioContext | null = null;
  private output: GainNode | null = null;
  /** What is sounding goes through here, so it can be cut at once. */
  private voices: GainNode | null = null;
  private timbres = new Map<string, Timbre>();
  private drums: DrumSynth | null = null;
  /** Changes when a new sound takes the place of one that is still loading. */
  private turn = 0;

  /** Plays the notes, cutting what was sounding. Resolves with their length when they start. */
  async play(notes: readonly EarNote[], timbre: EarTimbre, seconds: number): Promise<number> {
    this.stop();
    const turn = this.turn;
    const ctx = this.open();
    const main = this.load(timbre);
    const bass = notes.some((n) => n.part === 'bass') ? this.load('bass') : null;
    await Promise.all([main.settled, bass?.settled, ctx.state === 'suspended' ? ctx.resume() : null]);
    if (turn !== this.turn) return 0;

    this.cut();
    const start = ctx.currentTime + LEAD_SEC;
    for (const note of notes) {
      if (note.part === 'click') {
        this.click(note, start + note.start);
        continue;
      }
      this.sound(note.part === 'bass' && bass ? bass : main, note, start + note.start);
    }
    return seconds + LEAD_SEC;
  }

  stop(): void {
    this.turn += 1;
    if (!this.ctx) return;
    this.cut();
    for (const { sf, ready } of this.timbres.values()) if (ready) sf.stop();
  }

  private open(): AudioContext {
    if (this.ctx) return this.ctx;
    const ctx = new AudioContext();
    const compressor = ctx.createDynamicsCompressor();
    compressor.threshold.value = -12;
    compressor.ratio.value = 4;
    const output = ctx.createGain();
    output.gain.value = 0.9;
    output.connect(compressor);
    compressor.connect(ctx.destination);
    this.ctx = ctx;
    this.output = output;
    this.cut();
    return ctx;
  }

  /** Fades what is sounding from the synth and opens a new way out for what comes next. */
  private cut(): void {
    const { ctx, output } = this;
    if (!ctx || !output) return;
    const old = this.voices;
    if (old) {
      old.gain.setTargetAtTime(0, ctx.currentTime, 0.015);
      setTimeout(() => old.disconnect(), 200);
    }
    this.voices = ctx.createGain();
    this.voices.connect(output);
  }

  private load(id: EarTimbre | 'bass'): Timbre {
    const { name, volume } = SOUNDS[id];
    const known = this.timbres.get(name);
    if (known) return known;
    const sf = new Soundfont(this.open(), { instrument: name, destination: this.output!, volume });
    const timbre: Timbre = { sf, ready: false, settled: Promise.resolve() };
    const loaded = sf.load.then(
      () => {
        timbre.ready = true;
      },
      () => {
        // Offline: another question may find the connection back
        this.timbres.delete(name);
      },
    );
    timbre.settled = Promise.race([
      loaded,
      new Promise<void>((resolve) => setTimeout(resolve, LOAD_TIMEOUT_MS)),
    ]);
    this.timbres.set(name, timbre);
    return timbre;
  }

  /** Goes through the voices, so that it is cut with them. */
  private click({ midi, part }: EarNote, time: number): void {
    const { ctx, output, voices } = this;
    if (!ctx || !output || !voices) return;
    this.drums ??= new DrumSynth(ctx, output);
    const voice = midi === EAR_CLICK.first ? 'click_accent' : 'click';
    this.drums.trigger(voice, time, LEVELS[part], voices);
  }

  private sound({ sf, ready }: Timbre, { midi, duration, part }: EarNote, time: number): void {
    if (ready) {
      try {
        sf.start({ note: midi, time, duration, velocity: Math.round(LEVELS[part] * 120) });
        return;
      } catch {
        // fall through to the synth
      }
    }
    this.synth(midi, time, duration, LEVELS[part] * (part === 'chord' ? 0.16 : 0.3));
  }

  /** A plain plucked tone, for when the timbres cannot be loaded. */
  private synth(midi: number, time: number, duration: number, peak: number): void {
    const { ctx, voices } = this;
    if (!ctx || !voices) return;
    const amp = ctx.createGain();
    amp.gain.setValueAtTime(0.0001, time);
    amp.gain.linearRampToValueAtTime(peak, time + 0.012);
    amp.gain.exponentialRampToValueAtTime(peak * 0.35, time + Math.max(0.1, duration));
    amp.gain.exponentialRampToValueAtTime(0.0001, time + duration + 0.12);
    amp.connect(voices);
    // The overtones let low notes be heard on small speakers
    for (const [harmonic, level] of [[1, 1], [2, 0.35], [3, 0.15]] as const) {
      const osc = ctx.createOscillator();
      osc.type = harmonic === 1 ? 'triangle' : 'sine';
      osc.frequency.value = midiToFreq(midi) * harmonic;
      const gain = ctx.createGain();
      gain.gain.value = level;
      osc.connect(gain);
      gain.connect(amp);
      osc.start(time);
      osc.stop(time + duration + 0.15);
    }
  }
}

let shared: EarPlayer | undefined;

/** The player of the app; the browser only lets it sound after the first click. */
export function earPlayer(): EarPlayer {
  shared ??= new EarPlayer();
  return shared;
}
