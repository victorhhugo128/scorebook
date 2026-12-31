import {
  EAR_SKILLS,
  EAR_STEPS,
  earItemsAt,
  maxEarLevel,
  pickRandom,
  type EarSkill,
} from '@epart/core';
import type { EarRound, EarRounds } from './ear-data';

/** Days until an item is asked again, the longer the more times it was remembered. */
const REVIEW_DAYS = [0, 1, 3, 7, 14, 30];
/** From this share of right answers on, a round counts as remembering the item. */
const REMEMBERED = 0.8;

/** New items come in with this share of right answers, over this many of the latest ones. */
export const LEVEL_ACCURACY = 0.85;
export const LEVEL_ANSWERS = 20;

export interface EarItemState {
  right: number;
  asked: number;
  /** How well it is known, from 0 to 5. */
  strength: number;
  /** First moment of the day it should come back. */
  due: number;
  /** Share of right answers in the latest round. */
  latest: number;
}

export type EarItemStates = Readonly<Record<string, EarItemState>>;

export function roundsOf(rounds: EarRounds, skill: EarSkill): EarRound[] {
  return Object.values(rounds)
    .filter((round) => round.skill === skill)
    .sort((a, b) => a.at - b.at);
}

function dayAfter(time: number, days: number): number {
  const date = new Date(time);
  date.setHours(0, 0, 0, 0);
  // By the calendar, because a day may have 23 or 25 hours
  date.setDate(date.getDate() + days);
  return date.getTime();
}

/** What the rounds of one exercise, oldest first, say about each item. */
export function earItemStates(rounds: readonly EarRound[]): EarItemStates {
  const states: Record<string, EarItemState> = {};
  for (const { at, items } of rounds) {
    for (const [id, [right, asked]] of Object.entries(items)) {
      if (asked === 0) continue;
      const before = states[id] ?? { right: 0, asked: 0, strength: 0, due: 0, latest: 0 };
      const latest = right / asked;
      const next = {
        ...before,
        right: before.right + right,
        asked: before.asked + asked,
        latest,
      };
      if (latest < REMEMBERED) {
        // Back tomorrow, though what was well known does not start from zero
        next.strength = Math.max(1, before.strength - 2);
        next.due = dayAfter(at, 1);
      } else if (at >= before.due) {
        // Repeating it before its day proves nothing about remembering it
        next.strength = Math.min(REVIEW_DAYS.length - 1, before.strength + 1);
        next.due = dayAfter(at, REVIEW_DAYS[next.strength]);
      }
      states[id] = next;
    }
  }
  return states;
}

export interface EarLevelProgress {
  level: number;
  /** Answers that count towards the next level, and how many of them were right. */
  asked: number;
  right: number;
  /** Items still to be got right to go up, of the last step of the level that was played. */
  missing: string[];
}

/**
 * Level the player is at: it goes up with enough right answers in the latest rounds, played at it
 * or at a higher one. Doing well at a higher level, chosen by hand, skips the ones in between.
 */
export function earLevelProgress(
  skill: EarSkill,
  rounds: readonly EarRound[],
): EarLevelProgress {
  const highest = maxEarLevel(skill);
  let level = 1;
  let recent: EarRound[] = [];
  const count = () => {
    let asked = 0;
    let right = 0;
    for (const { items } of recent) {
      for (const [ok, total] of Object.values(items)) {
        right += ok;
        asked += total;
      }
    }
    return { asked, right };
  };
  const playedLevel = () => Math.min(highest, ...recent.map((r) => r.level));
  const missingAt = (at: number) =>
    EAR_STEPS[skill][at - 1].adds.filter((id) => !recent.some((r) => (r.items[id]?.[0] ?? 0) > 0));

  for (const round of rounds) {
    if (round.level < level) continue;
    recent.push(round);
    // Only the latest rounds, as many as it takes
    while (
      recent.length > 1 &&
      count().asked -
        Object.values(recent[0].items).reduce((sum, [, asked]) => sum + asked, 0) >=
        LEVEL_ANSWERS
    ) {
      recent = recent.slice(1);
    }
    const { asked, right } = count();
    const played = playedLevel();
    if (
      asked >= LEVEL_ANSWERS &&
      right / asked >= LEVEL_ACCURACY &&
      missingAt(played).length === 0 &&
      level < highest
    ) {
      level = Math.min(highest, played + 1);
      recent = [];
    }
  }
  return { level, ...count(), missing: missingAt(recent.length > 0 ? playedLevel() : level) };
}

/** Items already met at the level whose day to come back has arrived. */
export function dueItems(items: readonly string[], states: EarItemStates, now: number): string[] {
  return items.filter((id) => states[id] && states[id].due <= now);
}

/** One question of the current round. */
export interface AskedItem {
  skill: EarSkill;
  item: string;
  right: boolean;
}

/** Questions between a mistake and the item coming back in the same round. */
const RETRY_AFTER = 2;

/** The oldest mistake of the round that is ready to be asked again and still was not. */
function findRetry(asked: readonly AskedItem[]): AskedItem | undefined {
  return asked.find(
    ({ skill, item, right }, i) =>
      !right &&
      asked.length - i > RETRY_AFTER &&
      !asked.slice(i + 1).some((later) => later.skill === skill && later.item === item),
  );
}

/** Chooses what to ask next: recent mistakes, then what is new, due or weak. */
export function pickEarItem({
  skill,
  items,
  states,
  asked,
  now,
  rng,
}: {
  skill: EarSkill;
  items: readonly string[];
  states: EarItemStates;
  /** What was already asked in this round, in order. */
  asked: readonly AskedItem[];
  now: number;
  rng: () => number;
}): string {
  const own = asked.filter((a) => a.skill === skill);
  const retry = findRetry(asked);
  if (retry?.skill === skill && items.includes(retry.item)) return retry.item;

  const last = own.at(-1)?.item;
  const choices = items.length > 1 ? items.filter((id) => id !== last) : items;
  const weights = choices.map((id) => {
    const state = states[id];
    let weight = 1;
    if (!state) weight = 5;
    else if (state.due <= now) weight = 4;
    else if (state.latest < REMEMBERED) weight = 3;
    return weight / (1 + 2 * own.filter((a) => a.item === id).length);
  });
  let left = rng() * weights.reduce((sum, w) => sum + w, 0);
  const index = weights.findIndex((weight) => (left -= weight) < 0);
  return choices[index] ?? choices[choices.length - 1];
}

/**
 * Chooses the exercise of the next question of a mixed round: the one with a mistake to go back
 * to, then those not asked yet, then the one with more to review.
 */
export function pickEarSkill(
  dueCounts: Readonly<Record<EarSkill, number>>,
  asked: readonly AskedItem[],
  rng: () => number,
): EarSkill {
  const times = (skill: EarSkill) => asked.filter((a) => a.skill === skill).length;
  const never = EAR_SKILLS.filter((skill) => times(skill) === 0);
  if (never.length > 0) return pickRandom(never, rng);
  const retry = findRetry(asked);
  if (retry) return retry.skill;
  const pressure = (skill: EarSkill) => (1 + dueCounts[skill]) / (1 + times(skill));
  const choices = EAR_SKILLS.filter((skill) => skill !== asked.at(-1)?.skill);
  return choices.reduce((best, skill) => (pressure(skill) > pressure(best) ? skill : best));
}

export interface EarOverview extends EarLevelProgress {
  states: EarItemStates;
  rounds: EarRound[];
  /** How many items are due at the level. */
  due: number;
}

export function earOverview(
  all: EarRounds,
  now: number,
): Readonly<Record<EarSkill, EarOverview>> {
  const entries = EAR_SKILLS.map((skill) => {
    const rounds = roundsOf(all, skill);
    const states = earItemStates(rounds);
    const progress = earLevelProgress(skill, rounds);
    const due = dueItems(earItemsAt(skill, progress.level), states, now).length;
    return [skill, { ...progress, states, rounds, due }] as const;
  });
  return Object.fromEntries(entries) as Record<EarSkill, EarOverview>;
}

export interface EarMixup {
  item: string;
  chosen: string;
  times: number;
}

/** Pairs most often taken for each other lately, whichever of the two was asked. */
export function topMixups(rounds: readonly EarRound[], limit: number, lastRounds = 20): EarMixup[] {
  const pairs = new Map<string, { times: number; ways: Map<string, number> }>();
  for (const { mixups } of rounds.slice(-lastRounds)) {
    for (const [way, times] of Object.entries(mixups)) {
      const key = way.split('>').sort().join('>');
      const pair = pairs.get(key) ?? { times: 0, ways: new Map<string, number>() };
      pair.times += times;
      pair.ways.set(way, (pair.ways.get(way) ?? 0) + times);
      pairs.set(key, pair);
    }
  }
  return [...pairs.values()]
    .sort((a, b) => b.times - a.times)
    .slice(0, limit)
    .map(({ times, ways }) => {
      const [[way]] = [...ways].sort((a, b) => b[1] - a[1]);
      const [item, chosen] = way.split('>');
      return { item, chosen, times };
    });
}

/** Days in a row with ear training. Today only counts once trained, but does not break it before. */
export function earStreak(all: EarRounds, now: number): number {
  const trained = new Set(Object.values(all).map((round) => dayAfter(round.at, 0)));
  const first = trained.has(dayAfter(now, 0)) ? 0 : 1;
  let day = first;
  while (trained.has(dayAfter(now, -day))) day += 1;
  return day - first;
}
