import {
  clampEarLevel,
  createEarQuestion,
  EAR_SKILLS,
  earItemsAt,
  gradeEarAnswer,
  type EarChordStyle,
  type EarGrade,
  type EarQuestion,
  type EarSkill,
  type InstrumentId,
} from '@epart/core';
import type { EarData } from './ear-data';
import { recordEarAnswer } from './ear-data';
import {
  dueItems,
  pickEarItem,
  pickEarSkill,
  type AskedItem,
  type EarItemStates,
  type EarOverview,
} from './ear-review';

/** An exercise, or a bit of each one. */
export type EarSessionMode = EarSkill | 'mixed';

export const EAR_ROUND_LENGTH = 10;

export type EarTimbre = 'rhodes' | 'piano' | 'guitar' | 'acoustic_guitar';

export interface EarSettings {
  /** Where phrases are answered and the answers are shown. */
  instrument: InstrumentId;
  timbre: EarTimbre;
  chordStyle: EarChordStyle;
  /** Levels chosen by hand; the others follow the player. */
  levels: Partial<Record<EarSkill, number>>;
}

export const DEFAULT_EAR_SETTINGS: EarSettings = {
  instrument: 'bass_5_beadg',
  timbre: 'rhodes',
  chordStyle: 'block',
  levels: {},
};

/** Level an exercise is played at. */
export function playingLevel(skill: EarSkill, settings: EarSettings, overview: EarOverview): number {
  return clampEarLevel(skill, settings.levels[skill] ?? overview.level);
}

export interface EarAnswered {
  skill: EarSkill;
  /** Item the question was about. */
  item: string;
  question: EarQuestion;
  given: readonly string[];
  grade: EarGrade;
}

interface SkillPlan {
  level: number;
  items: readonly string[];
  states: EarItemStates;
  /** How many items are due at the level. */
  due: number;
}

/** What a round of the exercise will be made of, if it begins now. */
export function planEarSkill(
  skill: EarSkill,
  settings: EarSettings,
  overview: EarOverview,
  now: number,
): SkillPlan {
  const level = playingLevel(skill, settings, overview);
  const items = earItemsAt(skill, level);
  const { states } = overview;
  return { level, items, states, due: dueItems(items, states, now).length };
}

export interface EarSession {
  id: string;
  mode: EarSessionMode;
  settings: EarSettings;
  /** Levels and items stay as they were at the start, whatever happens in the round. */
  plan: Readonly<Record<EarSkill, SkillPlan>>;
  current: { skill: EarSkill; item: string; question: EarQuestion };
  /** Answer to the current question, once given. */
  answered: EarAnswered | null;
  /** Questions already answered, the current one included. */
  log: readonly EarAnswered[];
}

function draw(
  { mode, plan, settings, log }: Pick<EarSession, 'mode' | 'plan' | 'settings' | 'log'>,
  now: number,
  rng: () => number,
): EarSession['current'] {
  const asked: AskedItem[] = log.map(({ skill, item, grade }) => ({
    skill,
    item,
    right: grade.right,
  }));
  const dueCounts = Object.fromEntries(
    EAR_SKILLS.map((skill) => [skill, plan[skill].due]),
  ) as Record<EarSkill, number>;
  const skill = mode === 'mixed' ? pickEarSkill(dueCounts, asked, rng) : mode;
  const { level, items, states } = plan[skill];
  const item = pickEarItem({ skill, items, states, asked, now, rng });
  const { instrument, chordStyle } = settings;
  return {
    skill,
    item,
    question: createEarQuestion({ skill, level, item, rng, instrument, chordStyle }),
  };
}

export function startEarSession(
  mode: EarSessionMode,
  settings: EarSettings,
  overview: Readonly<Record<EarSkill, EarOverview>>,
  now: number,
  rng: () => number,
): EarSession {
  const plan = Object.fromEntries(
    EAR_SKILLS.map((skill) => [skill, planEarSkill(skill, settings, overview[skill], now)]),
  ) as Record<EarSkill, SkillPlan>;
  const start = { mode, settings, plan, log: [] };
  return {
    ...start,
    id: `${now.toString(36)}-${rng().toString(36).slice(2, 8)}`,
    current: draw(start, now, rng),
    answered: null,
  };
}

/** Judges the answer to the current question; a second one changes nothing. */
export function answerEarQuestion(session: EarSession, given: readonly string[]): EarSession {
  if (session.answered) return session;
  const grade = gradeEarAnswer(session.current.question, given);
  const answered = { ...session.current, given, grade };
  return { ...session, answered, log: [...session.log, answered] };
}

export const isLastEarQuestion = (session: EarSession): boolean =>
  session.log.length >= EAR_ROUND_LENGTH;

/** Goes on to the next question, once the current one is answered. */
export function nextEarQuestion(session: EarSession, now: number, rng: () => number): EarSession {
  if (!session.answered || isLastEarQuestion(session)) return session;
  return { ...session, current: draw(session, now, rng), answered: null };
}

/** Longer than this, the player was away. */
const MAX_ANSWER_SECONDS = 90;

/** Keeps the latest answer of the session. Each exercise of a mixed round has a round of its own. */
export function saveEarAnswer(
  data: EarData,
  session: EarSession,
  seconds: number,
  now: number,
): EarData {
  const { answered } = session;
  if (!answered) return data;
  const { skill, grade } = answered;
  return recordEarAnswer(
    data,
    `${session.id}-${skill}`,
    { skill, level: session.plan[skill].level, grade, seconds: Math.min(MAX_ANSWER_SECONDS, seconds) },
    now,
  );
}
