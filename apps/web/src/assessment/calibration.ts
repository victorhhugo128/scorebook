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

/** Measured or chosen delays, in seconds, by `delayKey`. */
export type Delays = Readonly<Record<string, number>>;

/** Headphones, speakers and Bluetooth take different times to sound with the same input. */
export const delayKey = (input: string, output: string): string =>
  output ? `${input}|${output}` : input;

/** Whether there is a delay for the input, through any output. */
export const hasDelay = (delays: Delays, input: string): boolean =>
  Object.keys(delays).some((key) => key === input || key.startsWith(`${input}|`));

/**
 * Older versions kept the delays of the default input under its id alone, whichever input it was.
 * They pass to the one that is the default now, most likely the same, so that nobody has to measure
 * again for nothing. This happens only once: the next one to be the default is measured.
 */
export function adoptDelays(delays: Delays, deviceId: string, input: string): Delays {
  if (input === deviceId || !hasDelay(delays, deviceId)) return delays;
  const entries = Object.entries(delays);
  const isOld = ([key]: [string, number]) => key === deviceId || key.startsWith(`${deviceId}|`);
  return Object.fromEntries([
    ...entries.filter(isOld).map(([key, delay]) => [input + key.slice(deviceId.length), delay]),
    ...entries.filter((entry) => !isOld(entry)),
  ]);
}
