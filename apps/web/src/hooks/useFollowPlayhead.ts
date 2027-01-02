import { useEffect, useRef, type RefObject } from 'react';
import type { PlaybackStore } from '../playback-store';
import { pinnedHeights } from './usePinnedPanels';
import { usePlaybackValue } from './usePlaybackValue';
import { findUpcomingLine, followScrollTop, type Extent } from '../score-follow';

function findScroller(element: HTMLElement): HTMLElement | null {
  for (let el = element.parentElement; el; el = el.parentElement) {
    if (/auto|scroll/.test(getComputedStyle(el).overflowY)) return el;
  }
  return null;
}

/**
 * Scrolls the page to the line being played and, during its last measure, already brings the one
 * that comes next into view. Measures are the elements inside `sectionRef` marked with `data-measure`, in order.
 */
export function useFollowPlayhead(
  sectionRef: RefObject<HTMLElement | null>,
  playback: PlaybackStore,
  loop: { enabled: boolean; start: number; end: number },
): void {
  const isPlaying = usePlaybackValue(playback, (now) => now.status === 'playing');
  const measureIndex = usePlaybackValue(playback, (now) => now.currentMeasureIndex);
  /** Lines last brought into view, so scrolling by hand is respected until they change. */
  const followedRef = useRef<string | null>(null);

  useEffect(() => {
    if (!isPlaying) {
      followedRef.current = null;
      return;
    }
    const section = sectionRef.current;
    const scroller = section && findScroller(section);
    if (!scroller) return;

    const origin = scroller.getBoundingClientRect().top - scroller.scrollTop;
    const extents = Array.from(section.querySelectorAll('[data-measure]'), (el): Extent => {
      const { top, bottom } = el.getBoundingClientRect();
      return { top: top - origin, bottom: bottom - origin };
    });
    const current = extents[measureIndex];
    if (!current) return;

    const tops = extents.map((e) => e.top);
    const line = tops.findIndex((top) => Math.abs(top - current.top) <= 2);
    const next = findUpcomingLine(tops, measureIndex, loop);
    const followed = `${line},${next}`;
    if (followed === followedRef.current) return;
    followedRef.current = followed;

    const pinned = pinnedHeights(scroller);
    const top = followScrollTop(
      {
        top: scroller.scrollTop + pinned.top,
        height: scroller.clientHeight - pinned.top - pinned.bottom,
      },
      current,
      next === null ? null : extents[next],
    );
    if (top === null) return;
    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    scroller.scrollTo({ top: Math.max(0, top - pinned.top), behavior: reduceMotion ? 'auto' : 'smooth' });
    // Follows the music, not every change of the loop
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isPlaying, measureIndex]);
}
