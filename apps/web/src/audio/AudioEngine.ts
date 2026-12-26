import { Soundfont } from 'smplr';
import {
  eventTones,
  generateBackingEvents,
  generateGuideBassEvents,
  linkInto,
  recordedMeasure,
  type BackingTrackEvents,
  type ChordSegment,
  type CompInstrument,
  type EpartDocument,
  type EventLink,
  type GuideBassMode,
  type InstrumentId,
  type ResolvedNoteEvent,
  type RhythmTrainingMode,
  type TimeScaleMultiplier,
} from '@epart/core';
import { DrumSynth, replaceVoiceBus } from './DrumSynth';
import { boostFor, peaksOf, usualPeak } from '../recording-preview';
import { stretch } from './time-stretch';

export type PlaybackStatus = 'stopped' | 'playing' | 'paused';

export interface MixerState {
  bass: number;
  comp: number;
  drums: number;
  /** The player's own recording of the song, when there is one. */
  recording: number;
  muteBass: boolean;
  muteComp: boolean;
  muteDrums: boolean;
  muteRecording: boolean;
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
  /** What the left hand is playing, on two-staff instruments. */
  activeLeftEvent: ResolvedNoteEvent | null;
  nextEvent: ResolvedNoteEvent | null;
  activeChord?: ChordSegment;
  nextChord?: ChordSegment;
  /** True during the last beat before a chord change, for fretboard ghost-root anticipation. */
  isApproachingNextChord: boolean;
  currentBpm: number;
  effectiveBpm: number;
  timeScale: TimeScaleMultiplier;
  loopIteration: number;
  soundfontStatus: 'idle' | 'loading' | 'ready' | 'fallback';
}

/** A measure about to sound, on the clock of the audio context. */
export interface ScheduledMeasure {
  measureIndex: number;
  startTime: number;
  secPerQuarter: number;
}

export interface PlayOptions {
  skipCountIn?: boolean;
  /** Counts in even when the player turned that off. */
  forceCountIn?: boolean;
  /** Stops at the end of the loop instead of going around. */
  once?: boolean;
}

interface ScheduledMeasureSpan {
  /** Document and bass line this measure was scheduled from (may differ from the live ones after a swap). */
  doc: EpartDocument;
  bassEvents: ResolvedNoteEvent[];
  isCountIn: boolean;
  measureIndex: number;
  startTime: number;
  endTime: number;
  quarterBeats: number;
  /** Where in the measure the music began, when it began in the middle of it. */
  fromBeat: number;
  bpm: number;
  effectiveBpm: number;
  timeScale: TimeScaleMultiplier;
  loopIteration: number;
}

/** A real bass is brighter than the one that plays the tab, and covers it at the same level. */
const RECORDING_PEAK = 0.3;
const RECORDING_SAMPLE_RATE = 44100;

/** Sound of the player's own instrument. */
const LEAD_SOUNDS: Record<InstrumentId, { name: string; volume: number }> = {
  bass_5_beadg: { name: 'electric_bass_finger', volume: 115 },
  bass_4_eadg: { name: 'electric_bass_finger', volume: 115 },
  electric_guitar_6: { name: 'electric_guitar_clean', volume: 100 },
  acoustic_guitar_6: { name: 'acoustic_guitar_nylon', volume: 105 },
  piano_88: { name: 'acoustic_grand_piano', volume: 105 },
};

/** Bass struck with the thumb or pulled with a finger. Only songs that use it load it. */
const SLAP_SOUND = { name: 'slap_bass_1', volume: 115 };

const isSlapped = ({ techniques }: ResolvedNoteEvent) => techniques.includes('S') || techniques.includes('P');

/** The sounds a study needs for its own instrument. */
function leadSoundsOf(doc: EpartDocument): Array<{ name: string; volume: number }> {
  const slaps =
    doc.instrumentProfile.family === 'bass' && doc.measures.some((m) => m.events.some(isSlapped));
  return [LEAD_SOUNDS[doc.instrument], ...(slaps ? [SLAP_SOUND] : [])];
}

function soundingMidis(event: ResolvedNoteEvent): number[] {
  return eventTones(event)
    .flatMap((tone) => (tone.midi === undefined ? [] : [tone.midi]))
    .sort((a, b) => a - b);
}

function midiToFreq(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

/** How hard a note is struck. One that is only reached by the left hand has no attack of its own. */
const STRUCK = 0.84;
const SLAPPED = 0.95;
const LINKED = 0.55;
/** The note before a hammered one is let go just after it sounds, so that there is no gap. */
const LEGATO_OVERLAP_SEC = 0.02;
/** A slide passes over each fret this quickly, and never takes most of the note it leaves. */
const SLIDE_FRET_SEC = 0.03;
const SLIDE_SHARE = 0.4;

const LOOKAHEAD_SEC = 0.14;
const SCHEDULER_INTERVAL_MS = 25;
/** Extra time listeners get, before the loop's first measure is scheduled, to swap the document. */
const LOOP_WRAP_LEAD_SEC = 0.25;
const EPSILON = 1e-4;
const RECORDING_FADE_SEC = 0.006;

export class AudioEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private bassGain: GainNode | null = null;
  private compGain: GainNode | null = null;
  private drumsGain: GainNode | null = null;
  private recordingGain: GainNode | null = null;
  private countInGain: GainNode | null = null;
  // Synthesized voices go through these buses, replaced on stop to cut what is scheduled
  private bassVoices: GainNode | null = null;
  private compVoices: GainNode | null = null;
  private countInVoices: GainNode | null = null;
  private recordingVoices: GainNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private drumSynth: DrumSynth | null = null;

  /** Lead instrument sounds by name, loaded the first time a study needs them. */
  private leadSounds = new Map<string, { sf: Soundfont; ready: boolean }>();
  private rhodesSf: Soundfont | null = null;
  private guitarSf: Soundfont | null = null;
  private rhodesSfReady = false;
  private guitarSfReady = false;
  private soundfontStatus: PlaybackSnapshot['soundfontStatus'] = 'idle';

  private doc: EpartDocument | null = null;
  private backingEvents: BackingTrackEvents = { drums: [], comp: [] };
  private guideBassEvents: Map<number, ResolvedNoteEvent[]> = new Map();
  private status: PlaybackStatus = 'stopped';

  /** The boost brings any recording to a level where the tab is still heard. */
  private recording: { file: string; buffer: AudioBuffer; boost: number } | null = null;
  private recordingRequest: string | null = null;
  /** Measure whose first note is already sounding, held from the one before. */
  private heldIntoMeasure: number | null = null;
  /** The measure that leads into the next one, when the music went through its end. */
  private lastPlayedMeasure: number | null = null;

  private bpm = 80;
  private timeScale: TimeScaleMultiplier = 1;
  private countInEnabled = true;
  private rhythmMode: RhythmTrainingMode = 'normal';
  private fillsEnabled = true;
  private guideBassMode: GuideBassMode = 'off';

  private loop: LoopConfig = { enabled: true, startMeasure: 0, endMeasure: 0 };
  private ramp: RampConfig = { enabled: false, stepBpm: 5, targetBpm: 120 };
  private mixer: MixerState = {
    bass: 0.85,
    comp: 0.7,
    drums: 0.65,
    muteBass: false,
    recording: 0.8,
    muteComp: false,
    muteDrums: false,
    muteRecording: false,
  };

  // Scheduler cursor state
  private schedulerTimer: number | null = null;
  private nextMeasureStartTime = 0;
  private nextMeasureIndex = 0;
  private pendingCountIn = false;
  private scheduledEndStopTime: number | null = null;
  private loopIteration = 1;
  private loopWrapPending = false;
  private playingOnce = false;
  private leadSilenced = false;
  /** Last automatic tempo step, undone when the pass that triggered it is replayed. */
  private lastRampStep: { from: number; to: number } | null = null;
  private spans: ScheduledMeasureSpan[] = [];

  // Last paused/stopped position for display & resume
  private idleMeasureIndex = 0;
  private idleBeat = 0;
  /** Place inside a measure picked by the player, where the music will begin. */
  private cue: { measureIndex: number; beat: number } | null = null;
  /** What to leave out of the first measure when the music begins inside it. */
  private firstBeat = 0;

  private onBpmChange?: (bpm: number) => void;
  private onStatusChange?: (status: PlaybackStatus) => void;
  private onLoopWrap?: (iteration: number) => void;
  /** Told of each measure as it is scheduled, the count-in left out. */
  public onMeasureScheduled: ((measure: ScheduledMeasure) => void) | null = null;

  constructor(callbacks?: {
    onBpmChange?: (bpm: number) => void;
    onStatusChange?: (status: PlaybackStatus) => void;
    onLoopWrap?: (iteration: number) => void;
  }) {
    this.onBpmChange = callbacks?.onBpmChange;
    this.onStatusChange = callbacks?.onStatusChange;
    this.onLoopWrap = callbacks?.onLoopWrap;
  }

  /** Loads the sounds of the open study's instrument; a synthesizer covers for them meanwhile. */
  private async loadLeadSounds(): Promise<void> {
    const { ctx, bassGain, doc } = this;
    if (!ctx || !bassGain || !doc) return;
    const loads = leadSoundsOf(doc).map(async ({ name, volume }) => {
      if (this.leadSounds.has(name)) return;
      const sf = new Soundfont(ctx, { instrument: name, destination: bassGain, volume });
      const sound = { sf, ready: false };
      this.leadSounds.set(name, sound);
      await sf.load;
      sound.ready = true;
    });
    await Promise.all(loads);
  }

  /**
   * Fetches the recording as soon as its song is opened, since a long one takes a while to be
   * ready; without it, the rest plays as usual.
   */
  private async loadRecording(): Promise<void> {
    const file = this.doc?.recording?.file ?? null;
    if (!file || this.recordingRequest === file) return;
    this.recordingRequest = file;
    this.recording = null;
    try {
      const res = await fetch(`/api/recordings/${encodeURIComponent(file)}`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      // Unlike the context that plays, this one may exist before the player touches the page
      const decoder = new window.OfflineAudioContext(1, 1, RECORDING_SAMPLE_RATE);
      const buffer = await decoder.decodeAudioData(await res.arrayBuffer());
      if (this.recordingRequest !== file) return;
      const slices = Math.max(1, Math.ceil((buffer.length / buffer.sampleRate) * 200));
      const channels = Array.from({ length: buffer.numberOfChannels }, (_, i) =>
        usualPeak(peaksOf(buffer.getChannelData(i), slices)),
      );
      this.recording = { file, buffer, boost: boostFor(Math.max(...channels), RECORDING_PEAK) };
      this.applyMixerGains();
      this.joinRecording();
    } catch {
      // Tried again the next time the song is played
      if (this.recordingRequest === file) this.recordingRequest = null;
    }
  }

  private rebuildDerivedTracks(): void {
    void this.loadRecording();
    // Offline or blocked: the synthesizer keeps playing
    void this.loadLeadSounds().catch(() => undefined);
    if (!this.doc) {
      this.backingEvents = { drums: [], comp: [] };
      this.guideBassEvents = new Map();
      return;
    }
    this.backingEvents = generateBackingEvents(this.doc, {
      rhythmMode: this.rhythmMode,
      fills: this.fillsEnabled,
    });
    const hasWrittenBass = this.doc.measures.some((m) => m.events.length > 0);
    this.guideBassEvents =
      !hasWrittenBass && this.guideBassMode !== 'off'
        ? generateGuideBassEvents(this.doc, this.guideBassMode)
        : new Map();
  }

  public setDocument(
    doc: EpartDocument | null,
    options?: { preservePlayback?: boolean },
  ): void {
    const preserve = Boolean(options?.preservePlayback) && this.status === 'playing' && Boolean(doc);

    if (preserve && doc) {
      this.doc = doc;
      this.rebuildDerivedTracks();
      const maxIdx = Math.max(0, doc.measures.length - 1);
      this.nextMeasureIndex = Math.min(this.nextMeasureIndex, maxIdx);
      this.loop = {
        ...this.loop,
        startMeasure: Math.min(this.loop.startMeasure, maxIdx),
        endMeasure: Math.min(this.loop.endMeasure, maxIdx),
      };
      return;
    }

    if (this.status === 'playing') {
      this.stop();
    }
    this.doc = doc;
    void this.loadRecording();
    this.rebuildDerivedTracks();
    this.idleMeasureIndex = 0;
    this.idleBeat = 0;
    this.cue = null;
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

  public setTimeScale(scale: TimeScaleMultiplier): void {
    this.timeScale = scale;
  }

  public setCountIn(enabled: boolean): void {
    this.countInEnabled = enabled;
  }

  public setRhythmMode(mode: RhythmTrainingMode): void {
    if (this.rhythmMode === mode) return;
    this.rhythmMode = mode;
    this.rebuildDerivedTracks();
  }

  public setFillsEnabled(enabled: boolean): void {
    if (this.fillsEnabled === enabled) return;
    this.fillsEnabled = enabled;
    this.rebuildDerivedTracks();
  }

  public setGuideBassMode(mode: GuideBassMode): void {
    if (this.guideBassMode === mode) return;
    this.guideBassMode = mode;
    this.rebuildDerivedTracks();
  }

  public setLoop(loop: LoopConfig): void {
    const maxIdx = this.doc ? Math.max(0, this.doc.measures.length - 1) : 0;
    const start = Math.max(0, Math.min(maxIdx, loop.startMeasure));
    const end = Math.max(start, Math.min(maxIdx, loop.endMeasure));
    this.loop = { enabled: loop.enabled, startMeasure: start, endMeasure: end };
    // Choosing another stretch takes the player there
    if (this.cue && loop.enabled && (this.cue.measureIndex < start || this.cue.measureIndex > end)) {
      this.cue = null;
    }
  }

  public setRamp(ramp: RampConfig): void {
    this.ramp = {
      enabled: ramp.enabled,
      stepBpm: Math.max(1, Math.min(50, Math.round(ramp.stepBpm))),
      targetBpm: Math.max(30, Math.min(280, Math.round(ramp.targetBpm))),
    };
  }

  public setMixer(mixer: MixerState): void {
    const recordingIsBack = this.mixer.muteRecording && !mixer.muteRecording;
    this.mixer = { ...mixer };
    this.applyMixerGains();
    if (recordingIsBack) this.joinRecording();
  }

  /** Leaves the lead instrument and the recording out, whatever the mixer says. */
  public silenceLead(silenced: boolean): void {
    this.leadSilenced = silenced;
    this.applyMixerGains();
  }

  public getStatus(): PlaybackStatus {
    return this.status;
  }

  /** Beat picked inside the current measure, if any. */
  public getCuedBeat(): number | undefined {
    return this.cue?.beat;
  }

  /** The context everything sounds in, whose clock the scheduled measures use. */
  public getContext(): AudioContext {
    return this.ensureContext();
  }

  /** Plays only clicks and tells when each one sounds. */
  public playClicks(bpm: number, count: number): number[] {
    this.stop();
    const start = this.ensureContext().currentTime + 0.2;
    const times = Array.from({ length: count }, (_, i) => start + (i * 60) / bpm);
    times.forEach((time, i) => {
      const voice = i % 4 === 0 ? 'click_accent' : 'click';
      this.drumSynth?.trigger(voice, time, 0.9, this.countInVoices ?? undefined);
    });
    return times;
  }

  private getEffectiveBpm(): number {
    return Math.max(20, Math.min(360, this.bpm * this.timeScale));
  }

  private ensureContext(): AudioContext {
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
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
      this.recordingGain = this.ctx.createGain();
      this.countInGain = this.ctx.createGain();
      this.countInGain.gain.value = 0.72;

      this.bassGain.connect(this.masterGain);
      this.compGain.connect(this.masterGain);
      this.drumsGain.connect(this.masterGain);
      this.recordingGain.connect(this.masterGain);
      this.countInGain.connect(this.masterGain);
      this.masterGain.connect(compressor);
      compressor.connect(this.ctx.destination);

      this.renewVoiceBuses();
      this.noiseBuffer = this.createNoiseBuffer(this.ctx);
      this.drumSynth = new DrumSynth(this.ctx, this.drumsGain);
      this.applyMixerGains();
      this.initSoundfontsLazy();
    }
    void this.loadRecording();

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
    const compOut = this.compGain;

    try {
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
        this.loadLeadSounds(),
        rhodes.load.then(() => {
          this.rhodesSfReady = true;
        }),
        guitar.load.then(() => {
          this.guitarSfReady = true;
        }),
      ]).then(([lead]) => {
        if (lead.status === 'fulfilled' || this.rhodesSfReady || this.guitarSfReady) {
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
    const bVal = this.mixer.muteBass || this.leadSilenced ? 0 : this.mixer.bass;
    const cVal = this.mixer.muteComp ? 0 : this.mixer.comp;
    const dVal = this.mixer.muteDrums ? 0 : this.mixer.drums;

    this.bassGain.gain.setTargetAtTime(bVal, now, 0.015);
    this.compGain.gain.setTargetAtTime(cVal, now, 0.015);
    this.drumsGain.gain.setTargetAtTime(dVal, now, 0.015);
    this.recordingGain?.gain.setTargetAtTime(
      this.mixer.muteRecording || this.leadSilenced
        ? 0
        : this.mixer.recording * (this.recording?.boost ?? 1),
      now,
      0.015,
    );
  }

  public play(fromMeasureIndex?: number, options?: PlayOptions): void {
    if (!this.doc || this.doc.measures.length === 0) return;
    const ctx = this.ensureContext();

    this.clearScheduler();
    this.stopActiveVoices();

    const cue = fromMeasureIndex === undefined ? this.cue : null;
    this.cue = null;
    const startMeasure =
      fromMeasureIndex !== undefined
        ? Math.max(0, Math.min(this.doc.measures.length - 1, fromMeasureIndex))
        : cue
          ? cue.measureIndex
          : this.status === 'paused'
            ? this.idleMeasureIndex
            : this.loop.enabled
              ? this.loop.startMeasure
              : 0;

    // Who picks a note wants to hear it, not to wait for a whole measure of clicks
    const shouldCountIn =
      options?.forceCountIn ||
      (!options?.skipCountIn && this.countInEnabled && this.status !== 'paused' && !cue);
    this.playingOnce = options?.once ?? false;

    this.spans = [];
    this.heldIntoMeasure = null;
    this.lastPlayedMeasure = null;
    this.loopWrapPending = false;
    this.scheduledEndStopTime = null;
    this.nextMeasureIndex = startMeasure;
    this.pendingCountIn = shouldCountIn;
    if (this.status === 'stopped') {
      this.loopIteration = 1;
    }

    // A measure entered in the middle counts as having begun before
    this.firstBeat = cue?.beat ?? 0;
    this.nextMeasureStartTime =
      ctx.currentTime + 0.06 - (this.firstBeat * 60) / this.getEffectiveBpm();
    this.setStatus('playing');

    this.scheduleTick();
    this.schedulerTimer = window.setInterval(() => this.scheduleTick(), SCHEDULER_INTERVAL_MS);
  }

  public pause(): void {
    if (this.status !== 'playing') return;
    const span = this.findCurrentSpan();
    const closesLoop = Boolean(span && span.loopIteration < this.loopIteration);
    if (span && (span.doc !== this.doc || (closesLoop && !this.loopWrapPending))) {
      // Listeners were already told about the new pass (and may have replaced the document),
      // so resume from its first measure
      this.idleMeasureIndex = this.getUpcomingMeasureIndex(span);
      this.idleBeat = 0;
    } else {
      const snap = this.getSnapshot();
      this.idleMeasureIndex = snap.currentMeasureIndex;
      this.idleBeat = snap.currentBeat;
      if (span && closesLoop) {
        // This measure will be replayed and will close the loop again: undo the first count
        this.loopIteration = span.loopIteration;
        if (this.lastRampStep && this.bpm === this.lastRampStep.to) {
          this.bpm = this.lastRampStep.from;
          this.onBpmChange?.(this.bpm);
        }
      }
    }
    this.clearScheduler();
    this.stopActiveVoices();
    this.spans = [];
    this.setStatus('paused');
  }

  public stop(): void {
    this.clearScheduler();
    this.stopActiveVoices();
    this.spans = [];
    this.cue = null;
    this.scheduledEndStopTime = null;
    this.loopIteration = 1;
    this.idleMeasureIndex = this.loop.enabled ? this.loop.startMeasure : 0;
    this.idleBeat = 0;
    this.setStatus('stopped');
  }

  /** Goes to a measure or, with a beat (in quarters), to a place inside it. */
  public seekMeasure(measureIndex: number, beat?: number): void {
    if (!this.doc) return;
    const clamped = Math.max(0, Math.min(this.doc.measures.length - 1, measureIndex));
    this.idleMeasureIndex = clamped;
    this.idleBeat = Math.max(0, Math.min(this.doc.time.quarterBeats - EPSILON, beat ?? 0));
    this.cue = beat === undefined ? null : { measureIndex: clamped, beat: this.idleBeat };
    if (this.status === 'playing') {
      this.status = 'stopped';
      this.play(this.cue ? undefined : clamped);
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

  private renewVoiceBuses(): void {
    if (!this.ctx || !this.bassGain || !this.compGain || !this.countInGain) return;
    this.bassVoices = replaceVoiceBus(this.ctx, this.bassVoices, this.bassGain);
    this.compVoices = replaceVoiceBus(this.ctx, this.compVoices, this.compGain);
    this.countInVoices = replaceVoiceBus(this.ctx, this.countInVoices, this.countInGain);
    if (this.recordingGain) {
      this.recordingVoices = replaceVoiceBus(this.ctx, this.recordingVoices, this.recordingGain);
    }
  }

  private stopActiveVoices(): void {
    this.renewVoiceBuses();
    this.drumSynth?.silence();
    try {
      this.leadSounds.forEach(({ sf }) => sf.stop());
      this.rhodesSf?.stop();
      this.guitarSf?.stop();
    } catch {
      // ignore if not loaded yet
    }
  }

  private scheduleTick(): void {
    if (!this.ctx || !this.doc || this.status !== 'playing') return;
    const now = this.ctx.currentTime;

    if (this.scheduledEndStopTime !== null && now >= this.scheduledEndStopTime) {
      this.stop();
      return;
    }

    while (this.spans.length > 0 && this.spans[0].endTime < now - 1.5) {
      this.spans.shift();
    }

    // Announce the wrap only when the new pass is about to be scheduled, so a document
    // swapped by listeners does not replace the last measure while it is still sounding.
    if (
      this.loopWrapPending &&
      this.nextMeasureStartTime < now + LOOKAHEAD_SEC + LOOP_WRAP_LEAD_SEC
    ) {
      this.loopWrapPending = false;
      this.onLoopWrap?.(this.loopIteration);
    }

    while (
      this.scheduledEndStopTime === null &&
      this.nextMeasureStartTime < now + LOOKAHEAD_SEC
    ) {
      const effectiveBpm = this.getEffectiveBpm();
      const secPerQuarter = 60 / effectiveBpm;
      const measureDurationSec = this.doc.time.quarterBeats * secPerQuarter;

      if (this.pendingCountIn) {
        this.scheduleCountInMeasure(this.nextMeasureStartTime, secPerQuarter);
        this.spans.push({
          doc: this.doc,
          bassEvents: [],
          isCountIn: true,
          measureIndex: this.nextMeasureIndex,
          startTime: this.nextMeasureStartTime,
          endTime: this.nextMeasureStartTime + measureDurationSec,
          quarterBeats: this.doc.time.quarterBeats,
          fromBeat: 0,
          bpm: this.bpm,
          effectiveBpm,
          timeScale: this.timeScale,
          loopIteration: this.loopIteration,
        });
        this.pendingCountIn = false;
        this.nextMeasureStartTime += measureDurationSec;
        continue;
      }

      const mIdx = this.nextMeasureIndex;
      const measureBpm = this.bpm;
      const measureScale = this.timeScale;
      const fromBeat = this.firstBeat;
      this.firstBeat = 0;
      this.scheduleMusicMeasure(mIdx, this.nextMeasureStartTime, secPerQuarter, fromBeat);

      this.spans.push({
        doc: this.doc,
        bassEvents: this.getMeasureBassEvents(mIdx),
        isCountIn: false,
        measureIndex: mIdx,
        startTime: this.nextMeasureStartTime,
        endTime: this.nextMeasureStartTime + measureDurationSec,
        quarterBeats: this.doc.time.quarterBeats,
        fromBeat,
        bpm: measureBpm,
        effectiveBpm,
        timeScale: measureScale,
        loopIteration: this.loopIteration,
      });

      this.onMeasureScheduled?.({
        measureIndex: mIdx,
        startTime: this.nextMeasureStartTime,
        secPerQuarter,
      });
      this.nextMeasureStartTime += measureDurationSec;

      const lastIndex = this.loop.enabled
        ? Math.min(this.loop.endMeasure, this.doc.measures.length - 1)
        : this.doc.measures.length - 1;

      if (mIdx >= lastIndex) {
        if (this.loop.enabled && !this.playingOnce) {
          this.nextMeasureIndex = this.loop.startMeasure;
          this.loopIteration += 1;

          // Apply BPM ramp on loop wrap
          this.lastRampStep = null;
          if (this.ramp.enabled && this.ramp.stepBpm > 0 && this.bpm < this.ramp.targetBpm) {
            const nextBpm = Math.min(this.ramp.targetBpm, this.bpm + this.ramp.stepBpm);
            if (nextBpm !== this.bpm) {
              this.lastRampStep = { from: this.bpm, to: nextBpm };
              this.bpm = nextBpm;
              this.onBpmChange?.(nextBpm);
            }
          }

          this.loopWrapPending = true;
        } else {
          this.scheduledEndStopTime = this.nextMeasureStartTime + 0.05;
        }
      } else {
        this.nextMeasureIndex = mIdx + 1;
      }
    }
  }

  private scheduleCountInMeasure(startTime: number, secPerQuarter: number): void {
    if (!this.doc || !this.countInVoices || !this.drumSynth) return;
    const stepQuarter = this.doc.time.beatUnitQuarter;
    for (let i = 0; i < this.doc.time.numerator; i++) {
      const hitTime = startTime + i * stepQuarter * secPerQuarter;
      this.drumSynth.trigger(
        i === 0 ? 'click_accent' : 'click',
        hitTime,
        i === 0 ? 0.95 : 0.7,
        this.countInVoices,
      );
    }
  }

  private getMeasureBassEvents(measureIndex: number): ResolvedNoteEvent[] {
    if (!this.doc) return [];
    const measure = this.doc.measures[measureIndex];
    if (!measure) return [];
    if (measure.events.length > 0) return measure.events;
    return this.guideBassEvents.get(measureIndex) ?? [];
  }

  private scheduleMusicMeasure(
    measureIndex: number,
    measureStartTime: number,
    secPerQuarter: number,
    fromBeat: number,
  ): void {
    if (!this.doc) return;
    const measure = this.doc.measures[measureIndex];
    if (!measure) return;
    const isBefore = (beat: number) => beat < fromBeat - EPSILON;

    // 1. Written notes (both hands on keyboards) OR Guide Bass events in Backing Mode
    const alreadyHeld = this.heldIntoMeasure === measureIndex;
    this.heldIntoMeasure = null;
    const before =
      this.lastPlayedMeasure === measureIndex - 1
        ? this.getMeasureBassEvents(measureIndex - 1).at(-1)
        : undefined;
    this.lastPlayedMeasure = measureIndex;
    const fromThere = (events: ResolvedNoteEvent[]) => events.filter((ev) => !isBefore(ev.startBeat));
    this.scheduleVoice(
      fromThere(this.getMeasureBassEvents(measureIndex)),
      measureStartTime,
      secPerQuarter,
      { measureIndex, alreadyHeld, before },
    );
    this.scheduleVoice(fromThere(measure.leftEvents ?? []), measureStartTime, secPerQuarter);
    this.scheduleRecording(measureIndex, measureStartTime, secPerQuarter, fromBeat);

    // 2. Cohesive DrumSynth hits
    if (this.drumSynth) {
      for (const hit of this.backingEvents.drums) {
        if (hit.measureIndex !== measureIndex || isBefore(hit.beat)) continue;
        // Subtle velocity micro-variation so grooves breathe naturally
        const jitter = 1 + ((((measureIndex * 13 + Math.round(hit.beat * 12)) % 7) - 3) * 0.018);
        const hitTime = measureStartTime + hit.beat * secPerQuarter;
        this.drumSynth.trigger(hit.voice, hitTime, hit.velocity * jitter);
      }
    }

    // 3. Harmonic Comping (Rhodes or Acoustic Guitar in C3-G4 mid register)
    const compInst: CompInstrument = this.doc.backing.comp;
    if (compInst !== 'none') {
      for (const hit of this.backingEvents.comp) {
        if (hit.measureIndex !== measureIndex || isBefore(hit.beat)) continue;
        const hitTime = measureStartTime + hit.beat * secPerQuarter;
        const durSec = Math.max(0.12, hit.durationBeats * secPerQuarter * 0.95);
        this.triggerCompChord(
          compInst,
          hit.notes.map((n) => n.midi),
          hitTime,
          durSec,
          hit.velocity,
        );
      }
    }
  }

  /** Brings the recording into the measures that were scheduled before it was ready, or while muted. */
  private joinRecording(): void {
    if (!this.ctx || !this.recordingGain || this.status !== 'playing') return;
    // What was scheduled before a short mute would sound twice
    this.recordingVoices = replaceVoiceBus(this.ctx, this.recordingVoices, this.recordingGain);
    const soon = this.ctx.currentTime + 0.05;
    for (const span of this.spans) {
      if (span.isCountIn || span.endTime <= soon) continue;
      const secPerQuarter = 60 / span.effectiveBpm;
      const beat = Math.max(span.fromBeat, (soon - span.startTime) / secPerQuarter);
      this.scheduleRecording(span.measureIndex, span.startTime, secPerQuarter, beat);
    }
  }

  /** The slice of the recording that belongs to a measure, at the tempo of the moment. */
  private scheduleRecording(
    measureIndex: number,
    measureStartTime: number,
    secPerQuarter: number,
    fromBeat: number,
  ): void {
    const info = this.doc?.recording;
    if (!this.ctx || !this.doc || !info || !this.recordingVoices) return;
    if (this.mixer.muteRecording || this.recording?.file !== info.file) return;

    const { buffer } = this.recording;
    const { quarterBeats } = this.doc.time;
    const quarters = quarterBeats - fromBeat;
    const time = measureStartTime + fromBeat * secPerQuarter;
    const originalSec = (quarters * 60) / info.bpm;
    const start = info.offset + ((recordedMeasure(info, measureIndex) * quarterBeats + fromBeat) * 60) / info.bpm;
    const sec = quarters * secPerQuarter;
    const first = Math.round(start * buffer.sampleRate);
    if (first >= buffer.length) return;

    // Neighbouring slices overlap for an instant, so no click is heard between them
    const fade = RECORDING_FADE_SEC;
    const pace = originalSec / sec;
    const last = Math.min(buffer.length, first + Math.round((sec + fade) * pace * buffer.sampleRate));
    const length = Math.round((last - first) / pace);
    if (length < 1) return;
    const slice = this.ctx.createBuffer(buffer.numberOfChannels, length, buffer.sampleRate);
    for (let channel = 0; channel < buffer.numberOfChannels; channel++) {
      const samples = buffer.getChannelData(channel).subarray(first, last);
      slice
        .getChannelData(channel)
        .set(Math.abs(pace - 1) < 1e-3 ? samples.subarray(0, length) : stretch(samples, length, buffer.sampleRate));
    }

    const source = this.ctx.createBufferSource();
    source.buffer = slice;
    const envelope = this.ctx.createGain();
    envelope.gain.setValueAtTime(0, time);
    envelope.gain.linearRampToValueAtTime(1, time + fade);
    envelope.gain.setValueAtTime(1, time + sec);
    envelope.gain.linearRampToValueAtTime(0, time + sec + fade);
    source.connect(envelope);
    envelope.connect(this.recordingVoices);
    source.start(time);
  }

  /**
   * What the last note of a measure leads to: how long a tie holds it in the next measures, in
   * quarter beats, and the event that comes after it.
   */
  private leadsTo(
    measureIndex: number,
    last: ResolvedNoteEvent,
  ): { heldBeats: number; from: ResolvedNoteEvent; next?: ResolvedNoteEvent } {
    const lastIndex = this.loop.enabled
      ? this.loop.endMeasure
      : (this.doc?.measures.length ?? 1) - 1;
    const sound = soundingMidis(last).join();
    let heldBeats = 0;
    let from = last;
    for (let index = measureIndex + 1; index <= lastIndex; index++) {
      const events = this.getMeasureBassEvents(index);
      if (events.length === 0) break;
      for (const event of events) {
        if (!from.tie || soundingMidis(event).join() !== sound) return { heldBeats, from, next: event };
        heldBeats += event.durationBeats;
        from = event;
      }
    }
    return { heldBeats, from };
  }

  private scheduleVoice(
    events: ResolvedNoteEvent[],
    measureStartTime: number,
    secPerQuarter: number,
    across?: { measureIndex: number; alreadyHeld: boolean; before?: ResolvedNoteEvent },
  ): void {
    let skipUntilIdx = -1;
    for (let i = 0; i < events.length; i++) {
      if (i <= skipUntilIdx) continue;
      const ev = events[i];
      const hitTime = measureStartTime + ev.startBeat * secPerQuarter;

      if (ev.kind === 'ghost') {
        this.triggerGhostNote(hitTime, 0.55);
        continue;
      }

      const midis = soundingMidis(ev);
      if (midis.length === 0) continue;

      let totalBeats = ev.durationBeats;
      let cursor = i;
      while (
        events[cursor].tie &&
        cursor + 1 < events.length &&
        soundingMidis(events[cursor + 1]).join() === midis.join()
      ) {
        cursor += 1;
        totalBeats += events[cursor].durationBeats;
      }
      skipUntilIdx = cursor;

      let last = events[cursor];
      let next: ResolvedNoteEvent | undefined = events[cursor + 1];
      if (across && !next) {
        const after = this.leadsTo(across.measureIndex, last);
        if (after.heldBeats > 0) this.heldIntoMeasure = across.measureIndex + 1;
        totalBeats += after.heldBeats;
        ({ from: last, next } = after);
      }
      // Still sounding since the measure before
      if (i === 0 && across?.alreadyHeld) continue;

      const isStaccato = ev.techniques.includes('.');
      const durFactor = isStaccato ? 0.45 : 0.92;
      const writtenSec = totalBeats * secPerQuarter;
      let durationSec = Math.max(0.06, writtenSec * durFactor);
      const isLinked = linkInto(i > 0 ? events[i - 1] : across?.before, ev) !== null;
      const slapped = !isLinked && isSlapped(ev);
      const velocity = isLinked ? LINKED : slapped ? SLAPPED : STRUCK;

      // What comes next without being struck takes over from a note that is still sounding
      const link = isStaccato ? null : linkInto(last, next);
      if (link?.link === 'legato') durationSec = writtenSec + LEGATO_OVERLAP_SEC;
      if (link?.link === 'slide') {
        durationSec = writtenSec - this.slideOut(link, hitTime + writtenSec, writtenSec * SLIDE_SHARE);
      }
      this.triggerLeadNotes(midis, hitTime, durationSec, velocity, slapped);
    }
  }

  /**
   * Passes over the frets on the way to the next note, which begins at `arrival`. The samples
   * cannot glide, but on a neck with frets the pitch does go up or down in half steps. Returns how
   * long it takes.
   */
  private slideOut({ moves, direction }: EventLink, arrival: number, maxSec: number): number {
    const frets = Math.max(...moves.map(({ from, to }) => Math.abs(to.midi! - from.midi!)));
    const passed = frets - 1;
    const fretSec = Math.min(SLIDE_FRET_SEC, maxSec / Math.max(1, passed));
    for (let step = 1; step <= passed; step++) {
      const midis = moves.flatMap(({ from, to }) => {
        const midi = from.midi! + step * direction;
        return (to.midi! - midi) * direction > 0 ? [midi] : [];
      });
      if (midis.length === 0) continue;
      this.triggerLeadNotes(midis, arrival - (passed - step + 1) * fretSec, fretSec * 1.3, LINKED);
    }
    return passed * fretSec;
  }

  /** Plays a note or chord on the study's own instrument. */
  private triggerLeadNotes(
    midis: number[],
    time: number,
    durationSec: number,
    velocity: number,
    slapped = false,
  ): void {
    if (!this.doc || !this.bassVoices) return;
    const { family } = this.doc.instrumentProfile;
    // Chords share the headroom of a single note
    const noteVelocity = velocity / Math.pow(midis.length, 0.25);
    const strumSec = family === 'guitar' ? 0.012 : 0;

    const isSlap = slapped && family === 'bass';
    const { name } = isSlap ? SLAP_SOUND : LEAD_SOUNDS[this.doc.instrument];
    const sound = this.leadSounds.get(name);
    if (sound?.ready) {
      try {
        midis.forEach((note, idx) =>
          sound.sf.start({
            note,
            time: time + idx * strumSec,
            duration: durationSec,
            velocity: Math.round(noteVelocity * 120),
          }),
        );
        return;
      } catch {
        // fall through to synth
      }
    }

    if (family === 'bass') {
      midis.forEach((midi) => this.synthBassNote(midi, time, durationSec, noteVelocity, isSlap));
      if (isSlap) this.synthSlapClick(time, noteVelocity);
    } else {
      this.synthChord(midis, family === 'guitar', time, durationSec, velocity * 1.6, this.bassVoices);
    }
  }

  private synthBassNote(
    midi: number,
    time: number,
    durationSec: number,
    velocity: number,
    slapped = false,
  ): void {
    if (!this.ctx || !this.bassVoices) return;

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
    // A slapped string hits the frets, and begins much brighter
    filter.frequency.setValueAtTime(slapped ? 5200 : Math.min(1800, freq * 7.5), time);
    filter.frequency.exponentialRampToValueAtTime(
      Math.max(180, freq * (slapped ? 5 : 2.4)),
      time + (slapped ? 0.09 : 0.14),
    );
    filter.Q.value = slapped ? 2.4 : 1.4;

    const subGain = ctx.createGain();
    subGain.gain.value = 0.72;
    const bodyGain = ctx.createGain();
    bodyGain.gain.value = slapped ? 0.6 : 0.34;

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
    amp.connect(this.bassVoices);

    oscSub.start(time);
    oscBody.start(time);
    oscSub.stop(time + durationSec + 0.06);
    oscBody.stop(time + durationSec + 0.06);
  }

  /** The string against the frets, at the instant of a slap. */
  private synthSlapClick(time: number, velocity: number): void {
    if (!this.ctx || !this.bassVoices || !this.noiseBuffer) return;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'highpass';
    filter.frequency.setValueAtTime(2200, time);
    const amp = this.ctx.createGain();
    amp.gain.setValueAtTime(0.16 * velocity, time);
    amp.gain.exponentialRampToValueAtTime(0.0001, time + 0.02);
    src.connect(filter);
    filter.connect(amp);
    amp.connect(this.bassVoices);
    src.start(time);
    src.stop(time + 0.03);
  }

  private triggerGhostNote(time: number, velocity: number): void {
    if (!this.ctx || !this.bassVoices || !this.noiseBuffer) return;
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
    amp.connect(this.bassVoices);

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
    const output = this.compVoices;
    if (!this.ctx || !output || midis.length === 0) return;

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
    this.synthChord(midis, isGuitar, time, durationSec, velocity, output);
  }

  private synthChord(
    midis: number[],
    isGuitar: boolean,
    time: number,
    durationSec: number,
    velocity: number,
    output: GainNode,
  ): void {
    if (!this.ctx) return;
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
      amp.connect(output);

      osc.start(noteTime);
      harmonic.start(noteTime);
      osc.stop(noteTime + durationSec + 0.1);
      harmonic.stop(noteTime + durationSec + 0.1);
    });
  }

  private findUpcomingChord(
    measureIndex: number,
    activeChord?: ChordSegment,
  ): ChordSegment | undefined {
    if (!this.doc || this.doc.measures.length === 0) return undefined;
    const measure = this.doc.measures[measureIndex];
    if (measure && activeChord) {
      const idx = measure.chords.indexOf(activeChord);
      if (idx >= 0 && idx + 1 < measure.chords.length) {
        return measure.chords[idx + 1];
      }
    }

    const startBound = this.loop.enabled ? this.loop.startMeasure : 0;
    const endBound = this.loop.enabled
      ? Math.min(this.loop.endMeasure, this.doc.measures.length - 1)
      : this.doc.measures.length - 1;

    const spanLen = Math.max(1, endBound - startBound + 1);
    for (let step = 1; step <= spanLen; step++) {
      const nextIdx =
        measureIndex + step <= endBound
          ? measureIndex + step
          : startBound + ((measureIndex + step - startBound) % spanLen);
      const m = this.doc.measures[nextIdx];
      if (m && m.chords.length > 0) {
        return m.chords[0];
      }
    }
    return undefined;
  }

  private findCurrentSpan(): ScheduledMeasureSpan | undefined {
    if (!this.ctx) return undefined;
    const now = this.ctx.currentTime;
    return this.spans.find((s) => now >= s.startTime && now < s.endTime) ?? this.spans[0];
  }

  /** Index, in the live document, of the measure that follows the given span. */
  private getUpcomingMeasureIndex(span: ScheduledMeasureSpan): number {
    return this.spans[this.spans.indexOf(span) + 1]?.measureIndex ?? this.nextMeasureIndex;
  }

  public getSnapshot(): PlaybackSnapshot {
    const effectiveBpm = Math.round(this.getEffectiveBpm());
    if (!this.doc) {
      return {
        status: this.status,
        isCountingIn: false,
        countInBeat: 0,
        currentMeasureIndex: 0,
        currentBeat: 0,
        activeEventId: null,
        activeEvent: null,
        activeLeftEvent: null,
        nextEvent: null,
        activeChord: undefined,
        nextChord: undefined,
        isApproachingNextChord: false,
        currentBpm: this.bpm,
        effectiveBpm,
        timeScale: this.timeScale,
        loopIteration: this.loopIteration,
        soundfontStatus: this.soundfontStatus,
      };
    }

    if (this.status !== 'playing' || !this.ctx) {
      const mIdx = Math.max(0, Math.min(this.doc.measures.length - 1, this.idleMeasureIndex));
      const measure = this.doc.measures[mIdx];
      const activeChord = findActiveChord(measure?.chords ?? [], this.idleBeat);
      const nextChord = this.findUpcomingChord(mIdx, activeChord);
      const bassEvents = this.getMeasureBassEvents(mIdx);
      const isPlaced = this.status === 'paused' || this.cue !== null;
      const activeEvent = isPlaced ? findActiveEvent(bassEvents, this.idleBeat) : null;
      const nextEvent = findNextPlayableNoteEvent(
        this.doc,
        (idx) => this.getMeasureBassEvents(idx),
        mIdx,
        this.idleBeat,
        activeEvent,
        this.loop,
        { isBeforeMeasureStart: !isPlaced },
      );
      return {
        status: this.status,
        isCountingIn: false,
        countInBeat: 0,
        currentMeasureIndex: mIdx,
        currentBeat: this.idleBeat,
        activeEventId: activeEvent?.id ?? null,
        activeEvent,
        activeLeftEvent: isPlaced
          ? findActiveEvent(measure?.leftEvents ?? [], this.idleBeat)
          : null,
        nextEvent,
        activeChord,
        nextChord,
        isApproachingNextChord: false,
        currentBpm: this.bpm,
        effectiveBpm,
        timeScale: this.timeScale,
        loopIteration: this.loopIteration,
        soundfontStatus: this.soundfontStatus,
      };
    }

    const now = this.ctx.currentTime;
    const span = this.findCurrentSpan();

    if (!span) {
      const mIdx = this.nextMeasureIndex;
      const measure = this.doc.measures[mIdx];
      const activeChord = measure?.chords[0];
      const nextEvent = findNextPlayableNoteEvent(
        this.doc,
        (idx) => this.getMeasureBassEvents(idx),
        mIdx,
        0,
        null,
        this.loop,
        { isBeforeMeasureStart: true },
      );
      return {
        status: this.status,
        isCountingIn: false,
        countInBeat: 0,
        currentMeasureIndex: mIdx,
        currentBeat: 0,
        activeEventId: null,
        activeEvent: null,
        activeLeftEvent: null,
        nextEvent,
        activeChord,
        nextChord: this.findUpcomingChord(mIdx, activeChord),
        isApproachingNextChord: false,
        currentBpm: this.bpm,
        effectiveBpm,
        timeScale: this.timeScale,
        loopIteration: this.loopIteration,
        soundfontStatus: this.soundfontStatus,
      };
    }

    const elapsedSec = Math.max(0, now - span.startTime);
    const beatInMeasure = Math.min(
      span.quarterBeats - 0.0001,
      Math.max(span.fromBeat, elapsedSec * (span.effectiveBpm / 60)),
    );

    if (span.isCountIn) {
      const beatNum = Math.floor(beatInMeasure / this.doc.time.beatUnitQuarter) + 1;
      const upcomingMeasure = this.doc.measures[span.measureIndex];
      const activeChord = upcomingMeasure?.chords[0];
      const nextEvent = findNextPlayableNoteEvent(
        this.doc,
        (idx) => this.getMeasureBassEvents(idx),
        span.measureIndex,
        0,
        null,
        this.loop,
        { isBeforeMeasureStart: true },
      );
      return {
        status: this.status,
        isCountingIn: true,
        countInBeat: Math.max(1, Math.min(this.doc.time.numerator, beatNum)),
        currentMeasureIndex: span.measureIndex,
        currentBeat: 0,
        activeEventId: null,
        activeEvent: null,
        activeLeftEvent: null,
        nextEvent,
        activeChord,
        nextChord: this.findUpcomingChord(span.measureIndex, activeChord),
        isApproachingNextChord: true,
        currentBpm: span.bpm,
        effectiveBpm: Math.round(span.effectiveBpm),
        timeScale: span.timeScale,
        loopIteration: span.loopIteration,
        soundfontStatus: this.soundfontStatus,
      };
    }

    // After a live document swap the sounding measure still comes from the previous document
    const isStaleSpan = span.doc !== this.doc;
    const upcomingIndex = isStaleSpan ? this.getUpcomingMeasureIndex(span) : span.measureIndex;
    const chords = span.doc.measures[span.measureIndex]?.chords ?? [];
    const bassEvents = isStaleSpan
      ? span.bassEvents
      : this.getMeasureBassEvents(span.measureIndex);
    const activeEvent = findActiveEvent(bassEvents, beatInMeasure);
    const nextEvent = findNextPlayableNoteEvent(
      this.doc,
      (idx) => this.getMeasureBassEvents(idx),
      upcomingIndex,
      isStaleSpan ? 0 : beatInMeasure,
      isStaleSpan ? null : activeEvent,
      this.loop,
      { isBeforeMeasureStart: isStaleSpan },
    );
    const activeChord = findActiveChord(chords, beatInMeasure);
    const nextChord = isStaleSpan
      ? (chords[activeChord ? chords.indexOf(activeChord) + 1 : 0] ??
        this.doc.measures[upcomingIndex]?.chords[0])
      : this.findUpcomingChord(span.measureIndex, activeChord);

    let isApproachingNextChord = false;
    if (activeChord && nextChord && nextChord.symbol !== activeChord.symbol) {
      const chordEndBeat = activeChord.startBeat + activeChord.durationBeats;
      const anticipationWindow = Math.min(1.0, activeChord.durationBeats * 0.4);
      isApproachingNextChord = beatInMeasure >= chordEndBeat - anticipationWindow - EPSILON;
    }

    return {
      status: this.status,
      isCountingIn: false,
      countInBeat: 0,
      currentMeasureIndex: span.measureIndex,
      currentBeat: beatInMeasure,
      activeEventId: activeEvent?.id ?? null,
      activeEvent,
      activeLeftEvent: findActiveEvent(
        span.doc.measures[span.measureIndex]?.leftEvents ?? [],
        beatInMeasure,
      ),
      nextEvent,
      activeChord,
      nextChord,
      isApproachingNextChord,
      currentBpm: span.bpm,
      effectiveBpm: Math.round(span.effectiveBpm),
      timeScale: span.timeScale,
      loopIteration: span.loopIteration,
      soundfontStatus: this.soundfontStatus,
    };
  }
}

function isPlayableNote(ev: ResolvedNoteEvent): boolean {
  return ev.kind === 'note' && ev.midi !== undefined;
}

/**
 * Finds the next bass note to be attacked on the fretboard, skipping rests,
 * ghost notes, and tied continuations of the currently sustained note, while
 * respecting loop bounds across measures.
 */
export function findNextPlayableNoteEvent(
  doc: EpartDocument,
  getMeasureEvents: (measureIndex: number) => ResolvedNoteEvent[],
  measureIndex: number,
  beat: number,
  activeEvent: ResolvedNoteEvent | null,
  loop: LoopConfig,
  options?: { isBeforeMeasureStart?: boolean },
): ResolvedNoteEvent | null {
  const totalMeasures = doc.measures.length;
  if (totalMeasures === 0) return null;

  const safeMeasureIdx = Math.max(0, Math.min(totalMeasures - 1, measureIndex));
  const currentEvents = getMeasureEvents(safeMeasureIdx);

  let carriesTieAcrossBarline = false;
  let tiedMidi: number | undefined;

  if (options?.isBeforeMeasureStart) {
    for (const ev of currentEvents) {
      if (isPlayableNote(ev)) return ev;
    }
  } else if (activeEvent) {
    const activeIdx = currentEvents.findIndex((e) => e.id === activeEvent.id);
    if (activeIdx >= 0) {
      let cursor = activeIdx;
      if (activeEvent.kind === 'note' && activeEvent.midi !== undefined) {
        while (
          currentEvents[cursor].tie &&
          cursor + 1 < currentEvents.length &&
          currentEvents[cursor + 1].kind === 'note' &&
          currentEvents[cursor + 1].midi === activeEvent.midi
        ) {
          cursor += 1;
        }
        if (cursor === currentEvents.length - 1 && currentEvents[cursor].tie) {
          carriesTieAcrossBarline = true;
          tiedMidi = activeEvent.midi;
        }
      }

      for (let i = cursor + 1; i < currentEvents.length; i++) {
        if (isPlayableNote(currentEvents[i])) {
          return currentEvents[i];
        }
      }
    }
  } else {
    for (const ev of currentEvents) {
      if (ev.startBeat >= beat - EPSILON && isPlayableNote(ev)) {
        return ev;
      }
    }
  }

  // Scan subsequent measures respecting loop boundaries
  const candidateMeasures: number[] = [];
  if (loop.enabled) {
    const startBound = Math.max(0, Math.min(totalMeasures - 1, loop.startMeasure));
    const endBound = Math.max(startBound, Math.min(totalMeasures - 1, loop.endMeasure));
    if (safeMeasureIdx >= startBound && safeMeasureIdx <= endBound) {
      const spanLen = endBound - startBound + 1;
      for (let step = 1; step <= spanLen; step++) {
        const nextIdx =
          safeMeasureIdx + step <= endBound
            ? safeMeasureIdx + step
            : startBound + ((safeMeasureIdx + step - startBound) % spanLen);
        candidateMeasures.push(nextIdx);
      }
    } else {
      for (let idx = safeMeasureIdx + 1; idx < totalMeasures; idx++) {
        candidateMeasures.push(idx);
      }
    }
  } else {
    for (let idx = safeMeasureIdx + 1; idx < totalMeasures; idx++) {
      candidateMeasures.push(idx);
    }
  }

  for (const nextIdx of candidateMeasures) {
    const evts = getMeasureEvents(nextIdx);
    if (evts.length === 0) {
      carriesTieAcrossBarline = false;
      continue;
    }

    let startIdx = 0;
    if (
      carriesTieAcrossBarline &&
      tiedMidi !== undefined &&
      evts[0].kind === 'note' &&
      evts[0].midi === tiedMidi
    ) {
      let cursor = 0;
      while (
        evts[cursor].tie &&
        cursor + 1 < evts.length &&
        evts[cursor + 1].kind === 'note' &&
        evts[cursor + 1].midi === tiedMidi
      ) {
        cursor += 1;
      }
      carriesTieAcrossBarline = cursor === evts.length - 1 && evts[cursor].tie;
      startIdx = cursor + 1;
    } else {
      carriesTieAcrossBarline = false;
    }

    for (let i = startIdx; i < evts.length; i++) {
      if (isPlayableNote(evts[i])) {
        return evts[i];
      }
    }
  }

  return null;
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
