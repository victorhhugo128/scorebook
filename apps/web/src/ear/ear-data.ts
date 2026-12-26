import type { EarGrade, EarSkill } from '@epart/core';

/** What was answered in one exercise, from the start to the end of a round. */
export interface EarRound {
  skill: string;
  /** When it started, in epoch milliseconds. */
  at: number;
  /** Time spent answering. */
  seconds: number;
  /** Level it was played at. */
  level: number;
  questions: number;
  /** Questions with everything right. */
  right: number;
  /** Right answers and how many times it was asked, by item. */
  items: Readonly<Record<string, readonly [right: number, asked: number]>>;
  /** How many times an item was taken for another, by `asked>chosen`. */
  mixups: Readonly<Record<string, number>>;
}

export type EarRounds = Readonly<Record<string, EarRound>>;

/** The ear training of the player, as stored in `data/ear.json`. */
export interface EarData {
  version: 1;
  /** By round id. */
  rounds: EarRounds;
}

export const EMPTY_EAR: EarData = { version: 1, rounds: {} };

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const isAmount = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0;

/** Exercises from a later version are kept, even if this one does not know them. */
function isRound(value: unknown): value is EarRound {
  if (!isObject(value) || typeof value.skill !== 'string') return false;
  const { at, seconds, level, questions, right, items, mixups } = value;
  return (
    [at, seconds, level, questions, right].every(isAmount) &&
    isObject(items) &&
    Object.values(items).every((v) => Array.isArray(v) && v.length === 2 && v.every(isAmount)) &&
    isObject(mixups) &&
    Object.values(mixups).every(isAmount)
  );
}

export function parseEar(value: unknown): EarData | null {
  if (!isObject(value) || value.version !== 1) return null;
  const rounds = isObject(value.rounds) ? value.rounds : {};
  return {
    version: 1,
    rounds: Object.fromEntries(
      Object.entries(rounds).filter((entry): entry is [string, EarRound] => isRound(entry[1])),
    ),
  };
}

/** A round only grows, so the copy with more questions is the latest one. */
export function earNews(known: EarData, data: EarData): EarData | null {
  const news = Object.entries(data.rounds).filter(
    ([id, round]) =>
      !Object.hasOwn(known.rounds, id) || round.questions > known.rounds[id].questions,
  );
  return news.length > 0 ? { version: 1, rounds: Object.fromEntries(news) } : null;
}

export function mergeEar(a: EarData, b: EarData): EarData {
  const news = earNews(a, b);
  return news ? { version: 1, rounds: { ...a.rounds, ...news.rounds } } : a;
}

export interface EarAnswer {
  skill: EarSkill;
  level: number;
  grade: EarGrade;
  seconds: number;
}

/** Adds an answer to its round, starting the round if it is the first one. */
export function recordEarAnswer(
  data: EarData,
  roundId: string,
  { skill, level, grade, seconds }: EarAnswer,
  now: number,
): EarData {
  const round: EarRound = data.rounds[roundId] ?? {
    skill,
    at: now,
    seconds: 0,
    level,
    questions: 0,
    right: 0,
    items: {},
    mixups: {},
  };
  const items: Record<string, readonly [number, number]> = { ...round.items };
  const mixups: Record<string, number> = { ...round.mixups };
  for (const { item, right, chosen } of grade.outcomes) {
    const [before, asked] = items[item] ?? [0, 0];
    items[item] = [before + (right ? 1 : 0), asked + 1];
    if (chosen !== undefined) {
      const key = `${item}>${chosen}`;
      mixups[key] = (mixups[key] ?? 0) + 1;
    }
  }
  const next: EarRound = {
    ...round,
    seconds: Math.round((round.seconds + seconds) * 10) / 10,
    questions: round.questions + 1,
    right: round.right + (grade.right ? 1 : 0),
    items,
    mixups,
  };
  return { version: 1, rounds: { ...data.rounds, [roundId]: next } };
}
