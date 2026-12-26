import { typical } from './report';

export interface DelayMeasurement {
  /** Seconds from when a click is sent out to when what is played with it comes back. */
  delay: number;
  /** How much it varied from one click to the other, in seconds. */
  spread: number;
}

/** An attack this long before or after a click may still go with it. */
const EARLIEST_SEC = -0.15;
const LATEST_SEC = 0.45;
/** Attacks that agree with each other are this close. */
const AGREEMENT_SEC = 0.04;
/** Share of the clicks that must have been answered. */
const MIN_ANSWERED = 0.6;
const MAX_SPREAD_SEC = 0.025;

/**
 * Finds the delay that explains most of the attacks, so a note too many or a missed click do no
 * harm. Null when they do not agree on one.
 */
export function measureDelay(
  clicks: readonly number[],
  attacks: readonly number[],
): DelayMeasurement | null {
  const pairs = clicks.flatMap((click, index) =>
    attacks
      .map((attack) => ({ index, delay: attack - click }))
      .filter(({ delay }) => delay >= EARLIEST_SEC && delay <= LATEST_SEC),
  );
  let best: typeof pairs = [];
  for (const { delay } of pairs) {
    const close = pairs.filter((p) => Math.abs(p.delay - delay) <= AGREEMENT_SEC);
    if (close.length > best.length) best = close;
  }
  const answered = new Set(best.map(({ index }) => index)).size;
  if (clicks.length === 0 || answered < clicks.length * MIN_ANSWERED) return null;
  const { value, spread } = typical(best.map(({ delay }) => delay));
  return spread <= MAX_SPREAD_SEC ? { delay: value, spread } : null;
}
