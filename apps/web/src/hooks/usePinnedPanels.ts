import { useEffect, type RefObject } from 'react';

/** Most of the page that can be covered: the music is what matters. */
const MOST_COVERED = 0.5;

/**
 * Keeps the bar of the parts right below the review panel when the page is scrolled, or lets it go
 * when the two would cover too much of the page. The room they take goes to the styles, and to
 * whoever scrolls to a measure, as `--pinned`.
 */
export function usePinnedPanels(pageRef: RefObject<HTMLElement | null>, isOpen: boolean): void {
  useEffect(() => {
    const page = pageRef.current;
    if (!isOpen || !page) return;

    const measure = () => {
      const heightOf = (selector: string) =>
        page.querySelector<HTMLElement>(`:scope > ${selector}`)?.offsetHeight ?? 0;
      const panel = heightOf('.review-panel');
      const bar = heightOf('.parts-bar.is-following');
      const isPinned = bar > 0 && panel + bar <= page.clientHeight * MOST_COVERED;
      const pinned = panel + (isPinned ? bar : 0);
      page.toggleAttribute('data-pins-parts', isPinned);
      page.style.setProperty('--pinned-panel', `${panel}px`);
      page.style.setProperty('--pinned', `${pinned}px`);
      page.style.setProperty('--below-pinned', `${page.clientHeight - pinned}px`);
    };

    const sizes = new ResizeObserver(measure);
    const watch = () => {
      sizes.disconnect();
      sizes.observe(page);
      page
        .querySelectorAll(':scope > .review-panel, :scope > .parts-bar')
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

/** How much of the top of a scrolled page is covered by the panels that follow it. */
export const pinnedHeight = (page: HTMLElement) =>
  parseFloat(page.style.getPropertyValue('--pinned')) || 0;
