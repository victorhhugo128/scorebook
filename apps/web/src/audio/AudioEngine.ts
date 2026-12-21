import { Soundfont } from 'smplr';
import {
  generateBackingEvents,
  type BackingTrackEvents,
  type ChordSegment,
  type CompInstrument,
  type DrumVoice,
  type EpartDocument,
  type ResolvedNoteEvent,
} from '@epart/core';

export type PlaybackStatus = 'stopped' | 'playing' | 'paused';

export interface MixerState {
  bass: number;
  comp: number;
  drums: number;
  muteBass: boolean;
  muteComp: boolean;
  muteDrums: boolean;
}

export interface LoopConfig {
  enabled: boolean;
  startMeasure: number; // 0-based inclusive
  endMeasure: number;   // 0-based inclusive
}

export interface RampConfig {
  enabled: boolean;
  stepBpm: number;
  targetBpm: number;
}

export interface PlaybackSnapshot {
  status: PlaybackStatus;
  isCountingIn: boolean;
  countInBeat: number; // 1-based beat during count-in, 0 otherwise
  currentMeasureIndex: number;
  currentBeat: number;
  activeEventId: string | null;
  activeEvent: ResolvedNoteEvent | null;
  activeChord?: ChordSegment;
  currentBpm: number;
  loopIteration: number;
  soundfontStatus: 'idle' | 'loading' | 'ready' | 'fallback';
}

interface ScheduledMeasureSpan {
  isCountIn: boolean;
  measureIndex: number;
  startTime: number;
  endTime: number;
  quarterBeats: number;
  bpm: number;
  loopIteration: number;
}

function midiToFreq(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

const LOOKAHEAD_SEC = 0.14;
const SCHEDULER_INTERVAL_MS = 25;
const EPSILON = 1e-4;

export class AudioEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private bassGain: GainNode | null = null;
  private compGain: GainNode | null = null;
  private drumsGain: GainNode | null = null;
  private countInGain: GainNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;

  private bassSf: Soundfont | null = null;
  private rhodesSf: Soundfont | null = null;
  private guitarSf: Soundfont | null = null;
  private bassSfReady = false;
  private rhodesSfReady = false;
  private guitarSfReady = false;
  private soundfontStatus: PlaybackSnapshot['soundfontStatus'] = 'idle';

  private doc: EpartDocument | null = null;
  private backingEvents: BackingTrackEvents = { drums: [], comp: [] };
  private status: PlaybackStatus = 'stopped';

  private bpm = 80;
  private countInEnabled = true;
  private loop: LoopConfig = { enabled: true, startMeasure: 0, endMeasure: 0 };
  private ramp: RampConfig = { enabled: false, stepBpm: 5, targetBpm: 120 };
  private mixer: MixerState = {
    bass: 0.85,
    comp: 0.7,
    drums: 0.65,
    muteBass: false,
    muteComp: false,
    muteDrums: false,
  };

  // Scheduler cursor state
  private schedulerTimer: number | null = null;
  private nextMeasureStartTime = 0;
  private nextMeasureIndex = 0;
  private pendingCountIn = false;
  private scheduledEndStopTime: number | null = null;
  private loopIteration = 1;
  private spans: ScheduledMeasureSpan[] = [];

  // Last paused/stopped position for display & resume
  private idleMeasureIndex = 0;
  private idleBeat = 0;

  private onBpmChange?: (bpm: number) => void;
  private onStatusChange?: (status: PlaybackStatus) => void;

  constructor(callbacks?: {
    onBpmChange?: (bpm: number) => void;
    onStatusChange?: (status: PlaybackStatus) => void;
  }) {
    this.onBpmChange = callbacks?.onBpmChange;
    this.onStatusChange = callbacks?.onStatusChange;
  }

  public setDocument(doc: EpartDocument | null): void {
    const wasPlaying = this.status === 'playing';
    if (wasPlaying) {
      this.stop();
    }
    this.doc = doc;
    this.backingEvents = doc ? generateBackingEvents(doc) : { drums: [], comp: [] };
    this.idleMeasureIndex = 0;
    this.idleBeat = 0;
    this.loopIteration = 1;
    if (doc) {
      this.bpm = doc.tempo.default;
      this.loop = {
        enabled: true,
        startMeasure: 0,
        endMeasure: Math.max(0, doc.measures.length - 1),
      };
      this.ramp = {
        enabled: Boolean(doc.tempo.ramp_bpm),
        stepBpm: doc.tempo.ramp_bpm ?? 5,
        targetBpm: doc.tempo.max,
      };
    }
  }

  public setBpm(bpm: number): void {
    const clamped = Math.max(25, Math.min(280, Math.round(bpm)));
    this.bpm = clamped;
  }

  public setCountIn(enabled: boolean): void {
    this.countInEnabled = enabled;
  }

  public setLoop(loop: LoopConfig): void {
    const maxIdx = this.doc ? Math.max(0, this.doc.measures.length - 1) : 0;
    const start = Math.max(0, Math.min(maxIdx, loop.startMeasure));
    const end = Math.max(start, Math.min(maxIdx, loop.endMeasure));
    this.loop = { enabled: loop.enabled, startMeasure: start, endMeasure: end };
  }

  public setRamp(ramp: RampConfig): void {
    this.ramp = {
      enabled: ramp.enabled,
      stepBpm: Math.max(1, Math.min(50, Math.round(ramp.stepBpm))),
      targetBpm: Math.max(30, Math.min(280, Math.round(ramp.targetBpm))),
    };
  }

  public setMixer(mixer: MixerState): void {
    this.mixer = { ...mixer };
    this.applyMixerGains();
  }

  public getStatus(): PlaybackStatus {
    return this.status;
  }

  private ensureContext(): AudioContext {
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      this.ctx = new AudioCtx();

      const compressor = this.ctx.createDynamicsCompressor();
      compressor.threshold.value = -10;
      compressor.knee.value = 18;
      compressor.ratio.value = 4;
      compressor.attack.value = 0.004;
      compressor.release.value = 0.14;

      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = 0.92;

      this.bassGain = this.ctx.createGain();
      this.compGain = this.ctx.createGain();
      this.drumsGain = this.ctx.createGain();
      this.countInGain = this.ctx.createGain();
      this.countInGain.gain.value = 0.72;

      this.bassGain.connect(this.masterGain);
      this.compGain.connect(this.masterGain);
      this.drumsGain.connect(this.masterGain);
      this.countInGain.connect(this.masterGain);
      this.masterGain.connect(compressor);
      compressor.connect(this.ctx.destination);

      this.noiseBuffer = this.createNoiseBuffer(this.ctx);
      this.applyMixerGains();
      this.initSoundfontsLazy();
    }

    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
    return this.ctx;
  }

  private createNoiseBuffer(ctx: AudioContext): AudioBuffer {
    const length = ctx.sampleRate * 1.5;
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < length; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    return buffer;
  }

  private initSoundfontsLazy(): void {
    if (!this.ctx || !this.bassGain || !this.compGain) return;
    if (this.soundfontStatus !== 'idle') return;
    this.soundfontStatus = 'loading';

    const ctx = this.ctx;
    const bassOut = this.bassGain;
    const compOut = this.compGain;

    try {
      const bass = new Soundfont(ctx, {
        instrument: 'electric_bass_finger',
        destination: bassOut,
        volume: 115,
      });
      this.bassSf = bass;

      const rhodes = new Soundfont(ctx, {
        instrument: 'electric_piano_1',
        destination: compOut,
        volume: 95,
      });
      this.rhodesSf = rhodes;

      const guitar = new Soundfont(ctx, {
        instrument: 'acoustic_guitar_nylon',
        destination: compOut,
        volume: 98,
      });
      this.guitarSf = guitar;

      Promise.allSettled([
        bass.load.then(() => {
          this.bassSfReady = true;
        }),
        rhodes.load.then(() => {
          this.rhodesSfReady = true;
        }),
        guitar.load.then(() => {
          this.guitarSfReady = true;
        }),
      ]).then(() => {
        if (this.bassSfReady || this.rhodesSfReady || this.guitarSfReady) {
          this.soundfontStatus = 'ready';
        } else {
          this.soundfontStatus = 'fallback';
        }
      });
    } catch {
      this.soundfontStatus = 'fallback';
    }
  }

  private applyMixerGains(): void {
    if (!this.ctx || !this.bassGain || !this.compGain || !this.drumsGain) return;
    const now = this.ctx.currentTime;
    const bVal = this.mixer.muteBass ? 0 : this.mixer.bass;
    const cVal = this.mixer.muteComp ? 0 : this.mixer.comp;
    const dVal = this.mixer.muteDrums ? 0 : this.mixer.drums;

    this.bassGain.gain.setTargetAtTime(bVal, now, 0.015);
    this.compGain.gain.setTargetAtTime(cVal, now, 0.015);
    this.drumsGain.gain.setTargetAtTime(dVal, now, 0.015);
  }

  public play(fromMeasureIndex?: number): void {
    if (!this.doc || this.doc.measures.length === 0) return;
    const ctx = this.ensureContext();

    this.clearScheduler();
    this.stopActiveVoices();

    const startMeasure =
      fromMeasureIndex !== undefined
        ? Math.max(0, Math.min(this.doc.measures.length - 1, fromMeasureIndex))
        : this.status === 'paused'
          ? this.idleMeasureIndex
          : this.loop.enabled
            ? this.loop.startMeasure
            : 0;

    const shouldCountIn = this.countInEnabled && this.status !== 'paused';

    this.spans = [];
    this.scheduledEndStopTime = null;
    this.nextMeasureIndex = startMeasure;
    this.pendingCountIn = shouldCountIn;
    if (this.status === 'stopped') {
      this.loopIteration = 1;
    }

    this.nextMeasureStartTime = ctx.currentTime + 0.06;
    this.setStatus('playing');

    this.scheduleTick();
    this.schedulerTimer = window.setInterval(() => this.scheduleTick(), SCHEDULER_INTERVAL_MS);
  }

  public pause(): void {
    if (this.status !== 'playing') return;
    const snap = this.getSnapshot();
    this.idleMeasureIndex = snap.currentMeasureIndex;
    this.idleBeat = snap.currentBeat;
    this.clearScheduler();
    this.stopActiveVoices();
    this.spans = [];
    this.setStatus('paused');
  }

  public stop(): void {
    this.clearScheduler();
    this.stopActiveVoices();
    this.spans = [];
    this.scheduledEndStopTime = null;
    this.loopIteration = 1;
    this.idleMeasureIndex = this.loop.enabled ? this.loop.startMeasure : 0;
    this.idleBeat = 0;
    this.setStatus('stopped');
  }

  public seekMeasure(measureIndex: number): void {
    if (!this.doc) return;
    const clamped = Math.max(0, Math.min(this.doc.measures.length - 1, measureIndex));
    this.idleMeasureIndex = clamped;
    this.idleBeat = 0;
    if (this.status === 'playing') {
      this.status = 'stopped';
      this.play(clamped);
    }
  }

  public dispose(): void {
    this.stop();
    if (this.ctx) {
      void this.ctx.close();
      this.ctx = null;
    }
  }

  private setStatus(next: PlaybackStatus): void {
    if (this.status !== next) {
      this.status = next;
      this.onStatusChange?.(next);
    }
  }

  private clearScheduler(): void {
    if (this.schedulerTimer !== null) {
      window.clearInterval(this.schedulerTimer);
      this.schedulerTimer = null;
    }
  }

  private stopActiveVoices(): void {
    try {
      this.bassSf?.stop();
      this.rhodesSf?.stop();
      this.guitarSf?.stop();
    } catch {
      // ignore if not loaded yet
    }
  }

  private scheduleTick(): void {
    if (!this.ctx || !this.doc || this.status !== 'playing') return;
    const now = this.ctx.currentTime;

    // Auto-stop if we reached the end of a non-looping run
    if (this.scheduledEndStopTime !== null && now >= this.scheduledEndStopTime) {
      this.stop();
      return;
    }

    // Prune spans that finished > 1.5s ago
    while (this.spans.length > 0 && this.spans[0].endTime < now - 1.5) {
      this.spans.shift();
    }

    while (
      this.scheduledEndStopTime === null &&
      this.nextMeasureStartTime < now + LOOKAHEAD_SEC
    ) {
      const secPerQuarter = 60 / this.bpm;
      const measureDurationSec = this.doc.time.quarterBeats * secPerQuarter;

      if (this.pendingCountIn) {
        this.scheduleCountInMeasure(this.nextMeasureStartTime, secPerQuarter);
        this.spans.push({
          isCountIn: true,
          measureIndex: this.nextMeasureIndex,
          startTime: this.nextMeasureStartTime,
          endTime: this.nextMeasureStartTime + measureDurationSec,
          quarterBeats: this.doc.time.quarterBeats,
          bpm: this.bpm,
          loopIteration: this.loopIteration,
        });
        this.pendingCountIn = false;
        this.nextMeasureStartTime += measureDurationSec;
        continue;
      }

      const mIdx = this.nextMeasureIndex;
      const measureBpm = this.bpm;
      this.scheduleMusicMeasure(mIdx, this.nextMeasureStartTime, secPerQuarter);

      this.spans.push({
        isCountIn: false,
        measureIndex: mIdx,
        startTime: this.nextMeasureStartTime,
        endTime: this.nextMeasureStartTime + measureDurationSec,
        quarterBeats: this.doc.time.quarterBeats,
        bpm: measureBpm,
        loopIteration: this.loopIteration,
      });

      this.nextMeasureStartTime += measureDurationSec;

      // Advance measure pointer
      const lastIndex = this.loop.enabled
        ? Math.min(this.loop.endMeasure, this.doc.measures.length - 1)
        : this.doc.measures.length - 1;

      if (mIdx >= lastIndex) {
        if (this.loop.enabled) {
          this.nextMeasureIndex = this.loop.startMeasure;
          this.loopIteration += 1;

          // Apply BPM ramp on loop wrap
          if (this.ramp.enabled && this.ramp.stepBpm > 0 && this.bpm < this.ramp.targetBpm) {
            const nextBpm = Math.min(this.ramp.targetBpm, this.bpm + this.ramp.stepBpm);
            if (nextBpm !== this.bpm) {
              this.bpm = nextBpm;
              this.onBpmChange?.(nextBpm);
            }
          }
        } else {
          this.scheduledEndStopTime = this.nextMeasureStartTime + 0.05;
        }
      } else {
        this.nextMeasureIndex = mIdx + 1;
      }
    }
  }

  private scheduleCountInMeasure(startTime: number, secPerQuarter: number): void {
    if (!this.doc || !this.countInGain) return;
    const stepQuarter = this.doc.time.beatUnitQuarter;
    for (let i = 0; i < this.doc.time.numerator; i++) {
      const hitTime = startTime + i * stepQuarter * secPerQuarter;
      this.triggerDrumVoice(
        i === 0 ? 'click_accent' : 'click',
        hitTime,
        i === 0 ? 0.95 : 0.7,
        this.countInGain,
      );
    }
  }

  private scheduleMusicMeasure(
    measureIndex: number,
    measureStartTime: number,
    secPerQuarter: number,
  ): void {
    if (!this.doc) return;
    const measure = this.doc.measures[measureIndex];
    if (!measure) return;

    // 1. Bass events (combine tied same-pitch notes cleanly)
    const events = measure.events;
    let skipUntilIdx = -1;
    for (let i = 0; i < events.length; i++) {
      if (i <= skipUntilIdx) continue;
      const ev = events[i];
      const hitTime = measureStartTime + ev.startBeat * secPerQuarter;

      if (ev.kind === 'ghost') {
        this.triggerGhostNote(hitTime, 0.55);
        continue;
      }

      if (ev.kind !== 'note' || ev.midi === undefined) continue;

      let totalBeats = ev.durationBeats;
      let cursor = i;
      while (
        events[cursor].tie &&
        cursor + 1 < events.length &&
        events[cursor + 1].kind === 'note' &&
        events[cursor + 1].midi === ev.midi
      ) {
        cursor += 1;
        totalBeats += events[cursor].durationBeats;
      }
      skipUntilIdx = cursor;

      const isStaccato = ev.techniques.includes('.');
      const durFactor = isStaccato ? 0.45 : 0.92;
      const durationSec = Math.max(0.06, totalBeats * secPerQuarter * durFactor);
      const velocity = ev.techniques.includes('S') || ev.techniques.includes('P') ? 0.95 : 0.84;

      this.triggerBassNote(ev.midi, hitTime, durationSec, velocity);
    }

    // 2. Drums / metronome
    if (this.drumsGain) {
      for (const hit of this.backingEvents.drums) {
        if (hit.measureIndex !== measureIndex) continue;
        const hitTime = measureStartTime + hit.beat * secPerQuarter;
        this.triggerDrumVoice(hit.voice, hitTime, hit.velocity, this.drumsGain);
      }
    }

    // 3. Harmonic Comping (Rhodes or Acoustic Guitar in C3-G4 mid register)
    const compInst: CompInstrument = this.doc.backing.comp;
    if (compInst !== 'none') {
      for (const hit of this.backingEvents.comp) {
        if (hit.measureIndex !== measureIndex) continue;
        const hitTime = measureStartTime + hit.beat * secPerQuarter;
        const durSec = Math.max(0.12, hit.durationBeats * secPerQuarter * 0.95);
        this.triggerCompChord(compInst, hit.notes.map((n) => n.midi), hitTime, durSec, hit.velocity);
      }
    }
  }

  private triggerBassNote(midi: number, time: number, durationSec: number, velocity: number): void {
    if (!this.ctx || !this.bassGain) return;

    if (this.bassSf && this.bassSfReady) {
      try {
        this.bassSf.start({
          note: midi,
          time,
          duration: durationSec,
          velocity: Math.round(velocity * 120),
        });
        return;
      } catch {
        // fall through to synth
      }
    }

    // Warm electric bass synthesizer fallback (solid fundamental down to B0 = 30.87 Hz)
    const ctx = this.ctx;
    const freq = midiToFreq(midi);

    const oscSub = ctx.createOscillator();
    oscSub.type = 'triangle';
    oscSub.frequency.setValueAtTime(freq, time);

    const oscBody = ctx.createOscillator();
    oscBody.type = 'sawtooth';
    oscBody.frequency.setValueAtTime(freq, time);

    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(Math.min(1800, freq * 7.5), time);
    filter.frequency.exponentialRampToValueAtTime(Math.max(180, freq * 2.4), time + 0.14);
    filter.Q.value = 1.4;

    const subGain = ctx.createGain();
    subGain.gain.value = 0.72;
    const bodyGain = ctx.createGain();
    bodyGain.gain.value = 0.34;

    const amp = ctx.createGain();
    const peak = 0.65 * velocity;
    amp.gain.setValueAtTime(0.0001, time);
    amp.gain.linearRampToValueAtTime(peak, time + 0.008);
    amp.gain.exponentialRampToValueAtTime(peak * 0.68, time + Math.min(0.12, durationSec * 0.5));
    amp.gain.setValueAtTime(peak * 0.62, time + Math.max(0.02, durationSec - 0.03));
    amp.gain.exponentialRampToValueAtTime(0.0001, time + durationSec + 0.045);

    oscSub.connect(subGain);
    oscBody.connect(bodyGain);
    subGain.connect(filter);
    bodyGain.connect(filter);
    filter.connect(amp);
    amp.connect(this.bassGain);

    oscSub.start(time);
    oscBody.start(time);
    oscSub.stop(time + durationSec + 0.06);
    oscBody.stop(time + durationSec + 0.06);
  }

  private triggerGhostNote(time: number, velocity: number): void {
    if (!this.ctx || !this.bassGain || !this.noiseBuffer) return;
    const ctx = this.ctx;

    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;

    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(240, time);
    filter.Q.value = 2.2;

    const amp = ctx.createGain();
    amp.gain.setValueAtTime(0.0001, time);
    amp.gain.linearRampToValueAtTime(0.42 * velocity, time + 0.004);
    amp.gain.exponentialRampToValueAtTime(0.0001, time + 0.055);

    src.connect(filter);
    filter.connect(amp);
    amp.connect(this.bassGain);

    src.start(time);
    src.stop(time + 0.07);
  }

  private triggerCompChord(
    instrument: CompInstrument,
    midis: number[],
    time: number,
    durationSec: number,
    velocity: number,
  ): void {
    if (!this.ctx || !this.compGain || midis.length === 0) return;

    const isGuitar = instrument === 'acoustic_guitar';
    const sf = isGuitar ? this.guitarSf : this.rhodesSf;
    const sfReady = isGuitar ? this.guitarSfReady : this.rhodesSfReady;

    if (sf && sfReady) {
      try {
        midis.forEach((midi, idx) => {
          const strumOffset = isGuitar ? idx * 0.014 : idx * 0.004;
          sf.start({
            note: midi,
            time: time + strumOffset,
            duration: durationSec,
            velocity: Math.round(velocity * 88),
          });
        });
        return;
      } catch {
        // fall through to synth
      }
    }

    // Built-in warm Rhodes / Nylon Guitar synth fallback
    const ctx = this.ctx;
    const perNoteGain = (0.32 / Math.sqrt(midis.length)) * velocity;

    midis.forEach((midi, idx) => {
      const noteTime = time + (isGuitar ? idx * 0.015 : idx * 0.004);
      const freq = midiToFreq(midi);

      const osc = ctx.createOscillator();
      osc.type = isGuitar ? 'triangle' : 'sine';
      osc.frequency.setValueAtTime(freq, noteTime);

      const harmonic = ctx.createOscillator();
      harmonic.type = isGuitar ? 'sawtooth' : 'sine';
      harmonic.frequency.setValueAtTime(freq * (isGuitar ? 2 : 3), noteTime);

      const harmGain = ctx.createGain();
      harmGain.gain.setValueAtTime(isGuitar ? 0.25 : 0.16, noteTime);
      harmGain.gain.exponentialRampToValueAtTime(0.001, noteTime + (isGuitar ? 0.18 : 0.25));

      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(isGuitar ? 2100 : 2600, noteTime);
      filter.frequency.exponentialRampToValueAtTime(isGuitar ? 700 : 1100, noteTime + durationSec);

      const amp = ctx.createGain();
      amp.gain.setValueAtTime(0.0001, noteTime);
      amp.gain.linearRampToValueAtTime(perNoteGain, noteTime + 0.01);
      amp.gain.exponentialRampToValueAtTime(
        perNoteGain * 0.45,
        noteTime + Math.max(0.08, durationSec * 0.65),
      );
      amp.gain.exponentialRampToValueAtTime(0.0001, noteTime + durationSec + 0.08);

      osc.connect(filter);
      harmonic.connect(harmGain);
      harmGain.connect(filter);
      filter.connect(amp);
      amp.connect(this.compGain!);

      osc.start(noteTime);
      harmonic.start(noteTime);
      osc.stop(noteTime + durationSec + 0.1);
      harmonic.stop(noteTime + durationSec + 0.1);
    });
  }

  private triggerDrumVoice(
    voice: DrumVoice,
    time: number,
    velocity: number,
    destination: GainNode,
  ): void {
    if (!this.ctx) return;
    const ctx = this.ctx;

    if (voice === 'click_accent' || voice === 'click') {
      const osc = ctx.createOscillator();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(voice === 'click_accent' ? 1280 : 880, time);
      const amp = ctx.createGain();
      amp.gain.setValueAtTime(0.0001, time);
      amp.gain.linearRampToValueAtTime(0.45 * velocity, time + 0.002);
      amp.gain.exponentialRampToValueAtTime(0.0001, time + 0.045);
      osc.connect(amp);
      amp.connect(destination);
      osc.start(time);
      osc.stop(time + 0.055);
      return;
    }

    if (voice === 'kick') {
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(132, time);
      osc.frequency.exponentialRampToValueAtTime(44, time + 0.095);
      const amp = ctx.createGain();
      amp.gain.setValueAtTime(0.0001, time);
      amp.gain.linearRampToValueAtTime(0.75 * velocity, time + 0.004);
      amp.gain.exponentialRampToValueAtTime(0.0001, time + 0.18);
      osc.connect(amp);
      amp.connect(destination);
      osc.start(time);
      osc.stop(time + 0.2);
      return;
    }

    if (voice === 'snare' && this.noiseBuffer) {
      // Noise crack
      const src = ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      const hp = ctx.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.setValueAtTime(1100, time);
      const nAmp = ctx.createGain();
      nAmp.gain.setValueAtTime(0.0001, time);
      nAmp.gain.linearRampToValueAtTime(0.42 * velocity, time + 0.003);
      nAmp.gain.exponentialRampToValueAtTime(0.0001, time + 0.13);
      src.connect(hp);
      hp.connect(nAmp);
      nAmp.connect(destination);
      src.start(time);
      src.stop(time + 0.15);

      // Snare body
      const osc = ctx.createOscillator();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(195, time);
      osc.frequency.exponentialRampToValueAtTime(125, time + 0.06);
      const bAmp = ctx.createGain();
      bAmp.gain.setValueAtTime(0.0001, time);
      bAmp.gain.linearRampToValueAtTime(0.26 * velocity, time + 0.003);
      bAmp.gain.exponentialRampToValueAtTime(0.0001, time + 0.085);
      osc.connect(bAmp);
      bAmp.connect(destination);
      osc.start(time);
      osc.stop(time + 0.1);
      return;
    }

    if (voice === 'rimshot') {
      const osc = ctx.createOscillator();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(520, time);
      osc.frequency.exponentialRampToValueAtTime(280, time + 0.025);
      const amp = ctx.createGain();
      amp.gain.setValueAtTime(0.0001, time);
      amp.gain.linearRampToValueAtTime(0.36 * velocity, time + 0.002);
      amp.gain.exponentialRampToValueAtTime(0.0001, time + 0.042);
      osc.connect(amp);
      amp.connect(destination);
      osc.start(time);
      osc.stop(time + 0.055);
      return;
    }

    if ((voice === 'hihat_closed' || voice === 'hihat_open' || voice === 'ride') && this.noiseBuffer) {
      const src = ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      const filter = ctx.createBiquadFilter();
      filter.type = 'highpass';
      filter.frequency.setValueAtTime(voice === 'ride' ? 4800 : 6500, time);

      const decay = voice === 'hihat_closed' ? 0.045 : voice === 'hihat_open' ? 0.24 : 0.22;
      const gainScale = voice === 'ride' ? 0.18 : 0.22;

      const amp = ctx.createGain();
      amp.gain.setValueAtTime(0.0001, time);
      amp.gain.linearRampToValueAtTime(gainScale * velocity, time + 0.002);
      amp.gain.exponentialRampToValueAtTime(0.0001, time + decay);

      src.connect(filter);
      filter.connect(amp);
      amp.connect(destination);
      src.start(time);
      src.stop(time + decay + 0.02);
    }
  }

  public getSnapshot(): PlaybackSnapshot {
    if (!this.doc) {
      return {
        status: this.status,
        isCountingIn: false,
        countInBeat: 0,
        currentMeasureIndex: 0,
        currentBeat: 0,
        activeEventId: null,
        activeEvent: null,
        activeChord: undefined,
        currentBpm: this.bpm,
        loopIteration: this.loopIteration,
        soundfontStatus: this.soundfontStatus,
      };
    }

    if (this.status !== 'playing' || !this.ctx) {
      const mIdx = Math.max(0, Math.min(this.doc.measures.length - 1, this.idleMeasureIndex));
      const measure = this.doc.measures[mIdx];
      const activeChord = findActiveChord(measure?.chords ?? [], this.idleBeat);
      const activeEvent =
        this.status === 'paused'
          ? findActiveEvent(measure?.events ?? [], this.idleBeat)
          : null;
      return {
        status: this.status,
        isCountingIn: false,
        countInBeat: 0,
        currentMeasureIndex: mIdx,
        currentBeat: this.idleBeat,
        activeEventId: activeEvent?.id ?? null,
        activeEvent,
        activeChord,
        currentBpm: this.bpm,
        loopIteration: this.loopIteration,
        soundfontStatus: this.soundfontStatus,
      };
    }

    const now = this.ctx.currentTime;
    const span = this.spans.find((s) => now >= s.startTime && now < s.endTime) ?? this.spans[0];

    if (!span) {
      const mIdx = this.nextMeasureIndex;
      const measure = this.doc.measures[mIdx];
      return {
        status: this.status,
        isCountingIn: false,
        countInBeat: 0,
        currentMeasureIndex: mIdx,
        currentBeat: 0,
        activeEventId: null,
        activeEvent: null,
        activeChord: measure?.chords[0],
        currentBpm: this.bpm,
        loopIteration: this.loopIteration,
        soundfontStatus: this.soundfontStatus,
      };
    }

    const elapsedSec = Math.max(0, now - span.startTime);
    const beatInMeasure = Math.min(
      span.quarterBeats - 0.0001,
      elapsedSec * (span.bpm / 60),
    );

    if (span.isCountIn) {
      const beatNum =
        Math.floor(beatInMeasure / this.doc.time.beatUnitQuarter) + 1;
      const upcomingMeasure = this.doc.measures[span.measureIndex];
      return {
        status: this.status,
        isCountingIn: true,
        countInBeat: Math.max(1, Math.min(this.doc.time.numerator, beatNum)),
        currentMeasureIndex: span.measureIndex,
        currentBeat: 0,
        activeEventId: null,
        activeEvent: null,
        activeChord: upcomingMeasure?.chords[0],
        currentBpm: span.bpm,
        loopIteration: span.loopIteration,
        soundfontStatus: this.soundfontStatus,
      };
    }

    const measure = this.doc.measures[span.measureIndex];
    const activeEvent = findActiveEvent(measure?.events ?? [], beatInMeasure);
    const activeChord = findActiveChord(measure?.chords ?? [], beatInMeasure);

    return {
      status: this.status,
      isCountingIn: false,
      countInBeat: 0,
      currentMeasureIndex: span.measureIndex,
      currentBeat: beatInMeasure,
      activeEventId: activeEvent?.id ?? null,
      activeEvent,
      activeChord,
      currentBpm: span.bpm,
      loopIteration: span.loopIteration,
      soundfontStatus: this.soundfontStatus,
    };
  }
}

function findActiveEvent(
  events: ResolvedNoteEvent[],
  beat: number,
): ResolvedNoteEvent | null {
  for (const ev of events) {
    if (
      beat >= ev.startBeat - EPSILON &&
      beat < ev.startBeat + ev.durationBeats - EPSILON
    ) {
      return ev;
    }
  }
  return null;
}

function findActiveChord(
  chords: ChordSegment[],
  beat: number,
): ChordSegment | undefined {
  if (chords.length === 0) return undefined;
  for (const seg of chords) {
    if (
      beat >= seg.startBeat - EPSILON &&
      beat < seg.startBeat + seg.durationBeats - EPSILON
    ) {
      return seg;
    }
  }
  return chords[chords.length - 1];
}
