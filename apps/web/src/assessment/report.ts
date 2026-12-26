import type { Alignment, Judgement, Verdict } from './align';

export interface MeasureResult {
  measureIndex: number;
  notes: number;
  right: number;
  extras: number;
}

/** What a take was like. */
export interface TakeReport {
  /** How many notes the score asked for. */
  notes: number;
  counts: Record<Verdict, number>;
  extras: number;
  /** Share of the notes that were right, from 0 to 1. */
  precision: number;
  /** Usual delay of the notes, in seconds, negative when rushing; null with too few of them. */
  bias: number | null;
  /** How much the delay varies around the usual one, in seconds. */
  spread: number | null;
  /** In the order of the score. */
  measures: MeasureResult[];
  mistakes: Judgement[];
  /** Notes that were plucked instead of coming out of the one before; it does not lower the precision. */
  struck: Judgement[];
}

/** Fewer notes than this say nothing about a tendency. */
const MIN_FOR_BIAS = 5;

export function median(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

/** Usual value and how far from it the others usually are, unmoved by a few absurd ones. */
export function typical(values: readonly number[]): { value: number; spread: number } {
  const value = median(values);
  return { value, spread: median(values.map((v) => Math.abs(v - value))) };
}

export function countVerdicts(judgements: readonly Judgement[]): Record<Verdict, number> {
  const counts = { right: 0, early: 0, late: 0, wrong: 0, partial: 0, missed: 0 };
  for (const { verdict } of judgements) if (verdict) counts[verdict] += 1;
  return counts;
}

export function buildReport({ judgements, extras }: Alignment): TakeReport {
  const judged = judgements.filter((j) => j.verdict !== null);
  const counts = countVerdicts(judged);
  const measures = new Map<number, MeasureResult>();
  for (const { note, verdict } of judged) {
    const result = measures.get(note.measureIndex) ?? {
      measureIndex: note.measureIndex,
      notes: 0,
      right: 0,
      extras: 0,
    };
    result.notes += 1;
    if (verdict === 'right') result.right += 1;
    measures.set(note.measureIndex, result);
  }
  for (const extra of extras) {
    // It belongs to the measure of the last note that should have been played by then
    const after = judged.findIndex(({ note }) => note.time > extra.time);
    const before = judged[after < 0 ? judged.length - 1 : Math.max(0, after - 1)];
    if (before) measures.get(before.note.measureIndex)!.extras += 1;
  }

  const delays = judged.flatMap(({ verdict, delay }) =>
    delay === null || verdict === 'wrong' ? [] : [delay],
  );
  const { value, spread } = typical(delays);
  const enough = delays.length >= MIN_FOR_BIAS;
  return {
    notes: judged.length,
    counts,
    extras: extras.length,
    precision: judged.length === 0 ? 0 : counts.right / judged.length,
    bias: enough ? value : null,
    spread: enough ? spread : null,
    measures: [...measures.values()].sort((a, b) => a.measureIndex - b.measureIndex),
    mistakes: judged.filter((j) => j.verdict !== 'right'),
    struck: judged.filter((j) => j.struck),
  };
}

/** Notes that went wrong in a measure; one too many counts as well. */
export const errorsIn = ({ notes, right, extras }: MeasureResult) => notes - right + extras;

/** Measures with something to improve, the worst first. */
export function weakMeasures({ measures }: TakeReport): MeasureResult[] {
  const share = (m: MeasureResult) => errorsIn(m) / m.notes;
  return measures
    .filter((m) => errorsIn(m) > 0)
    .sort((a, b) => share(b) - share(a) || errorsIn(b) - errorsIn(a));
}

/**
 * Delay that seems to come from the equipment and not from the player: large and the same in
 * every note. Null when there is none.
 */
export function likelyEquipmentDelay({ bias, spread }: TakeReport): number | null {
  if (bias === null || spread === null) return null;
  return Math.abs(bias) >= 0.03 && spread <= Math.abs(bias) / 2 ? bias : null;
}
