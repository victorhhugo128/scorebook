import { recordedMeasure, type EpartDocument } from '@epart/core';
import { boostFor, peaksOf, usualPeak } from '../recording-preview';
import { replaceVoiceBus } from './DrumSynth';
import { stretch } from './time-stretch';

/** A real bass is brighter than the one that plays the tab, and covers it at the same level. */
const RECORDING_PEAK = 0.3;
const RECORDING_SAMPLE_RATE = 44100;
const FADE_SEC = 0.006;

/** A measure to play, on the clock of the audio context. */
export interface RecordedSlice {
  measureIndex: number;
  startTime: number;
  secPerQuarter: number;
  /** Where in the measure to begin. */
  fromBeat: number;
}

/** The player's own recording of a song, cut in measures that sound under the ones of the tab. */
export class RecordingTrack {
  /** The boost brings any recording to a level where the tab is still heard. */
  private loaded: { file: string; buffer: AudioBuffer; boost: number } | null = null;
  /** The file that was asked for last, unless it could not be fetched. */
  private requested: string | null = null;
  private ctx: AudioContext | null = null;
  private output: GainNode | null = null;
  /** Replaced to cut what is scheduled. */
  private voices: GainNode | null = null;

  /** `onReady` runs when a recording arrives, which may be in the middle of the music. */
  constructor(private readonly onReady: () => void) {}

  get boost(): number {
    return this.loaded?.boost ?? 1;
  }

  /**
   * Fetches the recording as soon as its song is opened, since a long one takes a while to be
   * ready; without it, the rest plays as usual.
   */
  async load(file: string | undefined): Promise<void> {
    if (!file || this.requested === file) return;
    this.requested = file;
    this.loaded = null;
    try {
      const res = await fetch(`/api/recordings/${encodeURIComponent(file)}`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      // Unlike the context that plays, this one may exist before the player touches the page
      const decoder = new window.OfflineAudioContext(1, 1, RECORDING_SAMPLE_RATE);
      const buffer = await decoder.decodeAudioData(await res.arrayBuffer());
      if (this.requested !== file) return;
      const slices = Math.max(1, Math.ceil((buffer.length / buffer.sampleRate) * 200));
      const channels = Array.from({ length: buffer.numberOfChannels }, (_, i) =>
        usualPeak(peaksOf(buffer.getChannelData(i), slices)),
      );
      this.loaded = { file, buffer, boost: boostFor(Math.max(...channels), RECORDING_PEAK) };
      this.onReady();
    } catch {
      // Tried again the next time the song is played
      if (this.requested === file) this.requested = null;
    }
  }

  /** Gives it a way out, which only exists after the player touches the page. */
  connect(ctx: AudioContext, output: GainNode): void {
    this.ctx = ctx;
    this.output = output;
    this.voices = replaceVoiceBus(ctx, null, output);
  }

  /** Silences what is scheduled; what comes next goes through a new bus. */
  cut(): void {
    if (this.ctx && this.output) {
      this.voices = replaceVoiceBus(this.ctx, this.voices, this.output);
    }
  }

  /** Schedules the part of the recording that belongs to a measure, at the tempo of the moment. */
  schedule(doc: EpartDocument, { measureIndex, startTime, secPerQuarter, fromBeat }: RecordedSlice): void {
    const { ctx, voices } = this;
    const info = doc.recording;
    if (!ctx || !voices || !info || this.loaded?.file !== info.file) return;

    const { buffer } = this.loaded;
    const { quarterBeats } = doc.time;
    const quarters = quarterBeats - fromBeat;
    const time = startTime + fromBeat * secPerQuarter;
    const originalSec = (quarters * 60) / info.bpm;
    const start = info.offset + ((recordedMeasure(info, measureIndex) * quarterBeats + fromBeat) * 60) / info.bpm;
    const sec = quarters * secPerQuarter;
    const first = Math.round(start * buffer.sampleRate);
    if (first >= buffer.length) return;

    // Neighbouring slices overlap for an instant, so no click is heard between them
    const pace = originalSec / sec;
    const last = Math.min(buffer.length, first + Math.round((sec + FADE_SEC) * pace * buffer.sampleRate));
    const length = Math.round((last - first) / pace);
    if (length < 1) return;
    const slice = ctx.createBuffer(buffer.numberOfChannels, length, buffer.sampleRate);
    for (let channel = 0; channel < buffer.numberOfChannels; channel++) {
      const samples = buffer.getChannelData(channel).subarray(first, last);
      slice
        .getChannelData(channel)
        .set(Math.abs(pace - 1) < 1e-3 ? samples.subarray(0, length) : stretch(samples, length, buffer.sampleRate));
    }

    const source = ctx.createBufferSource();
    source.buffer = slice;
    const envelope = ctx.createGain();
    envelope.gain.setValueAtTime(0, time);
    envelope.gain.linearRampToValueAtTime(1, time + FADE_SEC);
    envelope.gain.setValueAtTime(1, time + sec);
    envelope.gain.linearRampToValueAtTime(0, time + sec + FADE_SEC);
    source.connect(envelope);
    envelope.connect(voices);
    source.start(time);
  }
}
