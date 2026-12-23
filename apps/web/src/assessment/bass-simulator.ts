/** A note for the pretend bass player of the tests. */
export interface SimulatedNote {
  time: number;
  /** Null for a dead note. */
  midi: number | null;
  /** When the hand damps the string, unless the next note comes first. */
  end?: number;
  /** From 0 to 1. */
  velocity?: number;
}

/** Same noise every time, so the tests never change their mind. */
function createNoise(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 2 ** 31 - 1;
  };
}

/** A finger lands on the string, and silences it, this long before plucking it. */
const TOUCH_SEC = 0.025;

/** Plays a line on a plucked string model (Karplus-Strong), one note damping the one before. */
export function simulateBass(
  notes: readonly SimulatedNote[],
  sampleRate: number,
  seconds: number,
  { hiss = 0.0005 }: { hiss?: number } = {},
): Float32Array {
  const output = new Float32Array(Math.ceil(seconds * sampleRate));
  const noise = createNoise(7);
  notes.forEach(({ time, midi, end, velocity = 0.8 }, index) => {
    const start = Math.round(time * sampleRate);
    const next = notes[index + 1]?.time ?? Infinity;
    const stop = Math.min(
      output.length,
      Math.round(Math.min(end ?? Infinity, next - TOUCH_SEC) * sampleRate),
    );
    const fade = Math.round(0.012 * sampleRate);
    if (midi === null) {
      for (let i = 0; i < 0.05 * sampleRate && start + i < output.length; i++) {
        output[start + i] += noise() * velocity * 0.6 * Math.exp(-i / (0.012 * sampleRate));
      }
      return;
    }
    const period = sampleRate / (440 * 2 ** ((midi - 69) / 12));
    // The filter in the loop delays the sound by half a sample
    const size = Math.floor(period - 0.5);
    const fraction = period - 0.5 - size;
    const string = new Float64Array(size + 1);
    let last = 0;
    for (let i = 0; i < string.length; i++) {
      // A finger is softer than a pick
      last = 0.75 * last + 0.25 * noise();
      string[i] = last * 2.4;
    }
    const mean = string.reduce((sum, v) => sum + v, 0) / string.length;
    let at = 0;
    let previous = 0;
    for (let i = start; i < stop + fade && i < output.length; i++) {
      const following = (at + 1) % string.length;
      // The finger leaving the string clicks, about as loud as in a real recording
      const click = 1.5 * noise() * Math.exp(-(i - start) / (0.003 * sampleRate));
      const gain = i < stop ? 1 : 1 - (i - stop) / fade;
      output[i] += 0.4 * (string[at] - mean + click) * velocity * gain;
      const delayed = string[following] * (1 - fraction) + string[at] * fraction - mean;
      string[at] = mean + 0.99 * (0.5 * delayed + 0.5 * previous);
      previous = delayed;
      at = following;
    }
  });
  for (let i = 0; i < output.length; i++) output[i] += noise() * hiss;
  return output;
}
