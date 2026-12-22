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
  /** By study id. */
  favorites: Readonly<Record<string, Dated<boolean>>>;
  /** By study id. */
  settings: Readonly<Record<string, Dated<StoredSettings>>>;
}

export const EMPTY_PRACTICE: PracticeData = { version: 1, sessions: {}, favorites: {}, settings: {} };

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
  return {
    version: 1,
    sessions: pickValid(value.sessions, isSession),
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
    favorites: newsIn(known.favorites, data.favorites, latest),
    settings: newsIn(known.settings, data.settings, latest),
  };
  const isEmpty = [news.sessions, news.favorites, news.settings].every(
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
    favorites: join(a.favorites, news.favorites),
    settings: join(a.settings, news.settings),
  };
}

const sameDay = (a: number, b: number) => new Date(a).toDateString() === new Date(b).toDateString();

const newSessionId = (now: number) =>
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
      : [newSessionId(now), { studyId, startedAt, endedAt: startedAt, seconds: 0 }];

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
    favorites: Object.fromEntries(favorites.map((id) => [id, undated(true)])),
    settings: Object.fromEntries(settings.map(([id, value]) => [id, undated(value as StoredSettings)])),
  };
}
