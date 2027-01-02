import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { EAR_SKILLS, earItemsAt, seededRandom, type EarQuestion, type EarSkill } from '@epart/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { readEarFile, saveEar } from '../../vite-plugin-practice';
import { EMPTY_EAR, earNews, mergeEar, parseEar, type EarData, type EarRound } from './ear-data';
import {
  dueItems,
  earItemStates,
  earLevelProgress,
  earOverview,
  earStreak,
  pickEarItem,
  topMixups,
  type AskedItem,
} from './ear-review';
import {
  answerEarQuestion,
  DEFAULT_EAR_SETTINGS,
  EAR_ROUND_LENGTH,
  isLastEarQuestion,
  nextEarQuestion,
  planEarSkill,
  saveEarAnswer,
  startEarSession,
  type EarSession,
  type EarSessionMode,
} from './ear-session';
import { answerMarks } from './ear-marks';
import { createEarStore } from './ear-store';
import { LEVEL_RULE, levelHint } from './ear-text';

const at = (day: number, hour = 12) => new Date(2026, 4, day, hour).getTime();

function round(day: number, items: EarRound['items'], extra: Partial<EarRound> = {}): EarRound {
  const totals = Object.values(items);
  return {
    skill: 'intervals',
    at: at(day),
    seconds: 60,
    level: 1,
    questions: totals.reduce((sum, [, asked]) => sum + asked, 0),
    right: totals.reduce((sum, [right]) => sum + right, 0),
    items,
    mixups: {},
    ...extra,
  };
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('spaced review', () => {
  it('waits longer each time an item is remembered on its day', () => {
    const rounds = [round(1, { up4: [3, 3] })];
    expect(earItemStates(rounds).up4).toMatchObject({ strength: 1, due: at(2, 0) });
    rounds.push(round(2, { up4: [2, 2] }));
    expect(earItemStates(rounds).up4).toMatchObject({ strength: 2, due: at(5, 0) });
    rounds.push(round(5, { up4: [2, 2] }));
    expect(earItemStates(rounds).up4).toMatchObject({ strength: 3, due: at(12, 0), asked: 7 });
  });

  it('does not count repeating it before its day', () => {
    const rounds = [round(1, { up4: [3, 3] }), round(1, { up4: [3, 3] }), round(1, { up4: [3, 3] })];
    expect(earItemStates(rounds).up4).toMatchObject({ strength: 1, due: at(2, 0) });
  });

  it('brings back the next day what was missed, without starting from zero', () => {
    const days = [1, 2, 5, 12];
    const rounds = days.map((day) => round(day, { up4: [1, 1] }));
    expect(earItemStates(rounds).up4.strength).toBe(4);
    rounds.push(round(13, { up4: [1, 2] }));
    const states = earItemStates(rounds);
    expect(states.up4).toMatchObject({ strength: 2, due: at(14, 0) });
    expect(dueItems(['up4', 'up7'], states, at(13, 23))).toEqual([]);
    expect(dueItems(['up4', 'up7'], states, at(14, 0))).toEqual(['up4']);
  });

  it('asks a mistake again in the same round, but not right away', () => {
    const items = earItemsAt('intervals', 3);
    const rng = seededRandom(1);
    const pick = (asked: AskedItem[]) =>
      pickEarItem({ skill: 'intervals', items, states: {}, asked, now: at(1), rng });
    const miss: AskedItem = { skill: 'intervals', item: 'up5', right: false };
    const hit = (item: string): AskedItem => ({ skill: 'intervals', item, right: true });
    for (let i = 0; i < 50; i++) expect(pick([miss])).not.toBe('up5');
    expect(pick([miss, hit('up4'), hit('up7')])).toBe('up5');
    // Once is enough: after that it is an item like the others
    const later = [miss, hit('up4'), hit('up7'), hit('up5'), hit('up3')];
    expect(new Set(Array.from({ length: 80 }, () => pick(later))).size).toBeGreaterThan(3);
  });

  it('prefers what is new or due to what is fresh', () => {
    const states = earItemStates([
      round(1, { up4: [1, 1], up7: [1, 1] }),
      round(3, { up4: [1, 1] }),
    ]);
    const rng = seededRandom(3);
    const count: Record<string, number> = { up4: 0, up7: 0, up12: 0 };
    for (let i = 0; i < 1000; i++) {
      count[
        pickEarItem({ skill: 'intervals', items: Object.keys(count), states, asked: [], now: at(3, 13), rng })
      ] += 1;
    }
    expect(count.up7).toBeGreaterThan(count.up4 * 2);
    expect(count.up12).toBeGreaterThan(count.up4 * 2);
    expect(count.up4).toBeGreaterThan(0);
  });
});

describe('levels', () => {
  const good = { up4: [4, 4], up7: [3, 3], up12: [3, 3] } as const;

  it('goes up with 85% of the latest 20 answers', () => {
    expect(earLevelProgress('intervals', []).level).toBe(1);
    expect(earLevelProgress('intervals', [round(1, good)])).toMatchObject({ level: 1, asked: 10 });
    expect(earLevelProgress('intervals', [round(1, good), round(1, good)])).toMatchObject({
      level: 2,
      asked: 0,
    });
    const poor = { up4: [2, 4], up7: [3, 3], up12: [3, 3] } as const;
    expect(earLevelProgress('intervals', [round(1, poor), round(1, poor)]).level).toBe(1);
    expect(LEVEL_RULE).toBe('O nível sobe com 85% de acerto nas últimas 20 respostas.');
    // A bad start is forgotten
    const rounds = [round(1, poor), round(1, poor), round(2, good), round(2, good)];
    expect(earLevelProgress('intervals', rounds).level).toBe(2);
  });

  it('needs every new item to be got right at least once', () => {
    const partial = round(1, { up4: [10, 10], up7: [10, 10] });
    expect(earLevelProgress('intervals', [partial])).toMatchObject({ level: 1, missing: ['up12'] });
  });

  it('says what is missing at the level that was played, even if chosen by hand', () => {
    const hard = round(1, { up4: [9, 9], up8: [1, 1], up9: [0, 1] }, { level: 5 });
    const progress = earLevelProgress('intervals', [hard, hard]);
    expect(progress).toMatchObject({ level: 1, asked: 22, right: 20, missing: ['up9'] });
    expect(levelHint('intervals', progress)).toBe('Falta acertar: 6ª maior subindo.');
  });

  it('does not round up to the goal what is still below it', () => {
    const close = round(1, { up4: [11, 13], up7: [11, 13], up12: [11, 13] });
    expect(levelHint('intervals', earLevelProgress('intervals', [close]))).toBe(
      '84% de acerto nas últimas respostas.',
    );
  });

  it('skips the levels in between after doing well at a higher one', () => {
    const hard = round(1, { down4: [7, 7], down7: [7, 7], down12: [7, 7] }, { level: 4 });
    expect(earLevelProgress('intervals', [hard]).level).toBe(5);
    // Easier rounds do not count after that
    const easy = [round(2, good), round(2, good)];
    expect(earLevelProgress('intervals', [hard, ...easy])).toMatchObject({ level: 5, asked: 0 });
  });

  it('stops at the last one', () => {
    const all = Object.fromEntries(
      earItemsAt('chords', 7).map((id): [string, [number, number]] => [id, [3, 3]]),
    );
    const last = round(1, all, { skill: 'chords', level: 7 });
    expect(earLevelProgress('chords', [last]).level).toBe(7);
  });
});

describe('statistics', () => {
  it('joins the two ways of mixing up a pair', () => {
    const rounds = [
      round(1, {}, { mixups: { 'up5>up7': 1, 'up3>up4': 1 } }),
      round(2, {}, { mixups: { 'up7>up5': 3 } }),
    ];
    expect(topMixups(rounds, 5)).toEqual([
      { item: 'up7', chosen: 'up5', times: 4 },
      { item: 'up3', chosen: 'up4', times: 1 },
    ]);
  });

  it('counts the days in a row', () => {
    const rounds = Object.fromEntries([1, 3, 4, 5].map((day) => [`r${day}`, round(day, {})]));
    expect(earStreak(rounds, at(5))).toBe(3);
    expect(earStreak(rounds, at(6))).toBe(3);
    expect(earStreak(rounds, at(7))).toBe(0);
  });
});

/** Plays a whole round, answering with `reply`, and returns it with the data it left. */
function play(
  mode: EarSessionMode,
  data: EarData,
  reply: (session: EarSession, index: number) => readonly string[],
  now = at(1),
  seed = 5,
): { session: EarSession; data: EarData } {
  const rng = seededRandom(seed);
  let session = startEarSession(mode, DEFAULT_EAR_SETTINGS, earOverview(data.rounds), now, rng);
  for (let i = 0; ; i++) {
    session = answerEarQuestion(session, reply(session, i));
    data = saveEarAnswer(data, session, 5, now);
    if (isLastEarQuestion(session)) return { session, data };
    session = nextEarQuestion(session, now, rng);
  }
}

const right = ({ current }: EarSession) => current.question.answer;

describe('a round', () => {
  it.each(EAR_SKILLS)('%s: a perfect player reaches the last level', (skill) => {
    let data = EMPTY_EAR;
    let rounds = 0;
    let level = 1;
    for (; rounds < 150 && level < earLevelOfAll(skill); rounds++) {
      data = play(skill, data, right, at(1) + rounds * 600_000, rounds).data;
      level = earOverview(data.rounds)[skill].level;
    }
    expect(level).toBe(earLevelOfAll(skill));
    expect(rounds).toBeLessThan(60);
  });

  const earLevelOfAll = (skill: EarSkill) =>
    ({ intervals: 16, degrees: 10, chords: 7, progressions: 10, phrases: 8, rhythm: 9 })[skill];

  it('keeps every answer in a single round', () => {
    const { session, data } = play('chords', EMPTY_EAR, (s, i) =>
      i === 0 ? s.current.question.options.filter((id) => id !== s.current.item) : right(s),
    );
    expect(session.log).toHaveLength(EAR_ROUND_LENGTH);
    const [saved] = Object.values(data.rounds);
    expect(Object.keys(data.rounds)).toHaveLength(1);
    expect(saved).toMatchObject({ skill: 'chords', questions: 10, right: 9, seconds: 50, level: 1 });
    expect(Object.values(saved.mixups)).toEqual([1]);
  });

  it('mixes every exercise, each one in its own round', () => {
    for (let seed = 0; seed < 20; seed++) {
      const { data, session } = play('mixed', EMPTY_EAR, right, at(1), seed);
      const rounds = Object.values(data.rounds);
      expect(rounds.map((r) => r.skill).sort()).toEqual([...EAR_SKILLS].sort());
      expect(rounds.reduce((sum, r) => sum + r.questions, 0)).toBe(EAR_ROUND_LENGTH);
      // Never the same exercise twice in a row when nothing was missed
      session.log.forEach((q, i) => expect(q.skill).not.toBe(session.log[i + 1]?.skill));
    }
  });

  it('ignores a second answer and does not go on without one', () => {
    const rng = seededRandom(1);
    const start = startEarSession('chords', DEFAULT_EAR_SETTINGS, earOverview({}), at(1), rng);
    expect(nextEarQuestion(start, at(1), rng)).toBe(start);
    const answered = answerEarQuestion(start, ['maj']);
    expect(answerEarQuestion(answered, ['min'])).toBe(answered);
  });

  it('plays at the level chosen by hand', () => {
    const settings = { ...DEFAULT_EAR_SETTINGS, levels: { chords: 99 } };
    const session = startEarSession('chords', settings, earOverview({}), at(1), seededRandom(1));
    expect(session.plan.chords.level).toBe(7);
    expect(session.plan.intervals.level).toBe(1);
  });

  it('has to review only what is of the level it will be played at', () => {
    const known = Object.fromEntries(
      earItemsAt('chords', 5).map((id): [string, [number, number]] => [id, [1, 1]]),
    );
    // Too few answers to leave the first level
    const rounds = { a: round(1, known, { skill: 'chords', level: 1 }) };
    const { chords } = earOverview(rounds);
    expect(chords.level).toBe(1);
    const due = (levels: { chords?: number }, now = at(3)) =>
      planEarSkill('chords', { ...DEFAULT_EAR_SETTINGS, levels }, chords, now).due;
    expect(due({})).toBe(earItemsAt('chords', 1).length);
    expect(due({ chords: 3 })).toBe(earItemsAt('chords', 3).length);
    expect(due({ chords: 7 })).toBe(earItemsAt('chords', 5).length);
    expect(due({ chords: 7 }, at(1))).toBe(0);
  });
});

describe('the answers on the instrument', () => {
  /** E2 and then the notes asked, against the ones played. */
  function marks(asked: number[], played: number[]) {
    const question: EarQuestion = {
      skill: 'phrases',
      first: 40,
      answer: asked.map(String),
      options: [],
      preferFlats: false,
    };
    return answerMarks(question, played.map(String), 'bass_4_eadg').map(({ label, tone, turns }) =>
      [label, tone, ...(turns ?? [])].join(' '),
    );
  }

  it('shows as wrong the notes of a phrase played in another order', () => {
    expect(marks([43, 45], [43, 45])).toEqual(['E given', 'G right', 'A right']);
    expect(marks([43, 45], [45, 43]).sort()).toEqual(
      ['E given 1', 'A wrong 2', 'G wrong 3', 'G right 2', 'A right 3'].sort(),
    );
  });

  it('marks once a note that comes back, with all its turns', () => {
    expect(marks([43, 45, 43], [45, 45, 45]).sort()).toEqual(
      ['E given 1', 'A wrong 2 4', 'G right 2 4', 'A right 3'].sort(),
    );
    // The note given may be asked as well
    expect(marks([40, 43], [43, 40]).sort()).toEqual(
      ['E right 1 2', 'G wrong 2', 'E wrong 3', 'G right 3'].sort(),
    );
  });

  it('does not number chords and intervals, which are heard as a whole', () => {
    const chord: EarQuestion = {
      skill: 'chords',
      root: 40,
      broken: false,
      answer: ['maj'],
      options: ['maj', 'min'],
    };
    const shown = answerMarks(chord, ['min'], 'bass_4_eadg');
    expect(shown.map(({ label, tone }) => `${label} ${tone}`)).toEqual([
      'G wrong', 'E right', 'G# right', 'B right',
    ]);
    expect(shown.some(({ turns }) => turns)).toBe(false);
  });
});

describe('ear training data', () => {
  const early: EarData = { version: 1, rounds: { a: round(1, { up4: [1, 1] }) } };
  const late: EarData = { version: 1, rounds: { a: round(1, { up4: [2, 3] }), b: round(2, {}) } };

  it('joins copies in any order without losing or repeating rounds', () => {
    expect(mergeEar(early, late)).toEqual(late);
    expect(mergeEar(late, early)).toBe(late);
    expect(earNews(late, early)).toBeNull();
  });

  it('skips broken rounds and keeps exercises it does not know', () => {
    const future = round(3, {}, { skill: 'later' });
    const data = { version: 1, rounds: { ok: future, bad: { skill: 'chords' }, worse: null } };
    expect(parseEar(data)).toEqual({ version: 1, rounds: { ok: future } });
    expect(parseEar({ version: 2 })).toBeNull();
  });

  it('shares the file between browsers', async () => {
    vi.useFakeTimers();
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'epart-ear-'));
    const file = path.join(dir, 'ear.json');
    const remote = {
      pull: async () => readEarFile(file, () => {}),
      push: async (news: EarData) => saveEar(file, news, () => {}),
    };
    try {
      const openBrowser = () => {
        const kept = new Map<string, string>();
        const localStorage = {
          getItem: (key: string) => kept.get(key) ?? null,
          setItem: (key: string, value: string) => kept.set(key, value),
        };
        vi.stubGlobal('window', { localStorage });
        return createEarStore(remote);
      };
      const first = openBrowser();
      first.change((data) => mergeEar(data, early));
      await vi.advanceTimersByTimeAsync(1000);
      const second = openBrowser();
      await second.sync();
      expect(second.get()).toEqual(early);
      second.change((data) => mergeEar(data, late));
      await vi.advanceTimersByTimeAsync(1000);
      expect(readEarFile(file, () => {})).toEqual(late);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
