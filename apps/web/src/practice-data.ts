import type { StoredSettings } from './study-settings';

/** A stretch of practice of one study; short pauses do not end it. */
export interface PracticeSession {
  studyId: string;
  /** Epoch milliseconds, like `endedAt`. */
  startedAt: number;
  endedAt: number;
  /** Time spent playing, without the pauses. */
  seconds: number;
  /** Fastest tempo held for a few measures. */
  maxBpm?: number;
  /** Total from before sessions were kept: its date is only that of the last practice. */
  imported?: true;
}

/** How well a stretch of a study was played once, as heard by the app. */
export interface PracticeTake {
  studyId: string;
  /** When it ended, in epoch milliseconds. */
  at: number;
  bpm: number;
  /** First and last measures, counted from zero. */
  from: number;
  to: number;
  /** How many notes the score asked for, and what became of them. */
  notes: number;
  right: number;
  early: number;
  late: number;
  wrong: number;
  missed: number;
  /** Two notes to strike together of which one was missing; not in the older takes. */
  partial?: number;
  /** Notes played that are not in the score. */
  extras: number;
  /** Usual delay of the notes, in milliseconds, negative when rushing. */
  bias?: number;
  /**
   * Measures with something to improve, counted from zero, the worst first and no more than
   * `MAX_WEAK`. Empty when there was none, and missing in the takes from before it was kept.
   */
  weak?: readonly number[];
  /** How many times it was judged again, as when the delay of the equipment is corrected. */
  revision?: number;
  /** Left out of the progress by the player. Kept, or another copy of the data would bring it back. */
  discarded?: boolean;
}

/** How many weak measures of a take are kept. */
export const MAX_WEAK = 8;

/** A choice of the player and when it was made, so the latest one wins. */
export interface Dated<T> {
  value: T;
  at: number;
}

/** Everything about the player that is worth keeping, as stored in `data/progress.json`. */
export interface PracticeData {
  version: 1;
  /** By session id. */
  sessions: Readonly<Record<string, PracticeSession>>;
  /** By take id. */
  takes: Readonly<Record<string, PracticeTake>>;
  /** By study id. */
  favorites: Readonly<Record<string, Dated<boolean>>>;
  /** By study id. */
  settings: Readonly<Record<string, Dated<StoredSettings>>>;
}

export const EMPTY_PRACTICE: PracticeData = {
  version: 1,
  sessions: {},
  takes: {},
  favorites: {},
  settings: {},
};

/** Practicing the same study again within this time continues the session. */
const SESSION_GAP_MS = 10 * 60_000;

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const isAmount = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0;

function isSession(value: unknown): value is PracticeSession {
  return (
    isObject(value) &&
    typeof value.studyId === 'string' &&
    isAmount(value.startedAt) &&
    isAmount(value.endedAt) &&
    isAmount(value.seconds) &&
    (value.maxBpm === undefined || isAmount(value.maxBpm))
  );
}

function isTake(value: unknown): value is PracticeTake {
  if (!isObject(value) || typeof value.studyId !== 'string') return false;
  const { at, bpm, from, to, notes, right, early, late, wrong, missed, extras } = value;
  return (
    [at, bpm, from, to, notes, right, early, late, wrong, missed, extras].every(isAmount) &&
    (value.partial === undefined || isAmount(value.partial)) &&
    (value.bias === undefined || Number.isFinite(value.bias)) &&
    (value.revision === undefined || isAmount(value.revision)) &&
    (value.discarded === undefined || typeof value.discarded === 'boolean')
  );
}

const isWeak = (value: unknown) =>
  Array.isArray(value) &&
  value.length <= MAX_WEAK &&
  value.every((index) => isAmount(index) && Number.isInteger(index));

/** The count of the notes is right even if the list of weak measures is not: only that is left out. */
function withValidWeak(take: PracticeTake): PracticeTake {
  if (take.weak === undefined || isWeak(take.weak)) return take;
  const { weak: _broken, ...rest } = take;
  return rest;
}

const isDated = (value: unknown): value is Dated<unknown> => isObject(value) && isAmount(value.at);

function pickValid<T>(value: unknown, isValid: (item: unknown) => boolean): Record<string, T> {
  if (!isObject(value)) return {};
  return Object.fromEntries(Object.entries(value).filter(([, item]) => isValid(item))) as Record<
    string,
    T
  >;
}

/** Reads data from outside, skipping broken entries; null when it is something else altogether. */
export function parsePractice(value: unknown): PracticeData | null {
  if (!isObject(value) || value.version !== 1) return null;
  const takes = Object.entries(pickValid<PracticeTake>(value.takes, isTake));
  return {
    version: 1,
    sessions: pickValid(value.sessions, isSession),
    takes: Object.fromEntries(takes.map(([id, take]) => [id, withValidWeak(take)])),
    favorites: pickValid(value.favorites, (v) => isDated(v) && typeof v.value === 'boolean'),
    settings: pickValid(value.settings, (v) => isDated(v) && isObject(v.value)),
  };
}

/** Sessions only grow, so the copy that is ahead in anything has news. */
function mergeSession(a: PracticeSession, b: PracticeSession): PracticeSession {
  if (
    b.seconds <= a.seconds &&
    b.endedAt <= a.endedAt &&
    b.startedAt >= a.startedAt &&
    (b.maxBpm ?? 0) <= (a.maxBpm ?? 0)
  ) {
    return a;
  }
  const maxBpm = Math.max(a.maxBpm ?? 0, b.maxBpm ?? 0);
  return {
    ...a,
    startedAt: Math.min(a.startedAt, b.startedAt),
    endedAt: Math.max(a.endedAt, b.endedAt),
    seconds: Math.max(a.seconds, b.seconds),
    ...(maxBpm > 0 ? { maxBpm } : {}),
  };
}

const latestTake = (a: PracticeTake, b: PracticeTake) =>
  (b.revision ?? 0) > (a.revision ?? 0) ? b : a;

const latest = <T>(a: Dated<T>, b: Dated<T>): Dated<T> => (b.at > a.at ? b : a);

type Items<T> = Readonly<Record<string, T>>;

/** The entries of `b` that `a` lacks or has an older copy of, already merged. */
function newsIn<T>(a: Items<T>, b: Items<T>, merge: (a: T, b: T) => T): Items<T> {
  const news = Object.entries(b).flatMap(([id, item]) => {
    if (!Object.hasOwn(a, id)) return [[id, item] as const];
    const merged = merge(a[id], item);
    return merged === a[id] ? [] : [[id, merged] as const];
  });
  return Object.fromEntries(news);
}

/** What has to be sent to someone who has `known` for them to catch up with `data`. */
export function practiceNews(known: PracticeData, data: PracticeData): PracticeData | null {
  const news: PracticeData = {
    version: 1,
    sessions: newsIn(known.sessions, data.sessions, mergeSession),
    takes: newsIn(known.takes, data.takes, latestTake),
    favorites: newsIn(known.favorites, data.favorites, latest),
    settings: newsIn(known.settings, data.settings, latest),
  };
  const isEmpty = [news.sessions, news.takes, news.favorites, news.settings].every(
    (items) => Object.keys(items).length === 0,
  );
  return isEmpty ? null : news;
}

/** Joins two copies in any order, any number of times, without losing or repeating anything. */
export function mergePractice(a: PracticeData, b: PracticeData): PracticeData {
  const news = practiceNews(a, b);
  if (!news) return a;
  const join = <T>(items: Items<T>, extra: Items<T>) =>
    Object.keys(extra).length === 0 ? items : { ...items, ...extra };
  return {
    version: 1,
    sessions: join(a.sessions, news.sessions),
    takes: join(a.takes, news.takes),
    favorites: join(a.favorites, news.favorites),
    settings: join(a.settings, news.settings),
  };
}

const sameDay = (a: number, b: number) => new Date(a).toDateString() === new Date(b).toDateString();

export const newId = (now: number) =>
  `${now.toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

/** Adds playing time, or a tempo reached, to the current session of the study or to a new one. */
export function recordPractice(
  data: PracticeData,
  studyId: string,
  { seconds = 0, bpm = 0 }: { seconds?: number; bpm?: number },
  now: number,
): PracticeData {
  let current: [id: string, session: PracticeSession] | undefined;
  for (const [id, session] of Object.entries(data.sessions)) {
    if (session.studyId !== studyId || session.imported) continue;
    if (!current || session.endedAt > current[1].endedAt) current = [id, session];
  }
  // The time only gets here after it was played
  const startedAt = now - seconds * 1000;
  const continues =
    current !== undefined &&
    startedAt - current[1].endedAt <= SESSION_GAP_MS &&
    sameDay(current[1].startedAt, now);
  const [id, session] =
    current && continues
      ? current
      : [newId(now), { studyId, startedAt, endedAt: startedAt, seconds: 0 }];

  const maxBpm = Math.max(session.maxBpm ?? 0, bpm);
  if (seconds === 0 && maxBpm === (session.maxBpm ?? 0)) return data;
  const updated: PracticeSession = {
    ...session,
    endedAt: Math.max(session.endedAt, now),
    seconds: Math.round((session.seconds + seconds) * 10) / 10,
    ...(maxBpm > 0 ? { maxBpm } : {}),
  };
  return { ...data, sessions: { ...data.sessions, [id]: updated } };
}

/** Adds a take, or replaces it when it was judged again. */
export function recordTake(data: PracticeData, id: string, take: PracticeTake): PracticeData {
  const previous = data.takes[id];
  const revised = previous
    ? { discarded: previous.discarded, ...take, revision: (previous.revision ?? 0) + 1 }
    : take;
  return { ...data, takes: { ...data.takes, [id]: revised } };
}

/** Leaves a take out of the progress, or counts it again. */
export function discardTake(data: PracticeData, id: string, discarded: boolean): PracticeData {
  const take = data.takes[id];
  return take ? recordTake(data, id, { ...take, discarded }) : data;
}

/** Always later than the previous choice, even if the clock went back. */
const nextDate = (previous: Dated<unknown> | undefined, now: number) =>
  Math.max(now, (previous?.at ?? 0) + 1);

export function toggleFavorite(data: PracticeData, studyId: string, now: number): PracticeData {
  const previous = data.favorites[studyId];
  const favorite = { value: !previous?.value, at: nextDate(previous, now) };
  return { ...data, favorites: { ...data.favorites, [studyId]: favorite } };
}

export function favoriteIds(data: PracticeData): string[] {
  return Object.keys(data.favorites).filter((id) => data.favorites[id].value);
}

export function changeSettings(
  data: PracticeData,
  studyId: string,
  changes: StoredSettings,
  now: number,
): PracticeData {
  const previous = data.settings[studyId];
  // Going through JSON drops the undefined ones, which are back to what the file asks for
  const value = JSON.parse(JSON.stringify({ ...previous?.value, ...changes })) as StoredSettings;
  if (JSON.stringify(value) === JSON.stringify(previous?.value ?? {})) return data;
  return {
    ...data,
    settings: { ...data.settings, [studyId]: { value, at: nextDate(previous, now) } },
  };
}

/**
 * Forgets the settings and the favorite of a study, for a new one that gets the name of a deleted
 * one. They are choices made now, and not taken out, or another copy of the data would bring them
 * back. What was practiced stays.
 */
export function clearChoices(data: PracticeData, studyId: string, now: number): PracticeData {
  const unmarked = data.favorites[studyId]?.value ? toggleFavorite(data, studyId, now) : data;
  const previous = data.settings[studyId];
  if (!previous || Object.keys(previous.value).length === 0) return unmarked;
  const settings = { value: {}, at: nextDate(previous, now) };
  return { ...unmarked, settings: { ...data.settings, [studyId]: settings } };
}

/** Brings what earlier versions kept in the browser, under a key for each subject. */
export function importLegacy(legacy: {
  progress: unknown;
  favorites: unknown;
  settings: unknown;
}): PracticeData {
  const sessions: Record<string, PracticeSession> = {};
  for (const [studyId, total] of Object.entries(isObject(legacy.progress) ? legacy.progress : {})) {
    if (!isObject(total) || !isAmount(total.seconds) || !isAmount(total.lastAt)) continue;
    // Always the same id, so importing twice does not count twice
    sessions[`before-${total.lastAt.toString(36)}-${studyId}`] = {
      studyId,
      startedAt: total.lastAt,
      endedAt: total.lastAt,
      seconds: total.seconds,
      ...(isAmount(total.maxBpm) ? { maxBpm: total.maxBpm } : {}),
      imported: true,
    };
  }
  // Undated: any choice made since then wins
  const undated = <T>(value: T): Dated<T> => ({ value, at: 0 });
  const favorites = (Array.isArray(legacy.favorites) ? legacy.favorites : []).filter(
    (id): id is string => typeof id === 'string',
  );
  const settings = Object.entries(isObject(legacy.settings) ? legacy.settings : {}).filter(
    ([, value]) => isObject(value),
  );
  return {
    version: 1,
    sessions,
    takes: {},
    favorites: Object.fromEntries(favorites.map((id) => [id, undated(true)])),
    settings: Object.fromEntries(settings.map(([id, value]) => [id, undated(value as StoredSettings)])),
  };
}
