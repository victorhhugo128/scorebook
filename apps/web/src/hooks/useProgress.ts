import { useMemo } from 'react';
import { progressByStudy, type ProgressLog } from '../progress';
import { usePractice } from './usePractice';

/** Totals of the practice of each study, always up to date. */
export function useProgress(): ProgressLog {
  const { sessions, takes } = usePractice();
  return useMemo(() => progressByStudy(sessions, takes), [sessions, takes]);
}
