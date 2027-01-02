/** Most of the page that can be covered: the music is what matters. */
const MOST_COVERED = 0.6;
/** Of the page, in pixels: about a line of the score. */
const LEAST_FREE = 240;

/** Heights of what can stay in sight while the page is scrolled; 0 for what is not there. */
export interface PinnedHeights {
  /** The review or the assessment, which always stays. */
  panel: number;
  /** The bar of the parts. */
  bar: number;
  instrument: number;
}

/** What stays in sight in a page this high: the instrument comes before the bar of the parts. */
export function choosePinned(
  pageHeight: number,
  { panel, bar, instrument }: PinnedHeights,
): Pick<PinnedHeights, 'bar' | 'instrument'> {
  const most = Math.min(pageHeight * MOST_COVERED, pageHeight - LEAST_FREE);
  const keptInstrument = panel + instrument <= most ? instrument : 0;
  return {
    instrument: keptInstrument,
    bar: panel + keptInstrument + bar <= most ? bar : 0,
  };
}
