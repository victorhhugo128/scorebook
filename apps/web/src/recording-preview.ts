export const MIN_BPM = 30;
export const MAX_BPM = 280;

export const isValidBpm = (bpm: number) => bpm >= MIN_BPM && bpm <= MAX_BPM;

/** Where the beats of a recording fall. */
export interface BeatGrid {
  bpm: number;
  /** When the first beat of the first measure sounds, in seconds. */
  offset: number;
  beatsPerMeasure: number;
}

export interface Beat {
  /** Counted from the first beat of the first measure, which is zero. */
  index: number;
  time: number;
  accent: boolean;
}

/** All channels as one: a bass may have been recorded on only one side. */
export function mixDown(channels: readonly Float32Array[]): Float32Array {
  if (channels.length === 1) return channels[0];
  return channels[0].map((_, i) => channels.reduce((sum, c) => sum + c[i], 0) / channels.length);
}

/** Loudest sample of each of `count` equal slices of the sound. */
export function peaksOf(samples: Float32Array, count: number): number[] {
  const size = samples.length / count;
  return Array.from({ length: count }, (_, i) => {
    let peak = 0;
    const end = Math.min(samples.length, Math.floor((i + 1) * size));
    for (let k = Math.floor(i * size); k < end; k++) peak = Math.max(peak, Math.abs(samples[k]));
    return peak;
  });
}

/** How loud the loud parts are. A bump or two on the instrument are louder, but do not count. */
export function usualPeak(peaks: readonly number[]): number {
  const loudest = peaks.reduce((a, b) => Math.max(a, b), 0);
  const sounding = peaks.filter((peak) => peak > loudest * 0.01).sort((a, b) => a - b);
  return sounding[Math.floor(sounding.length * 0.95)] ?? 0;
}

/** Recordings are played at this level, whatever the one they were made at. */
const TARGET_PEAK = 0.6;
/** Beyond this, there is more noise than bass to bring up. */
const MAX_BOOST = 40;

/** How much to turn a recording up, or down, given how loud it usually is. */
export const boostFor = (peak: number, target = TARGET_PEAK) =>
  peak > 0 ? Math.min(MAX_BOOST, target / peak) : 1;

/** When the first note begins, in seconds: the first moment with a good part of the loudness. */
export function firstSound(samples: Float32Array, sampleRate: number): number {
  const step = Math.max(1, Math.round(sampleRate / 100));
  const loudness: number[] = [];
  for (let at = 0; at < samples.length; at += step) {
    let sum = 0;
    const end = Math.min(samples.length, at + step);
    for (let i = at; i < end; i++) sum += samples[i] * samples[i];
    loudness.push(Math.sqrt(sum / (end - at)));
  }
  const threshold = usualPeak(loudness) * 0.2;
  if (threshold === 0) return 0;
  // A short click is loud for one slice only
  const index = loudness.findIndex((v, i) => v > threshold && (loudness[i + 2] ?? 0) > threshold);
  return Math.max(0, index) * (step / sampleRate);
}

/** The beats from one moment to another, the last one left out. None come before the first measure. */
export function beatsBetween(grid: BeatGrid, from: number, to: number): Beat[] {
  const { bpm, offset, beatsPerMeasure } = grid;
  const length = 60 / bpm;
  // Rounding must not lose the beat that falls right on `from`
  const first = Math.max(0, Math.ceil((from - offset) / length - 1e-6));
  const beats: Beat[] = [];
  for (let index = first; offset + index * length < to - 1e-6; index++) {
    beats.push({ index, time: offset + index * length, accent: index % beatsPerMeasure === 0 });
  }
  return beats;
}

/** Stretch of a recording that is on the screen, in seconds. */
export interface WaveView {
  from: number;
  length: number;
}

/** The closest look at the wave. */
const MIN_VIEW_SEC = 2;

/** Moves the view to begin at `from`, without passing the ends of the recording. */
export function moveView(view: WaveView, from: number, duration: number): WaveView {
  const inside = Math.max(0, Math.min(duration - view.length, from));
  return inside === view.from ? view : { ...view, from: inside };
}

/** Shows `times` as much of the recording; what is at `share` of the width, from 0 to 1, stays there. */
export function zoomView(view: WaveView, times: number, share: number, duration: number): WaveView {
  const length = Math.min(duration, Math.max(MIN_VIEW_SEC, view.length * times));
  if (length === view.length) return view;
  return moveView({ ...view, length }, view.from + share * (view.length - length), duration);
}

/** Minutes, seconds and tenths, as in "1:04,8". */
export function formatClock(seconds: number): string {
  const tenths = Math.floor(Math.max(0, seconds) * 10 + 1e-6);
  const rest = String(Math.floor(tenths / 10) % 60).padStart(2, '0');
  return `${Math.floor(tenths / 600)}:${rest},${tenths % 10}`;
}
