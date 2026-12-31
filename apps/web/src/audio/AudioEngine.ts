import {
  eventTones,
  generateBackingEvents,
  generateGuideBassEvents,
  linkInto,
  type BackingTrackEvents,
  type EpartDocument,
  type EventLink,
  type GuideBassMode,
  type ResolvedNoteEvent,
  type RhythmTrainingMode,
  type TimeScaleMultiplier,
} from '@epart/core';
import { DrumSynth, replaceVoiceBus } from './DrumSynth';
import {
  currentSpan,
  measureAfter,
  takeSnapshot,
  type LoopConfig,
  type MeasureSpan,
  type PlaybackSnapshot,
  type PlaybackStatus,
} from './playback-snapshot';
import { RecordingTrack } from './RecordingTrack';
import { isSlapped, StudyInstruments } from './StudyInstruments';
import { clampBpm, soundingBpm } from './tempo';

export type { LoopConfig, PlaybackSnapshot, PlaybackStatus };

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

export interface RampConfig {
  enabled: boolean;
  stepBpm: number;
  targetBpm: number;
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

/** The right one is of every instrument: only keyboards write the other apart. */
type Hand = 'right' | 'left';

function soundingMidis(event: ResolvedNoteEvent): number[] {
  return eventTones(event)
    .flatMap((tone) => (tone.midi === undefined ? [] : [tone.midi]))
    .sort((a, b) => a - b);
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
/** Lets the last note fade before the music stops by itself. */
const END_SEC = 0.05;
const EPSILON = 1e-4;

export class AudioEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private bassGain: GainNode | null = null;
  private compGain: GainNode | null = null;
  private drumsGain: GainNode | null = null;
  private recordingGain: GainNode | null = null;
  private countInGain: GainNode | null = null;
  // The clicks go through this bus, replaced on stop to cut what is scheduled
  private countInVoices: GainNode | null = null;
  private drumSynth: DrumSynth | null = null;

  private instruments: StudyInstruments | null = null;

  private doc: EpartDocument | null = null;
  private backingEvents: BackingTrackEvents = { drums: [], comp: [] };
  private guideBassEvents: Map<number, ResolvedNoteEvent[]> = new Map();
  private status: PlaybackStatus = 'stopped';

  private readonly recording = new RecordingTrack(() => {
    this.applyMixerGains();
    this.joinRecording();
  });
  /** Measure whose first note is already sounding, held from the one before, in each hand. */
  private heldIntoMeasure: Record<Hand, number | null> = { right: null, left: null };
  /** The last measure that was scheduled, which leads into the next one. */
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
  /** Where the music begins; what comes after each measure is only chosen when it is time for it. */
  private firstMeasureIndex = 0;
  private pendingCountIn = false;
  private loopIteration = 1;
  /** The loop closes in the last measure that was scheduled, and listeners were already told. */
  private wrapAnnounced = false;
  private playingOnce = false;
  private leadSilenced = false;
  /** Tempo step of the pass that was announced last, undone if the loop does not close after all. */
  private lastRampStep: { from: number; to: number } | null = null;
  private spans: MeasureSpan[] = [];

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

  private rebuildDerivedTracks(): void {
    void this.recording.load(this.doc?.recording?.file);
    void this.instruments?.load(this.doc);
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
      this.firstMeasureIndex = Math.min(this.firstMeasureIndex, maxIdx);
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
    void this.recording.load(this.doc?.recording?.file);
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
    this.bpm = clampBpm(bpm);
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
    return soundingBpm(this.bpm, this.timeScale);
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

      this.instruments = new StudyInstruments(this.ctx, this.bassGain, this.compGain);
      this.countInVoices = replaceVoiceBus(this.ctx, null, this.countInGain);
      this.recording.connect(this.ctx, this.recordingGain);
      this.drumSynth = new DrumSynth(this.ctx, this.drumsGain);
      this.applyMixerGains();
      void this.instruments.load(this.doc);
    }
    void this.recording.load(this.doc?.recording?.file);

    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
    return this.ctx;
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
        : this.mixer.recording * this.recording.boost,
      now,
      0.015,
    );
  }

  public play(fromMeasureIndex?: number, options?: PlayOptions): void {
    if (!this.doc || this.doc.measures.length === 0) return;
    const ctx = this.ensureContext();
    // The internet may be back since they failed
    void this.instruments?.load(this.doc);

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
    this.heldIntoMeasure = { right: null, left: null };
    this.lastPlayedMeasure = null;
    this.wrapAnnounced = false;
    this.firstMeasureIndex = startMeasure;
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
    if (span && (span.doc !== this.doc || span.loopIteration < this.loopIteration)) {
      // Listeners were already told about the new pass (and may have replaced the document),
      // so resume from its first measure
      this.idleMeasureIndex = measureAfter(this.spans, span, this.upcomingMeasure());
      this.idleBeat = 0;
    } else {
      const snap = this.getSnapshot();
      this.idleMeasureIndex = snap.currentMeasureIndex;
      this.idleBeat = snap.currentBeat;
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

  private stopActiveVoices(): void {
    this.instruments?.cut();
    if (this.ctx && this.countInGain) {
      this.countInVoices = replaceVoiceBus(this.ctx, this.countInVoices, this.countInGain);
    }
    this.recording.cut();
    this.drumSynth?.silence();
  }

  private scheduleTick(): void {
    if (!this.ctx || !this.doc || this.status !== 'playing') return;
    const now = this.ctx.currentTime;

    while (this.spans.length > 0 && this.spans[0].endTime < now - 1.5) {
      this.spans.shift();
    }

    // Announce the wrap only when the new pass is about to be scheduled, so a document
    // swapped by listeners does not replace the last measure while it is still sounding.
    if (this.nextMeasureStartTime < now + LOOKAHEAD_SEC + LOOP_WRAP_LEAD_SEC) this.announceWrap();

    while (this.nextMeasureStartTime < now + LOOKAHEAD_SEC) {
      // The loop may have changed since then, or the measure be too short for the notice
      if (this.isWrapUndone()) this.takeWrapBack();
      else this.announceWrap();
      const mIdx = this.measureToPlay();
      if (mIdx === null) {
        // Until the very end the loop may still be turned on
        if (now >= this.nextMeasureStartTime + END_SEC) this.stop();
        return;
      }

      const effectiveBpm = this.getEffectiveBpm();
      const secPerQuarter = 60 / effectiveBpm;
      const measureDurationSec = this.doc.time.quarterBeats * secPerQuarter;

      if (this.pendingCountIn) {
        this.scheduleCountInMeasure(this.nextMeasureStartTime, secPerQuarter);
        this.spans.push({
          doc: this.doc,
          bassEvents: [],
          isCountIn: true,
          measureIndex: mIdx,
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

      this.wrapAnnounced = false;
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
        bpm: this.bpm,
        effectiveBpm,
        timeScale: this.timeScale,
        loopIteration: this.loopIteration,
      });

      this.onMeasureScheduled?.({
        measureIndex: mIdx,
        startTime: this.nextMeasureStartTime,
        secPerQuarter,
      });
      this.nextMeasureStartTime += measureDurationSec;
    }
  }

  /** The last measure before the music goes around or ends. */
  private lastMeasureIndex(): number {
    const last = (this.doc?.measures.length ?? 1) - 1;
    return this.loop.enabled ? Math.min(this.loop.endMeasure, last) : last;
  }

  /**
   * The measure that comes after the last one that was scheduled, with the loop as it is now; null
   * at the end of the music.
   */
  private measureToPlay(): number | null {
    if (this.lastPlayedMeasure === null) return this.firstMeasureIndex;
    if (this.wrapAnnounced) return this.loop.startMeasure;
    if (this.lastPlayedMeasure < this.lastMeasureIndex()) return this.lastPlayedMeasure + 1;
    return this.loop.enabled && !this.playingOnce ? this.loop.startMeasure : null;
  }

  /** The same, to show it: at the end, it is still the last one. */
  private upcomingMeasure(): number {
    return this.measureToPlay() ?? this.lastPlayedMeasure ?? 0;
  }

  /** Whether the loop ends in the last measure scheduled. One left out of it does not count. */
  private closesLoop(): boolean {
    return (
      this.loop.enabled && !this.playingOnce && this.lastPlayedMeasure === this.lastMeasureIndex()
    );
  }

  /** Counts the pass that begins after this measure, and raises the tempo for it. */
  private announceWrap(): void {
    if (this.wrapAnnounced || !this.closesLoop()) return;
    this.wrapAnnounced = true;
    this.loopIteration += 1;
    this.lastRampStep = null;
    if (this.ramp.enabled && this.ramp.stepBpm > 0 && this.bpm < this.ramp.targetBpm) {
      const nextBpm = Math.min(this.ramp.targetBpm, clampBpm(this.bpm + this.ramp.stepBpm));
      this.lastRampStep = { from: this.bpm, to: nextBpm };
      this.bpm = nextBpm;
      this.onBpmChange?.(nextBpm);
    }
    this.onLoopWrap?.(this.loopIteration);
  }

  /**
   * Whether the loop no longer closes where it was announced to. With another document, which may
   * have been brought by the notice itself, the new pass goes on.
   */
  private isWrapUndone(): boolean {
    return this.wrapAnnounced && !this.closesLoop() && this.spans.at(-1)?.doc === this.doc;
  }

  private takeWrapBack(): void {
    this.wrapAnnounced = false;
    this.loopIteration -= 1;
    if (this.lastRampStep && this.bpm === this.lastRampStep.to) {
      this.bpm = this.lastRampStep.from;
      this.onBpmChange?.(this.bpm);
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

  private getHandEvents(hand: Hand, measureIndex: number): ResolvedNoteEvent[] {
    if (hand === 'right') return this.getMeasureBassEvents(measureIndex);
    return this.doc?.measures[measureIndex]?.leftEvents ?? [];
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
    const previous = this.lastPlayedMeasure;
    this.lastPlayedMeasure = measureIndex;
    for (const hand of ['right', 'left'] as const) {
      const alreadyHeld = this.heldIntoMeasure[hand] === measureIndex;
      this.heldIntoMeasure[hand] = null;
      this.scheduleVoice(
        this.getHandEvents(hand, measureIndex).filter((ev) => !isBefore(ev.startBeat)),
        measureStartTime,
        secPerQuarter,
        {
          hand,
          measureIndex,
          alreadyHeld,
          before:
            previous === measureIndex - 1 ? this.getHandEvents(hand, previous).at(-1) : undefined,
        },
      );
    }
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
    const { comp } = this.doc.backing;
    if (comp !== 'none') {
      for (const hit of this.backingEvents.comp) {
        if (hit.measureIndex !== measureIndex || isBefore(hit.beat)) continue;
        const hitTime = measureStartTime + hit.beat * secPerQuarter;
        const durSec = Math.max(0.12, hit.durationBeats * secPerQuarter * 0.95);
        this.instruments?.playComp(comp, {
          midis: hit.notes.map((n) => n.midi),
          time: hitTime,
          durationSec: durSec,
          velocity: hit.velocity,
        });
      }
    }
  }

  /** Brings the recording into the measures that were scheduled before it was ready, or while muted. */
  private joinRecording(): void {
    if (!this.ctx || this.status !== 'playing') return;
    // What was scheduled before a short mute would sound twice
    this.recording.cut();
    const soon = this.ctx.currentTime + 0.05;
    for (const span of this.spans) {
      if (span.isCountIn || span.endTime <= soon) continue;
      const secPerQuarter = 60 / span.effectiveBpm;
      const beat = Math.max(span.fromBeat, (soon - span.startTime) / secPerQuarter);
      this.scheduleRecording(span.measureIndex, span.startTime, secPerQuarter, beat);
    }
  }

  private scheduleRecording(
    measureIndex: number,
    startTime: number,
    secPerQuarter: number,
    fromBeat: number,
  ): void {
    if (!this.doc || this.mixer.muteRecording) return;
    this.recording.schedule(this.doc, { measureIndex, startTime, secPerQuarter, fromBeat });
  }

  /**
   * What the last note of a measure leads to: how long a tie holds it in the next measures, in
   * quarter beats, and the event that comes after it.
   */
  private leadsTo(
    hand: Hand,
    measureIndex: number,
    last: ResolvedNoteEvent,
  ): { heldBeats: number; from: ResolvedNoteEvent; next?: ResolvedNoteEvent } {
    const lastIndex = this.lastMeasureIndex();
    const sound = soundingMidis(last).join();
    let heldBeats = 0;
    let from = last;
    for (let index = measureIndex + 1; index <= lastIndex; index++) {
      const events = this.getHandEvents(hand, index);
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
    across: { hand: Hand; measureIndex: number; alreadyHeld: boolean; before?: ResolvedNoteEvent },
  ): void {
    let skipUntilIdx = -1;
    for (let i = 0; i < events.length; i++) {
      if (i <= skipUntilIdx) continue;
      const ev = events[i];
      const hitTime = measureStartTime + ev.startBeat * secPerQuarter;

      if (ev.kind === 'ghost') {
        this.instruments?.playGhostNote(hitTime, 0.55);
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
      if (!next) {
        const { hand, measureIndex } = across;
        const after = this.leadsTo(hand, measureIndex, last);
        if (after.heldBeats > 0) this.heldIntoMeasure[hand] = measureIndex + 1;
        totalBeats += after.heldBeats;
        ({ from: last, next } = after);
      }
      // Still sounding since the measure before
      if (i === 0 && across.alreadyHeld) continue;

      const isStaccato = ev.techniques.includes('.');
      const durFactor = isStaccato ? 0.45 : 0.92;
      const writtenSec = totalBeats * secPerQuarter;
      let durationSec = Math.max(0.06, writtenSec * durFactor);
      const isLinked = linkInto(i > 0 ? events[i - 1] : across.before, ev) !== null;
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
    if (!this.doc) return;
    const strike = { midis, time, durationSec, velocity };
    this.instruments?.playLead(this.doc.instrumentProfile, strike, slapped);
  }

  private findCurrentSpan(): MeasureSpan | undefined {
    const now = this.heardTime();
    return now === null ? undefined : currentSpan(this.spans, now);
  }

  /**
   * The moment that is being heard, only to show it: what was just played still takes a while to
   * leave the speakers, above all by Bluetooth.
   */
  private heardTime(): number | null {
    return this.ctx && this.ctx.currentTime - (this.ctx.outputLatency || 0);
  }

  /** Where the music is now. */
  public getSnapshot(): PlaybackSnapshot {
    return takeSnapshot({
      status: this.status,
      doc: this.doc,
      loop: this.loop,
      bpm: this.bpm,
      effectiveBpm: this.getEffectiveBpm(),
      timeScale: this.timeScale,
      loopIteration: this.loopIteration,
      soundfontStatus: this.instruments?.status ?? 'idle',
      bassEventsOf: (measureIndex) => this.getMeasureBassEvents(measureIndex),
      idle: {
        measureIndex: this.idleMeasureIndex,
        beat: this.idleBeat,
        isPlaced: this.status === 'paused' || this.cue !== null,
      },
      now: this.heardTime(),
      spans: this.spans,
      nextMeasureIndex: this.upcomingMeasure(),
    });
  }
}
