import { useCallback, useEffect, useRef, useState } from 'react';
import { readStored, writeStored } from '../storage';

/** State kept in the browser. Updates start from what is stored, so two open tabs do not undo each other. */
export function useStored<T>(key: string, initial: T): [T, (update: (previous: T) => T) => void] {
  const [value, setValue] = useState<T>(() => readStored(key, initial));
  const latestRef = useRef(value);
  latestRef.current = value;

  const change = useCallback(
    (update: (previous: T) => T) => {
      const next = update(readStored(key, latestRef.current));
      latestRef.current = next;
      writeStored(key, next);
      setValue(next);
    },
    [key],
  );

  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key === key) setValue((previous) => readStored(key, previous));
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, [key]);

  return [value, change];
}
