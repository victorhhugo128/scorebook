import type { LoopConfig } from './audio/AudioEngine';

/**
 * Loop after a click on a measure. The first click picks one measure and the second, the other end
 * of the range; clicking the only one picked goes back to the whole piece. It all comes from the
 * loop itself, so a range left half done can still be completed after the page is reloaded.
 */
export function loopAfterClick(
  loop: LoopConfig,
  measure: number,
  measureCount: number,
  extend = false,
): LoopConfig {
  const range = (startMeasure: number, endMeasure: number): LoopConfig => ({
    enabled: true,
    startMeasure,
    endMeasure,
  });
  const last = Math.max(0, measureCount - 1);
  const { startMeasure: start, endMeasure: end } = loop;
  const isPartial = loop.enabled && (start > 0 || end < last);

  if (isPartial && start === end) {
    if (measure === start && !extend) return range(0, last);
    return range(Math.min(start, measure), Math.max(start, measure));
  }
  if (isPartial && extend) {
    return measure < start ? range(measure, end) : range(start, measure);
  }
  return range(measure, measure);
}
