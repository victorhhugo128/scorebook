import { useEffect, useRef } from 'react';
import { runShortcut, type ShortcutTargets } from '../player-shortcuts';

/**
 * Hears the keys of the player, listed in `player-shortcuts.ts`, for the page that calls it: one with
 * a player. The listener stays the same between renders, and reads what the last one left for it.
 */
export function usePlayerShortcuts(targets: ShortcutTargets): void {
  const latestRef = useRef(targets);
  latestRef.current = targets;

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => runShortcut(e, latestRef.current);
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);
}
