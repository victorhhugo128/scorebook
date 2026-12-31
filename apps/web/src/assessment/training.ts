import { weakMeasures, type TakeReport } from './report';

/** Measures practiced together, both ends included. */
export interface Segment {
  start: number;
  end: number;
}

/** A practice of the measures that went wrong, slow at first. */
export interface Training {
  segments: Segment[];
  /** Segment being practiced; past the last one, the training is over. */
  current: number;
  bpm: number;
  /** Tempo to reach, the one of the take. */
  targetBpm: number;
  slowestBpm: number;
  stepBpm: number;
}

export type TrainingStep = 'faster' | 'again' | 'slower' | 'next' | 'finished';

/** Share of right notes that earns a faster tempo. */
export const PASS_PRECISION = 0.9;
/** Below this, the tempo is too fast for now. */
const TOO_HARD_PRECISION = 0.6;
const START_PACE = 0.7;
const SLOWEST_PACE = 0.5;
/** The player does not go slower than this, in BPM. */
const SLOWEST_BPM = 25;
/** Good passes it takes to go from the first tempo to the one of the take. */
const STEPS = 4;
/** More than this at once would not fit in one sitting. */
const MAX_WEAK_MEASURES = 8;
const MAX_SEGMENT = 4;

const slowed = (bpm: number, pace: number) => Math.max(SLOWEST_BPM, Math.round(bpm * pace));

/** Null when there is nothing to improve. */
export function planTraining(report: TakeReport, bpm: number): Training | null {
  const worst = weakMeasures(report).slice(0, MAX_WEAK_MEASURES);
  if (worst.length === 0) return null;
  const rank = new Map(worst.map((m, i) => [m.measureIndex, i]));

  const segments: Segment[] = [];
  for (const index of [...rank.keys()].sort((a, b) => a - b)) {
    const last = segments[segments.length - 1];
    // A single good measure in between is a chance to practice the change
    if (last && index - last.end <= 2 && index - last.start < MAX_SEGMENT) last.end = index;
    else segments.push({ start: index, end: index });
  }
  const rankOf = ({ start, end }: Segment) =>
    Math.min(...[...rank].filter(([index]) => index >= start && index <= end).map(([, r]) => r));
  segments.sort((a, b) => rankOf(a) - rankOf(b));

  const start = slowed(bpm, START_PACE);
  return {
    segments,
    current: 0,
    bpm: start,
    targetBpm: bpm,
    slowestBpm: slowed(bpm, SLOWEST_PACE),
    stepBpm: Math.max(1, Math.ceil((bpm - start) / STEPS)),
  };
}

/** What to do after playing the segment once: the tempo only rises when it went well. */
export function afterPass(
  training: Training,
  precision: number,
): { training: Training; step: TrainingStep } {
  const { segments, current, bpm, targetBpm, slowestBpm, stepBpm } = training;
  if (precision < TOO_HARD_PRECISION && bpm > slowestBpm) {
    return {
      training: { ...training, bpm: Math.max(slowestBpm, bpm - stepBpm) },
      step: 'slower',
    };
  }
  if (precision < PASS_PRECISION) return { training, step: 'again' };
  if (bpm < targetBpm) {
    return { training: { ...training, bpm: Math.min(targetBpm, bpm + stepBpm) }, step: 'faster' };
  }
  const isLast = current >= segments.length - 1;
  return {
    training: {
      ...training,
      current: current + 1,
      bpm: slowed(targetBpm, START_PACE),
    },
    step: isLast ? 'finished' : 'next',
  };
}
