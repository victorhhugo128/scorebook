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

/** Times of the clicks from the first beat on, in seconds since the start of the recording. */
export function clickTimes(
  bpm: number,
  offset: number,
  beatsPerMeasure: number,
  seconds: number,
): Array<{ time: number; accent: boolean }> {
  const beat = 60 / bpm;
  const count = Math.max(0, Math.floor((seconds - offset) / beat) + 1);
  return Array.from({ length: count }, (_, i) => ({
    time: offset + i * beat,
    accent: i % beatsPerMeasure === 0,
  }));
}
