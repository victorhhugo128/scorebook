/** A note for the pretend bass player of the tests. */
export interface SimulatedNote {
  time: number;
  /** Null for a dead note. */
  midi: number | null;
  /** When the hand damps the string, unless the next note comes first. */
  end?: number;
  /** From 0 to 1. */
  velocity?: number;
  /** Other strings struck together with it. */
  others?: number[];
  /** Hammered, pulled or slid out of the note before, whose string goes on sounding. */
  link?: 'legato' | 'slide';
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
/** How long the hand takes to go over each fret in a slide. */
const FRET_SEC = 0.03;
/** The finger that hammers a string also clicks, but much less than one that plucks it. */
const HAMMER_CLICK = 0.12;

const frequencyOf = (midi: number) => 440 * 2 ** ((midi - 69) / 12);

/** Plays a line on a plucked string model (Karplus-Strong), one note damping the one before. */
export function simulateBass(
  notes: readonly SimulatedNote[],
  sampleRate: number,
  seconds: number,
  { hiss = 0.0005 }: { hiss?: number } = {},
): Float32Array {
  const output = new Float32Array(Math.ceil(seconds * sampleRate));
  const noise = createNoise(7);
  notes.forEach(({ time, midi, velocity = 0.8, others = [], link }, index) => {
    // It sounds as a part of the note it comes from
    if (link) return;
    const start = Math.round(time * sampleRate);
    let last = index;
    while (notes[last + 1]?.link) last += 1;
    const linked = notes.slice(index + 1, last + 1);
    const next = notes[last + 1]?.time ?? Infinity;
    const { end } = notes[last];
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
    [midi, ...others].forEach((struck, voice) => {
      const pitches = linked.map((note) => (voice === 0 ? note.midi : note.others?.[voice - 1]) ?? struck);
      /** The pitch at a sample: a hammered note is there at once, and a slide goes fret by fret. */
      const pitchAt = (sample: number): number => {
        let pitch = struck;
        linked.forEach((note, i) => {
          const left = (note.time - start / sampleRate) * sampleRate - sample;
          const frets = pitches[i] - pitch;
          if (left <= 0) pitch = pitches[i];
          else if (note.link === 'slide') {
            const passed = Math.abs(frets) - Math.ceil(left / (FRET_SEC * sampleRate));
            pitch += Math.sign(frets) * Math.max(0, passed);
          }
        });
        return pitch;
      };
      // The filter in the loop delays the sound by half a sample
      const delayOf = (pitch: number) => sampleRate / frequencyOf(pitch) - 0.5;
      let pitch = struck;
      let delay = delayOf(pitch);
      const wave = new Float64Array(Math.max(0, stop + fade - start) + Math.ceil(delay) + 1);
      const excited = Math.floor(delay) + 1;
      let last = 0;
      let mean = 0;
      for (let i = 0; i < excited; i++) {
        // A finger is softer than a pick
        last = 0.75 * last + 0.25 * noise();
        wave[i] = last * 2.4;
        mean += wave[i] / excited;
      }
      let previous = 0;
      let hammer = -Infinity;
      for (let i = 0; start + i < stop + fade && start + i < output.length; i++) {
        if (linked.length > 0 && pitchAt(i) !== pitch) {
          pitch = pitchAt(i);
          delay = delayOf(pitch);
          hammer = i;
        }
        if (i >= excited) {
          const size = Math.floor(delay);
          const fraction = delay - size;
          // Right after going down, the string has not been that long for a whole period yet
          const back = (samples: number) => wave[Math.max(0, i - samples)];
          const delayed = back(size) * (1 - fraction) + back(size + 1) * fraction - mean;
          wave[i] = mean + 0.99 * (0.5 * delayed + 0.5 * previous);
          previous = delayed;
        }
        // The finger leaving the string clicks, about as loud as in a real recording
        const decay = 0.003 * sampleRate;
        const click = 1.5 * noise() * (Math.exp(-i / decay) + HAMMER_CLICK * Math.exp(-(i - hammer) / decay));
        const gain = start + i < stop ? 1 : 1 - (start + i - stop) / fade;
        output[start + i] += 0.4 * (wave[i] - mean + click) * velocity * gain;
      }
    });
  });
  for (let i = 0; i < output.length; i++) output[i] += noise() * hiss;
  return output;
}
