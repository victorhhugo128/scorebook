import { useEffect, useRef } from 'react';
import { runShortcut, type ShortcutTargets } from '../player-shortcuts';

/**
 * Hears the keys of the player, listed in `player-shortcuts.ts`. The listener stays the same while
 * the page changes, and reads what the last render left for it. Null when there is no player.
 */
export function usePlayerShortcuts(targets: ShortcutTargets | null): void {
  const latestRef = useRef(targets);
  latestRef.current = targets;

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (latestRef.current) runShortcut(e, latestRef.current);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);
}
