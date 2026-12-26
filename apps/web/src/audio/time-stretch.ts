/** Length of the pieces the sound is cut into, long enough for the lowest string of a bass. */
const FRAME_SEC = 0.09;
const SEARCH_SEC = 0.018;
/** Samples skipped when comparing pieces: a bass has little above this. */
const COARSE = 8;

/**
 * Makes a sound last longer or shorter without changing its pitch (WSOLA): overlapping pieces are
 * laid at the new pace, each taken from where it best continues the one before.
 */
export function stretch(input: Float32Array, outputLength: number, sampleRate: number): Float32Array {
  const output = new Float32Array(outputLength);
  const hop = Math.round((FRAME_SEC * sampleRate) / 2);
  const frame = hop * 2;
  const search = Math.round(SEARCH_SEC * sampleRate);
  if (input.length < frame + 2 * search || outputLength < frame) {
    output.set(input.subarray(0, outputLength));
    return output;
  }

  const pace = input.length / outputLength;
  const lastStart = input.length - frame;
  let source = 0;
  for (let at = 0; at < outputLength; at += hop) {
    if (at > 0) {
      const natural = source + hop;
      const target = Math.round(at * pace);
      let best = -Infinity;
      const from = Math.max(0, Math.min(lastStart, target - search));
      const to = Math.max(from, Math.min(lastStart, target + search));
      for (let candidate = from; candidate <= to; candidate += 2) {
        let likeness = 0;
        for (let i = 0; i < hop && natural + i < input.length; i += COARSE) {
          likeness += input[natural + i] * input[candidate + i];
        }
        if (likeness > best) {
          best = likeness;
          source = candidate;
        }
      }
    }
    for (let i = 0; i < frame && at + i < outputLength; i++) {
      // The first half of the first piece has nothing to fade in over
      const gain = at === 0 && i < hop ? 1 : 0.5 - 0.5 * Math.cos((Math.PI * i) / hop);
      output[at + i] += input[source + i] * gain;
    }
  }
  return output;
}
