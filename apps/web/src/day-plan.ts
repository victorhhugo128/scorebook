import { EAR_SKILLS } from '@epart/core';
import type { EarRounds } from './ear/ear-data';
import { earOverview } from './ear/ear-review';
import { EAR_ROUND_LENGTH, planEarSkill, type EarSettings } from './ear/ear-session';
import { toReview } from './ear/ear-text';
import { studyTitle } from './library';
import type { MeasureRange } from './parts';
import {
  favoriteIds,
  MAX_WEAK,
  type PracticeData,
  type PracticeSession,
  type PracticeTake,
} from './practice-data';
import { formatLastPracticed, idleStudies, progressByStudy, type ProgressLog } from './progress';
import { isSong, songStatus } from './repertoire';
import type { StudyEntry } from './types/studies';

/** What a day of practice is made of, in the order it is practiced. */
export const PLAN_PARTS = ['ear', 'weak', 'song', 'resume'] as const;
export type PlanPart = (typeof PLAN_PARTS)[number];

export const PART_LABELS: Record<PlanPart, string> = {
  ear: 'Ouvido',
  weak: 'Trecho fraco',
  song: 'Música',
  resume: 'Retomar',
};

/** How long a day of practice may be, in minutes. */
export const PLAN_LENGTHS = [20, 30] as const;

export interface PlanItem {
  part: PlanPart;
  /** What is practiced; null for the ear training. */
  studyId: string | null;
  title: string;
  /** Why it is in the plan. */
  reason: string;
  /** The stretch to repeat, when it is not the whole study. */
  range?: MeasureRange;
  minutes: number;
  /** Whether there is something else to put in its place. */
  canSwap: boolean;
}

export interface DayPlan {
  items: PlanItem[];
  /** Parts that were asked for, but have nothing to offer. */
  missing: PlanPart[];
}

export interface DayPlanOptions {
  studies: readonly StudyEntry[];
  practice: PracticeData;
  earRounds: EarRounds;
  earSettings: EarSettings;
  /** First moment of the day. What happened since then does not change the plan. */
  today: number;
  minutes: number;
  parts: readonly PlanPart[];
  /** Ids of the studies the player passed over today. */
  skipped: readonly string[];
}

/** Longest stretch to repeat at once. */
const MAX_STRETCH = 4;
/** A round of ear training takes about this long. */
const EAR_MINUTES = 5;
/** How the rest of the time is shared. */
const WEIGHTS = { weak: 5, song: 6, resume: 4 } as const;

interface Weakness {
  /** When it was last heard, and its place among the worst of that time. */
  at: number;
  rank: number;
  /** Fastest tempo it went wrong at. */
  bpm: number;
}

/**
 * The measures of a study that are still to be fixed. Going well at a slower tempo than the one
 * they went wrong at does not fix them.
 */
export function weaknesses(takes: readonly PracticeTake[]): Map<number, Weakness> {
  const weak = new Map<number, Weakness>();
  for (const take of [...takes].sort((a, b) => a.at - b.at)) {
    // The older takes do not tell which measures went wrong
    if (!take.weak || take.discarded || take.notes === 0) continue;
    // With the list full, others may have gone wrong too
    const isComplete = take.weak.length < MAX_WEAK;
    for (const [index, { bpm }] of [...weak]) {
      const wasPlayed = index >= take.from && index <= take.to;
      if (isComplete && wasPlayed && take.bpm >= bpm) weak.delete(index);
    }
    take.weak.forEach((index, rank) => {
      const bpm = Math.max(take.bpm, weak.get(index)?.bpm ?? 0);
      weak.set(index, { at: take.at, rank, bpm });
    });
  }
  return weak;
}

/** The few measures in a row with most of the weak ones, and how many those are. */
export function weakStretch(
  weak: ReadonlyMap<number, Weakness>,
): { range: MeasureRange; count: number } | null {
  const worstFirst = [...weak].sort(([, a], [, b]) => b.at - a.at || a.rank - b.rank);
  const order = worstFirst.map(([index]) => index);
  const stretches = order.map((start) => {
    const inside = order.filter((index) => index >= start && index < start + MAX_STRETCH);
    return {
      range: { start, end: Math.max(...inside) },
      count: inside.length,
      worst: Math.min(...inside.map((index) => order.indexOf(index))),
    };
  });
  stretches.sort((a, b) => b.count - a.count || a.worst - b.worst);
  const [best] = stretches;
  return best ? { range: best.range, count: best.count } : null;
}

interface Candidate {
  entry: StudyEntry;
  reason: string;
  range?: MeasureRange;
}

function weakCandidates(
  studies: readonly StudyEntry[],
  takes: readonly PracticeTake[],
  today: number,
): Candidate[] {
  const found = studies.flatMap((entry) => {
    const own = takes.filter((take) => take.studyId === entry.id);
    const measures = entry.validation.document!.measures;
    // A mistake where the score itself is in doubt may not be one of the player
    const weak = [...weaknesses(own)].filter(
      ([index]) => measures[index] && !measures[index].review?.length,
    );
    const stretch = weakStretch(new Map(weak));
    if (!stretch) return [];
    const { range, count } = stretch;
    const at = Math.max(...weak.map(([, w]) => w.at));
    const what = count === 1 ? '1 compasso com erros' : `${count} compassos com erros`;
    const reason = `${what} · Avaliado ${formatLastPracticed(at, today)}`;
    return [{ entry, range, reason, at }];
  });
  return found.sort((a, b) => b.at - a.at);
}

const byOldest = (log: ProgressLog) => (a: StudyEntry, b: StudyEntry) =>
  (log[a.id]?.lastAt ?? 0) - (log[b.id]?.lastAt ?? 0);

function practicedReason(entry: StudyEntry, log: ProgressLog, today: number): string {
  const last = log[entry.id]?.lastAt;
  return last === undefined ? 'Ainda não praticado' : `Praticado ${formatLastPracticed(last, today)}`;
}

function songCandidates(
  studies: readonly StudyEntry[],
  log: ProgressLog,
  today: number,
): Candidate[] {
  return studies
    .filter((entry) => isSong(entry) && songStatus(entry.validation.document) !== 'ready')
    .sort(byOldest(log))
    .map((entry) => {
      const isReview = songStatus(entry.validation.document) === 'review';
      const status = isReview ? 'Para relembrar' : 'Aprendendo';
      return { entry, reason: `${status} · ${practicedReason(entry, log, today)}` };
    });
}

function resumeCandidates(
  studies: readonly StudyEntry[],
  log: ProgressLog,
  favorites: readonly string[],
  today: number,
): Candidate[] {
  const idle = idleStudies(studies, log, today);
  const others = studies.filter((entry) => !idle.includes(entry));
  const liked = others.filter(({ id }) => favorites.includes(id)).sort(byOldest(log));
  const fresh = others.filter((entry) => !liked.includes(entry) && !log[entry.id]);
  const why = (entry: StudyEntry) => practicedReason(entry, log, today);
  return [
    ...idle.map((entry) => ({ entry, reason: `Parado · ${why(entry)}` })),
    ...liked.map((entry) => ({ entry, reason: `Favorito · ${why(entry)}` })),
    ...fresh.map((entry) => ({ entry, reason: why(entry) })),
  ];
}

/** Whole minutes for each part, which add up to the total. */
export function shareMinutes(
  parts: readonly PlanPart[],
  total: number,
): Partial<Record<PlanPart, number>> {
  const played = parts.filter((part): part is keyof typeof WEIGHTS => part !== 'ear');
  if (played.length === 0) return parts.length > 0 ? { ear: total } : {};
  const hasEar = parts.includes('ear');
  const left = total - (hasEar ? EAR_MINUTES : 0);
  const weight = played.reduce((sum, part) => sum + WEIGHTS[part], 0);
  const exact = played.map((part) => ({ part, minutes: (left * WEIGHTS[part]) / weight }));
  const spare = left - exact.reduce((sum, { minutes }) => sum + Math.floor(minutes), 0);
  // What is lost by rounding down goes to those that lost the most
  const rounded = [...exact]
    .sort((a, b) => (b.minutes % 1) - (a.minutes % 1))
    .map(({ part, minutes }, i) => [part, Math.floor(minutes) + (i < spare ? 1 : 0)] as const);
  return { ...(hasEar ? { ear: EAR_MINUTES } : {}), ...Object.fromEntries(rounded) };
}

/** Rounds of ear training that fit in some minutes. */
const earRoundsIn = (minutes: number) => Math.max(1, Math.round(minutes / EAR_MINUTES));

function earReason(due: number, minutes: number): string {
  const rounds = earRoundsIn(minutes);
  return [
    `${rounds === 1 ? '' : `${rounds} rodadas de `}${EAR_ROUND_LENGTH} perguntas`,
    ...(due > 0 ? [toReview(due)] : []),
  ].join(' · ');
}

const before = <T>(items: Readonly<Record<string, T>>, isBefore: (item: T) => boolean) =>
  Object.fromEntries(Object.entries(items).filter(([, item]) => isBefore(item)));

/** What to practice today, from what was practiced until yesterday. */
export function buildDayPlan({
  studies,
  practice,
  earRounds,
  earSettings,
  today,
  minutes,
  parts,
  skipped,
}: DayPlanOptions): DayPlan {
  const usable = studies.filter(({ validation }) => validation.valid && validation.document);
  const sessions = before(practice.sessions, (s) => s.startedAt < today);
  const takes = Object.values(practice.takes).filter((take) => take.at < today);
  const log = progressByStudy(sessions);
  const favorites = before(practice.favorites, ({ at }) => at < today);
  const candidates: Record<Exclude<PlanPart, 'ear'>, Candidate[]> = {
    weak: weakCandidates(usable, takes, today),
    song: songCandidates(usable, log, today),
    resume: resumeCandidates(usable, log, favoriteIds({ ...practice, favorites }), today),
  };

  const taken = new Set<string>();
  const wanted = PLAN_PARTS.filter((part) => parts.includes(part));
  const chosen = wanted.flatMap((part): Array<Omit<PlanItem, 'minutes'>> => {
    if (part === 'ear') {
      return [{ part, studyId: null, title: 'Rodada do dia', reason: '', canSwap: false }];
    }
    const free = candidates[part].filter(({ entry }) => !taken.has(entry.id));
    const fresh = free.filter(({ entry }) => !skipped.includes(entry.id));
    // One that was passed over is better than none
    const pick = fresh[0] ?? free[0];
    if (!pick) return [];
    const { entry, reason, range } = pick;
    taken.add(entry.id);
    return [
      {
        part,
        studyId: entry.id,
        title: studyTitle(entry),
        reason,
        ...(range ? { range } : {}),
        canSwap: fresh.length > 1,
      },
    ];
  });

  const ear = earOverview(before(earRounds, ({ at }) => at < today));
  const earDue = EAR_SKILLS.reduce(
    (sum, skill) => sum + planEarSkill(skill, earSettings, ear[skill], today).due,
    0,
  );
  const shares = shareMinutes(
    chosen.map(({ part }) => part),
    minutes,
  );
  return {
    items: chosen.map((item) => {
      const share = shares[item.part] ?? 0;
      const reason = item.part === 'ear' ? earReason(earDue, share) : item.reason;
      return { ...item, reason, minutes: share };
    }),
    missing: wanted.filter((part) => !chosen.some((item) => item.part === part)),
  };
}

export interface ItemProgress {
  /** Minutes of the item already practiced, never more than it asks for. */
  minutes: number;
  /** From 0 to 1. */
  share: number;
  isDone: boolean;
  /** Questions of the ear training answered today. */
  answered?: number;
}

/** How much of an item was practiced today. */
export function itemProgress(
  { studyId, minutes }: Pick<PlanItem, 'studyId' | 'minutes'>,
  sessions: PracticeData['sessions'],
  rounds: EarRounds,
  today: number,
): ItemProgress {
  const isOfToday = (session: PracticeSession) =>
    session.studyId === studyId && session.startedAt >= today && !session.imported;
  const answered = Object.values(rounds)
    .filter(({ at }) => at >= today)
    .reduce((sum, { questions }) => sum + questions, 0);
  const done =
    studyId === null
      ? answered / (earRoundsIn(minutes) * EAR_ROUND_LENGTH)
      : Object.values(sessions)
          .filter(isOfToday)
          .reduce((sum, { seconds }) => sum + seconds, 0) /
        (minutes * 60);
  const share = Math.min(1, done);
  return {
    minutes: Math.floor(share * minutes + 1e-9),
    share,
    isDone: done >= 1,
    ...(studyId === null ? { answered } : {}),
  };
}

/** The item to go to after the given one: the next to be done or, at the end, one left behind. */
export function nextUnfinished<T extends { progress: ItemProgress }>(
  items: readonly T[],
  current: T,
): T | null {
  const index = items.indexOf(current);
  const others = [...items.slice(index + 1), ...items.slice(0, index)];
  return others.find(({ progress }) => !progress.isDone) ?? null;
}

/** What the player chose for the plan, kept from one day to the next. */
export interface PlanChoices {
  minutes: number;
  parts: readonly PlanPart[];
  /** Ids of the studies passed over, and the day it was. */
  skipped: { day: number; ids: readonly string[] };
}

export const DEFAULT_PLAN_CHOICES: PlanChoices = {
  minutes: PLAN_LENGTHS[0],
  parts: PLAN_PARTS,
  skipped: { day: 0, ids: [] },
};

/** The choices as they were kept, or the usual ones in place of what cannot be used. */
export function validChoices(stored: Partial<PlanChoices>): PlanChoices {
  const { minutes, parts, skipped } = { ...DEFAULT_PLAN_CHOICES, ...stored };
  const known = PLAN_PARTS.filter((part) => Array.isArray(parts) && parts.includes(part));
  return {
    minutes: PLAN_LENGTHS.find((length) => length === minutes) ?? DEFAULT_PLAN_CHOICES.minutes,
    parts: known.length > 0 ? known : PLAN_PARTS,
    skipped: Array.isArray(skipped?.ids) ? skipped : DEFAULT_PLAN_CHOICES.skipped,
  };
}

/** Turns a part on or off. The last one stays on, or there would be no plan. */
export function togglePart(choices: PlanChoices, part: PlanPart): PlanChoices {
  const parts = PLAN_PARTS.filter((p) => choices.parts.includes(p) !== (p === part));
  return parts.length > 0 ? { ...choices, parts } : choices;
}

/** The studies passed over today; those of another day are suggested again. */
export const skippedOn = ({ skipped }: PlanChoices, today: number): readonly string[] =>
  skipped.day === today ? skipped.ids : [];

export const skipStudy = (choices: PlanChoices, studyId: string, today: number): PlanChoices => ({
  ...choices,
  skipped: { day: today, ids: [...skippedOn(choices, today), studyId] },
});
