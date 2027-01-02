import type { EarRounds } from './ear/ear-data';
import type { PracticeData, PracticeSession, PracticeTake } from './practice-data';
import type { StudyEntry } from './types/studies';

export interface StudyProgress {
  /** Time spent playing the study. */
  seconds: number;
  /** When it was last played, in epoch milliseconds. */
  lastAt: number;
  /** Fastest tempo held for a few measures. */
  maxBpm?: number;
  /** Share of right notes on the last day it was assessed, from 0 to 1. */
  precision?: number;
}

/** Progress by study id. */
export type ProgressLog = Readonly<Record<string, StudyProgress>>;

/** How many measures in a row a tempo must last to count as reached. */
const SUSTAINED_MEASURES = 4;

/** Totals of each study, over all of its sessions and assessed takes. */
export function progressByStudy(
  sessions: PracticeData['sessions'],
  takes: PracticeData['takes'] = {},
): ProgressLog {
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
  for (const [studyId, points] of Object.entries(precisionHistory(takes))) {
    if (log[studyId]) log[studyId].precision = points[points.length - 1].precision;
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

export function startOfDay(time: number): number {
  return new Date(time).setHours(0, 0, 0, 0);
}

/** How many midnights lie between two moments. */
function daysBetween(from: number, to: number): number {
  // Rounded because a day may have 23 or 25 hours
  return Math.round((startOfDay(to) - startOfDay(from)) / 86_400_000);
}

export type TimelineUnit = 'day' | 'week';

/** A day or a week, from its first midnight to the one that ends it. */
export interface TimelineSlot {
  start: number;
  end: number;
  seconds: number;
}

/** Practice time in each of the last days, or weeks starting on Sunday, oldest first. */
export function practiceTimeline(
  sessions: PracticeData['sessions'],
  unit: TimelineUnit,
  count: number,
  now: number,
): TimelineSlot[] {
  const startOf = (slotsAgo: number) => {
    const date = new Date(startOfDay(now));
    const weekday = unit === 'week' ? date.getDay() : 0;
    date.setDate(date.getDate() - weekday - slotsAgo * (unit === 'week' ? 7 : 1));
    return date.getTime();
  };
  const slots = Array.from({ length: count }, (_, i) => ({
    start: startOf(count - 1 - i),
    end: startOf(count - 2 - i),
    seconds: 0,
  }));
  for (const { startedAt, seconds, imported } of Object.values(sessions)) {
    // Those are totals: nobody knows which days they were spread over
    if (imported) continue;
    const slot = slots.find(({ start, end }) => startedAt >= start && startedAt < end);
    if (slot) slot.seconds += seconds;
  }
  return slots;
}

/** How many days ago there was practice, of the instrument or of the ear. Today is 0. */
export function practicedDays(
  sessions: PracticeData['sessions'],
  earRounds: EarRounds,
  now: number,
): ReadonlySet<number> {
  const played = Object.values(sessions).filter(({ seconds }) => seconds > 0);
  const trained = Object.values(earRounds).filter(({ questions }) => questions > 0);
  const times = [...played.map(({ startedAt }) => startedAt), ...trained.map(({ at }) => at)];
  return new Set(times.map((time) => daysBetween(time, now)));
}

/** Days in a row with practice. Today only counts once practiced, but does not break it before. */
export function practiceStreak(practiced: ReadonlySet<number>): number {
  const first = practiced.has(0) ? 0 : 1;
  let day = first;
  while (practiced.has(day)) day += 1;
  return day - first;
}

export interface TempoPoint {
  /** Midnight of the day. */
  day: number;
  bpm: number;
}

/** Fastest tempo held on each day a study was practiced, oldest first, by study id. */
export function tempoHistory(
  sessions: PracticeData['sessions'],
): Readonly<Record<string, TempoPoint[]>> {
  const history: Record<string, TempoPoint[]> = {};
  const byDate = (a: PracticeSession, b: PracticeSession) => a.startedAt - b.startedAt;
  for (const { studyId, startedAt, maxBpm } of Object.values(sessions).sort(byDate)) {
    if (!maxBpm) continue;
    const points = (history[studyId] ??= []);
    const day = startOfDay(startedAt);
    const last = points.at(-1);
    if (last?.day === day) last.bpm = Math.max(last.bpm, maxBpm);
    else points.push({ day, bpm: maxBpm });
  }
  return history;
}

export interface PrecisionPoint {
  /** Midnight of the day. */
  day: number;
  /** Share of right notes, from 0 to 1. */
  precision: number;
}

const counts = (take: PracticeTake) => !take.discarded && take.notes > 0;

/** Share of right notes in some takes, where the longer ones weigh more; null without any. */
export function takesPrecision(all: ReadonlyArray<PracticeTake>): number | null {
  const takes = all.filter(counts);
  const notes = takes.reduce((sum, t) => sum + t.notes, 0);
  return notes === 0 ? null : takes.reduce((sum, t) => sum + t.right, 0) / notes;
}

/** Precision on each day a study was assessed, oldest first, by study id. */
export function precisionHistory(
  takes: PracticeData['takes'],
): Readonly<Record<string, PrecisionPoint[]>> {
  const days: Record<string, Map<number, PracticeTake[]>> = {};
  for (const take of Object.values(takes).filter(counts).sort((a, b) => a.at - b.at)) {
    const day = startOfDay(take.at);
    const byDay = (days[take.studyId] ??= new Map());
    byDay.set(day, [...(byDay.get(day) ?? []), take]);
  }
  return Object.fromEntries(
    Object.entries(days).map(([studyId, byDay]) => [
      studyId,
      [...byDay].flatMap(([day, ofDay]) => {
        const precision = takesPrecision(ofDay);
        return precision === null ? [] : [{ day, precision }];
      }),
    ]),
  );
}

/** Days without practice after which a study counts as left aside. */
const IDLE_DAYS = 7;

/** Studies once practiced and since left aside, the longest first. */
export function idleStudies(
  studies: readonly StudyEntry[],
  log: ProgressLog,
  now: number,
): StudyEntry[] {
  return studies
    .filter(({ id }) => log[id] && daysBetween(log[id].lastAt, now) >= IDLE_DAYS)
    .sort((a, b) => log[a.id].lastAt - log[b.id].lastAt);
}

/** Round values for a time axis, from zero to at least the given time. */
export function timeAxisTicks(seconds: number): number[] {
  const minutes = seconds / 60;
  const step =
    [5, 10, 15, 30, 60, 120, 180, 240].find((s) => minutes <= s * 4) ??
    Math.ceil(minutes / 4 / 60) * 60;
  const count = Math.max(1, Math.ceil(minutes / step));
  return Array.from({ length: count + 1 }, (_, i) => i * step * 60);
}

export function formatPracticeTime(seconds: number): string {
  const minutes = Math.floor(seconds / 60);
  if (minutes < 1) return 'menos de 1 min';
  if (minutes < 60) return `${minutes} min`;
  const rest = minutes % 60;
  return `${Math.floor(minutes / 60)} h${rest > 0 ? ` ${rest} min` : ''}`;
}

export function formatLastPracticed(lastAt: number, now: number): string {
  const days = daysBetween(lastAt, now);
  if (days <= 0) return 'hoje';
  if (days === 1) return 'ontem';
  if (days <= 30) return `há ${days} dias`;
  return `em ${new Date(lastAt).toLocaleDateString('pt-BR')}`;
}

/** 0.923 → "92%"; only a take without mistakes gets the 100. */
export function formatPrecision(precision: number): string {
  return `${precision === 1 ? 100 : Math.min(99, Math.round(precision * 100))}%`;
}

/** "Praticado hoje · 25 min · até 96 BPM · 92% das notas certas" */
export function progressSummary(
  { seconds, lastAt, maxBpm, precision }: StudyProgress,
  now: number,
): string {
  return [
    `Praticado ${formatLastPracticed(lastAt, now)}`,
    formatPracticeTime(seconds),
    ...(maxBpm ? [`até ${maxBpm} BPM`] : []),
    ...(precision === undefined ? [] : [`${formatPrecision(precision)} das notas certas`]),
  ].join(' · ');
}
