import type { PracticeData } from './practice-data';
import type { StudyEntry } from './types/studies';

export interface StudyProgress {
  /** Time spent playing the study. */
  seconds: number;
  /** When it was last played, in epoch milliseconds. */
  lastAt: number;
  /** Fastest tempo held for a few measures. */
  maxBpm?: number;
}

/** Progress by study id. */
export type ProgressLog = Readonly<Record<string, StudyProgress>>;

/** How many measures in a row a tempo must last to count as reached. */
const SUSTAINED_MEASURES = 4;

/** Totals of each study, over all of its sessions. */
export function progressByStudy(sessions: PracticeData['sessions']): ProgressLog {
  const log: Record<string, StudyProgress> = {};
  for (const { studyId, seconds, endedAt, maxBpm = 0 } of Object.values(sessions)) {
    const total = log[studyId] ?? { seconds: 0, lastAt: 0 };
    const fastest = Math.max(total.maxBpm ?? 0, maxBpm);
    log[studyId] = {
      seconds: total.seconds + seconds,
      lastAt: Math.max(total.lastAt, endedAt),
      ...(fastest > 0 ? { maxBpm: fastest } : {}),
    };
  }
  return log;
}

/**
 * Tempo held through the latest measures, or null while there are too few of them. Taking the
 * slowest one credits a tempo ramp, but not a slider that was only dragged past a high number.
 */
export function sustainedBpm(measureBpms: readonly number[], measureCount: number): number | null {
  const needed = Math.min(SUSTAINED_MEASURES, Math.max(1, measureCount));
  if (measureBpms.length < needed) return null;
  return Math.min(...measureBpms.slice(-needed));
}

/** Most recently practiced first; the ones never practiced keep their order at the end. */
export function sortByRecent(studies: readonly StudyEntry[], log: ProgressLog): StudyEntry[] {
  return [...studies].sort((a, b) => (log[b.id]?.lastAt ?? 0) - (log[a.id]?.lastAt ?? 0));
}

export function formatPracticeTime(seconds: number): string {
  const minutes = Math.floor(seconds / 60);
  if (minutes < 1) return 'menos de 1 min';
  if (minutes < 60) return `${minutes} min`;
  const rest = minutes % 60;
  return `${Math.floor(minutes / 60)} h${rest > 0 ? ` ${rest} min` : ''}`;
}

export function formatLastPracticed(lastAt: number, now: number): string {
  const startOfDay = (time: number) => new Date(time).setHours(0, 0, 0, 0);
  // Rounded because a day may have 23 or 25 hours
  const days = Math.round((startOfDay(now) - startOfDay(lastAt)) / 86_400_000);
  if (days <= 0) return 'hoje';
  if (days === 1) return 'ontem';
  if (days <= 30) return `há ${days} dias`;
  return `em ${new Date(lastAt).toLocaleDateString('pt-BR')}`;
}

/** "Praticado hoje · 25 min · até 96 BPM" */
export function progressSummary({ seconds, lastAt, maxBpm }: StudyProgress, now: number): string {
  return [
    `Praticado ${formatLastPracticed(lastAt, now)}`,
    formatPracticeTime(seconds),
    ...(maxBpm ? [`até ${maxBpm} BPM`] : []),
  ].join(' · ');
}
