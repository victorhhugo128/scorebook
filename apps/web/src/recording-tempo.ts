export interface Attack {
  /** In seconds since the start of the recording. */
  time: number;
  /** How suddenly the sound grew, in decibels. */
  strength: number;
}

/** A few minutes are enough, and longer ones would only take longer. */
const LONGEST_SEC = 180;
const FRAMES_PER_SEC = 200;
/** Sound this far below the loud moments is noise. */
const RANGE_DB = 40;
/** Share of the frames that may be louder than those: a bump on the instrument is not a note. */
const LOUDER_SHARE = 0.01;
const MIN_RISE_DB = 6;
/** Rises above this say nothing more about where the beat is. */
const MAX_RISE_DB = 20;
const MIN_GAP_SEC = 0.06;

/** When the notes are plucked: a string is bright for an instant, and then only rings. */
export function findAttacks(samples: Float32Array, sampleRate: number): Attack[] {
  const size = sampleRate / FRAMES_PER_SEC;
  const frames = Math.floor(Math.min(samples.length, LONGEST_SEC * sampleRate) / size);
  const levels = new Float32Array(frames);
  for (let f = 0; f < frames; f++) {
    const begin = Math.max(1, Math.floor(f * size));
    const end = Math.floor((f + 1) * size);
    let sum = 0;
    // The difference between neighbors leaves the low sound of the string out
    for (let i = begin; i < end; i++) sum += (samples[i] - samples[i - 1]) ** 2;
    levels[f] = 10 * Math.log10(sum / size + 1e-12);
  }
  if (frames === 0) return [];
  const loud = levels.slice().sort()[Math.floor(frames * (1 - LOUDER_SHARE))];
  const floor = loud - RANGE_DB;
  const level = (f: number) => Math.max(floor, levels[Math.max(0, f)] ?? floor);
  // Two frames against the four before them, so a cycle of a low string is not an attack
  const rise = (f: number) =>
    Math.max(level(f), level(f + 1)) -
    Math.max(level(f - 1), level(f - 2), level(f - 3), level(f - 4));

  const attacks: Attack[] = [];
  for (let f = 0; f < frames; f++) {
    const strength = Math.min(MAX_RISE_DB, rise(f));
    if (strength < MIN_RISE_DB) continue;
    const time = f / FRAMES_PER_SEC;
    const last = attacks[attacks.length - 1];
    if (!last || time - last.time >= MIN_GAP_SEC) attacks.push({ time, strength });
    else if (strength > last.strength) attacks[attacks.length - 1] = { time, strength };
  }
  return attacks;
}

const MIN_BPM = 50;
const MAX_BPM = 210;
/** Most songs are around here; it only settles between a tempo and its half or double. */
const USUAL_BPM = 110;
/** Quarters, eighths and sixteenths. */
const DIVISIONS = [1, 2, 4];
const MIN_ATTACKS = 16;
const MIN_SPAN_SEC = 8;
/** A whole number must fit this well, next to the exact tempo, to be what the metronome was set to. */
const WHOLE_SHARE = 0.9;
/** The second best tempo must fit clearly worse than the best one. */
const MAX_RIVAL = 0.85;

/**
 * The BPM, in quarters, whose beats, eighths and sixteenths fall on the attacks; null when none is
 * clearly the best. It may be half or double of what the player had in mind: the notes alone do
 * not always tell.
 */
export function detectTempo(attacks: readonly Attack[]): number | null {
  if (attacks.length < MIN_ATTACKS) return null;
  const span = attacks[attacks.length - 1].time - attacks[0].time;
  if (span < MIN_SPAN_SEC) return null;
  const total = attacks.reduce((sum, a) => sum + a.strength, 0);

  /** From 0 to 1, how much the attacks agree about where a grid of this many lines per second is. */
  const agreement = (linesPerSec: number) => {
    let x = 0;
    let y = 0;
    for (const { time, strength } of attacks) {
      const angle = 2 * Math.PI * linesPerSec * time;
      x += strength * Math.cos(angle);
      y += strength * Math.sin(angle);
    }
    return Math.hypot(x, y) / total;
  };
  const fit = (bpm: number) => {
    const octaves = Math.log2(bpm / USUAL_BPM) / 0.9;
    const sum = DIVISIONS.reduce((all, division) => all + agreement((division * bpm) / 60), 0);
    return sum * Math.exp(-0.5 * octaves * octaves);
  };

  const step = Math.min(0.1, 6 / span);
  const found: Array<{ bpm: number; fit: number }> = [];
  for (let bpm = MIN_BPM; bpm <= MAX_BPM; bpm += step) found.push({ bpm, fit: fit(bpm) });
  const best = found.reduce((a, b) => (b.fit > a.fit ? b : a));
  // Half and double are the same beat, counted in another way
  const isSameBeat = (bpm: number) =>
    [0.5, 1, 2].some((times) => Math.abs(bpm / (best.bpm * times) - 1) < 0.03);
  const rival = Math.max(...found.filter(({ bpm }) => !isSameBeat(bpm)).map((f) => f.fit));
  if (rival > best.fit * MAX_RIVAL) return null;

  let exact = best;
  for (let bpm = best.bpm - step; bpm <= best.bpm + step; bpm += step / 10) {
    const here = { bpm, fit: fit(bpm) };
    if (here.fit > exact.fit) exact = here;
  }
  // Metronomes are set to whole numbers, but other tracks are not always: a tenth of a BPM adds up
  // to a whole sixteenth in a few minutes
  const whole = Math.round(exact.bpm);
  const isWhole = Math.abs(exact.bpm - whole) < 0.3 && fit(whole) > exact.fit * WHOLE_SHARE;
  return isWhole ? whole : Math.round(exact.bpm * 100) / 100;
}
