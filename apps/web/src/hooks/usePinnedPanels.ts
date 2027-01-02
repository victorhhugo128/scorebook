import { useEffect, type RefObject } from 'react';
import { choosePinned } from '../pinned-panels';

/** On a phone the instrument would leave too little of the score, even where it fits. */
const PHONE = '(max-width: 640px)';

/**
 * Keeps in sight, when the page is scrolled, the bar of the parts, right below the review panel, and
 * the instrument, at the bottom. It lets go of them when they would cover too much of the page. The
 * room they take goes to the styles, and to whoever scrolls to a measure, as `--pinned` and
 * `--docked`.
 */
export function usePinnedPanels(pageRef: RefObject<HTMLElement | null>, isOpen: boolean): void {
  useEffect(() => {
    const page = pageRef.current;
    if (!isOpen || !page) return;

    const measure = () => {
      const heightOf = (selector: string) =>
        page.querySelector<HTMLElement>(`:scope > ${selector}`)?.offsetHeight ?? 0;
      const panel = heightOf('.review-panel');
      const { bar, instrument } = choosePinned(page.clientHeight, {
        panel,
        bar: heightOf('.parts-bar.is-following'),
        instrument: window.matchMedia(PHONE).matches ? 0 : heightOf('.instrument-panel'),
      });
      page.toggleAttribute('data-pins-parts', bar > 0);
      page.toggleAttribute('data-pins-instrument', instrument > 0);
      page.style.setProperty('--pinned-panel', `${panel}px`);
      page.style.setProperty('--pinned', `${panel + bar}px`);
      page.style.setProperty('--docked', `${instrument}px`);
      page.style.setProperty('--below-pinned', `${page.clientHeight - panel - bar}px`);
    };

    const sizes = new ResizeObserver(measure);
    const watch = () => {
      sizes.disconnect();
      sizes.observe(page);
      page
        .querySelectorAll(':scope > :is(.review-panel, .parts-bar, .instrument-panel)')
        .forEach((el) => sizes.observe(el));
      measure();
    };
    // The panels come and go, and the bar only follows when it has something to show
    const children = new MutationObserver(watch);
    children.observe(page, { childList: true });
    watch();
    return () => {
      sizes.disconnect();
      children.disconnect();
    };
  }, [pageRef, isOpen]);
}

/** How much of a scrolled page is covered by the panels that follow it. */
export function pinnedHeights(page: HTMLElement): { top: number; bottom: number } {
  const read = (name: string) => parseFloat(page.style.getPropertyValue(name)) || 0;
  return { top: read('--pinned'), bottom: read('--docked') };
}
