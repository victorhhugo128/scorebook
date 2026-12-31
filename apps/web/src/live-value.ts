import { useSyncExternalStore } from 'react';

/** A value that changes many times a second, for only the component that shows it to be drawn again. */
export interface LiveValue<T> {
  get: () => T;
  set: (next: T) => void;
  subscribe: (listener: () => void) => () => void;
}

export function createLiveValue<T>(initial: T): LiveValue<T> {
  let value = initial;
  const listeners = new Set<() => void>();
  return {
    get: () => value,
    set: (next) => {
      value = next;
      listeners.forEach((listener) => listener());
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

export const useLiveValue = <T>({ subscribe, get }: LiveValue<T>): T =>
  useSyncExternalStore(subscribe, get);
