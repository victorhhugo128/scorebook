import { describe, expect, it } from 'vitest';
import { validateEpartYaml } from '@epart/core';
import {
  buildDayPlan,
  DEFAULT_PLAN_CHOICES,
  itemProgress,
  nextUnfinished,
  PLAN_PARTS,
  shareMinutes,
  skippedOn,
  skipStudy,
  togglePart,
  validChoices,
  weaknesses,
  weakStretch,
  type DayPlanOptions,
  type PlanPart,
} from './day-plan';
import type { EarRound } from './ear/ear-data';
import { DEFAULT_EAR_SETTINGS } from './ear/ear-session';
import { EMPTY_PRACTICE, type PracticeSession, type PracticeTake } from './practice-data';
import type { StudyEntry } from './types/studies';

const at = (daysAgo: number, hour = 10) => new Date(2026, 4, 13 - daysAgo, hour).getTime();
const today = at(0, 0);

function entry(id: string, { status = '', measures = 8, review = [] as number[] } = {}): StudyEntry {
  const rows = Array.from({ length: measures }, (_, i) =>
    `  - { notes: "E1/1"${review.includes(i) ? ', review: [0]' : ''} }`,
  );
  const rawYaml = [
    `title: ${id}`,
    'mode: study',
    'instrument: bass_4_eadg',
    ...(status ? [`status: ${status}`] : []),
    'tempo: { default: 80, max: 120 }',
    'measures:',
    ...rows,
  ].join('\n');
  const filename = `${id}.epart.yaml`;
  const validation = validateEpartYaml(rawYaml);
  return { id, filename, relativePath: filename, mtimeMs: 0, rawYaml, validation };
}

const broken = (id: string): StudyEntry => {
  const rawYaml = 'title: [';
  return { ...entry(id), rawYaml, validation: validateEpartYaml(rawYaml) };
};

const session = (studyId: string, startedAt: number, seconds = 600): PracticeSession => ({
  studyId,
  startedAt,
  endedAt: startedAt + seconds * 1000,
  seconds,
});

const take = (studyId: string, when: number, extra: Partial<PracticeTake> = {}): PracticeTake => ({
  studyId,
  at: when,
  bpm: 100,
  from: 0,
  to: 7,
  notes: 8,
  right: 6,
  early: 0,
  late: 0,
  wrong: 2,
  missed: 0,
  extras: 0,
  ...extra,
});

const byId = <T>(list: readonly T[]) => Object.fromEntries(list.map((item, i) => [String(i), item]));

interface Practiced extends Partial<Omit<DayPlanOptions, 'practice'>> {
  sessions?: PracticeSession[];
  takes?: PracticeTake[];
  favorites?: Record<string, number>;
}

function plan({ sessions = [], takes = [], favorites = {}, ...options }: Practiced) {
  return buildDayPlan({
    studies: [],
    practice: {
      ...EMPTY_PRACTICE,
      sessions: byId(sessions),
      takes: byId(takes),
      favorites: Object.fromEntries(
        Object.entries(favorites).map(([id, when]) => [id, { value: true, at: when }]),
      ),
    },
    earRounds: {},
    earSettings: DEFAULT_EAR_SETTINGS,
    today,
    minutes: 20,
    parts: PLAN_PARTS,
    skipped: [],
    ...options,
  });
}

const chosen = (practiced: Practiced) =>
  Object.fromEntries(plan(practiced).items.map(({ part, studyId }) => [part, studyId]));

const weakOf = (...takes: PracticeTake[]) => [...weaknesses(takes).keys()].sort((a, b) => a - b);

describe('weak measures', () => {
  it('stay weak until they go well at the tempo they went wrong at', () => {
    const missed = take('a', at(5), { weak: [2, 3] });
    expect(weakOf(missed)).toEqual([2, 3]);
    expect(weakOf(missed, take('a', at(4), { bpm: 70, weak: [] }))).toEqual([2, 3]);
    expect(weakOf(missed, take('a', at(4), { bpm: 100, weak: [] }))).toEqual([]);
    // Missed again at a slower tempo, which still asks for the faster one
    const slower = take('a', at(4), { bpm: 70, weak: [2] });
    expect(weakOf(missed, slower, take('a', at(3), { bpm: 80, weak: [] }))).toEqual([2, 3]);
  });

  it('are only cleared by a take that went through them', () => {
    const missed = take('a', at(5), { weak: [1, 6] });
    expect(weakOf(missed, take('a', at(4), { from: 0, to: 3, weak: [] }))).toEqual([6]);
  });

  it('follow the order in which the takes were played, whatever the order they come in', () => {
    const missed = take('a', at(5), { weak: [1] });
    const fixed = take('a', at(4), { weak: [] });
    expect(weakOf(fixed, missed)).toEqual([]);
  });

  it('ignore discarded takes and the ones that do not tell which measures went wrong', () => {
    const missed = take('a', at(5), { weak: [1] });
    expect(weakOf({ ...missed, discarded: true })).toEqual([]);
    expect(weakOf(missed, take('a', at(4), { weak: [], discarded: true }))).toEqual([1]);
    expect(weakOf(missed, take('a', at(4)))).toEqual([1]);
  });

  it('may be left out of a full list, which then does not clear them', () => {
    const missed = take('a', at(5), { to: 20, weak: [15] });
    const full = take('a', at(4), { to: 20, weak: [0, 1, 2, 3, 4, 5, 6, 7] });
    expect(weakOf(missed, full)).toContain(15);
  });

  it('become one stretch of up to four measures, where most of them are', () => {
    const stretch = (weak: number[]) => weakStretch(weaknesses([take('a', at(1), { to: 30, weak })]));
    expect(stretch([])).toBeNull();
    expect(stretch([5])).toEqual({ range: { start: 5, end: 5 }, count: 1 });
    expect(stretch([0, 9, 12, 20])).toEqual({ range: { start: 9, end: 12 }, count: 2 });
    expect(stretch([2, 3, 4, 5, 6])?.range).toEqual({ start: 2, end: 5 });
    // As many on both sides: the one with the worst
    expect(stretch([20, 3])?.range).toEqual({ start: 20, end: 20 });
  });
});

describe('sharing the minutes', () => {
  const combinations = Array.from({ length: 15 }, (_, i) =>
    PLAN_PARTS.filter((_part, bit) => (i + 1) & (1 << bit)),
  );

  it('always adds up to the total, in whole minutes', () => {
    for (const total of [20, 30]) {
      for (const parts of combinations) {
        const shares = shareMinutes(parts, total);
        expect(Object.keys(shares).sort()).toEqual([...parts].sort());
        const minutes = Object.values(shares);
        expect(minutes.reduce((a, b) => a + b, 0)).toBe(total);
        expect(minutes.every((m) => Number.isInteger(m) && m >= 3)).toBe(true);
      }
    }
  });

  it('keeps the ear training short when there is anything else', () => {
    expect(shareMinutes(['ear', 'song'], 20)).toEqual({ ear: 5, song: 15 });
    expect(shareMinutes(['ear', 'song'], 30)).toEqual({ ear: 5, song: 25 });
    expect(shareMinutes(PLAN_PARTS, 20)).toEqual({ ear: 5, weak: 5, song: 6, resume: 4 });
    expect(shareMinutes(['ear'], 20)).toEqual({ ear: 20 });
    expect(shareMinutes([], 20)).toEqual({});
  });
});

describe('the plan of the day', () => {
  const studies = [
    entry('escala'),
    entry('groove'),
    entry('repertorio/nova', { status: 'learning' }),
    entry('repertorio/velha', { status: 'review' }),
    entry('repertorio/pronta', { status: 'ready' }),
  ];
  const sessions = [
    session('escala', at(20)),
    session('repertorio/nova', at(1)),
    session('repertorio/velha', at(3)),
    session('repertorio/pronta', at(30)),
  ];
  const takes = [take('groove', at(2), { weak: [4, 5] })];

  it('puts each part in its place, says why, and where the stretch is', () => {
    const { items, missing } = plan({ studies, sessions, takes });
    expect(missing).toEqual([]);
    expect(items).toEqual([
      { part: 'ear', studyId: null, title: 'Rodada do dia', reason: '10 perguntas', canSwap: false, minutes: 5 },
      {
        part: 'weak',
        studyId: 'groove',
        title: 'groove',
        reason: '2 compassos com erros · Avaliado há 2 dias',
        range: { start: 4, end: 5 },
        canSwap: false,
        minutes: 5,
      },
      {
        part: 'song',
        studyId: 'repertorio/velha',
        title: 'repertorio/velha',
        reason: 'Para relembrar · Praticado há 3 dias',
        canSwap: true,
        minutes: 6,
      },
      {
        part: 'resume',
        studyId: 'repertorio/pronta',
        title: 'repertorio/pronta',
        reason: 'Parado · Praticado há 30 dias',
        canSwap: true,
        minutes: 4,
      },
    ]);
  });

  it('starts with the song never played, and leaves out the ones that are ready', () => {
    const never = studies.filter(({ id }) => id.startsWith('repertorio/'));
    expect(chosen({ studies: never, sessions: sessions.slice(2), parts: ['song'] })).toEqual({
      song: 'repertorio/nova',
    });
    expect(plan({ studies: [studies[4]], parts: ['song'] })).toEqual({ items: [], missing: ['song'] });
  });

  it('goes back to what has been idle, then to a favorite, then to something new', () => {
    const resume = (practiced: Practiced) => chosen({ studies, parts: ['resume'], ...practiced }).resume;
    const favorites = { groove: at(9) };
    expect(resume({ sessions: [session('escala', at(7))], favorites })).toBe('escala');
    expect(resume({ sessions: [session('escala', at(6))], favorites })).toBe('groove');
    expect(resume({ sessions: [session('escala', at(6))] })).toBe('groove');
    // A favorite of today only counts from tomorrow on
    expect(resume({ favorites: { 'repertorio/nova': at(0) } })).toBe('escala');
    expect(resume({ sessions: [session('escala', at(6)), session('groove', at(2))] })).toBe(
      'repertorio/nova',
    );
  });

  it('never has the same study twice', () => {
    const one = [entry('repertorio/nova')];
    const practiced = {
      studies: one,
      sessions: [session('repertorio/nova', at(9))],
      takes: [take('repertorio/nova', at(9), { weak: [0] })],
    };
    expect(plan(practiced).items.map(({ part }) => part)).toEqual(['ear', 'weak']);
    expect(plan(practiced).missing).toEqual(['song', 'resume']);
    expect(plan({ ...practiced, parts: ['ear', 'song', 'resume'] }).items.map((i) => i.part)).toEqual([
      'ear',
      'song',
    ]);
  });

  it('gives the time of the parts without anything to the others', () => {
    const { items, missing } = plan({ studies, sessions });
    expect(missing).toEqual(['weak']);
    expect(items.map(({ part, minutes }) => [part, minutes])).toEqual([
      ['ear', 5],
      ['song', 9],
      ['resume', 6],
    ]);
  });

  it('works with the ear training alone, and with nothing at all', () => {
    expect(plan({}).items).toMatchObject([
      { part: 'ear', minutes: 20, reason: '4 rodadas de 10 perguntas' },
    ]);
    expect(plan({ parts: ['weak', 'song', 'resume'] })).toEqual({
      items: [],
      missing: ['weak', 'song', 'resume'],
    });
  });

  it('leaves out deleted studies and the ones with errors', () => {
    const practiced = {
      sessions: [session('apagado', at(20)), session('quebrado', at(20))],
      takes: [take('apagado', at(2), { weak: [0] }), take('quebrado', at(2), { weak: [0] })],
    };
    expect(plan({ studies: [broken('quebrado')], ...practiced }).items.map((i) => i.part)).toEqual(['ear']);
  });

  it('does not count as weak what is to be checked in the score, or is past its end', () => {
    const doubtful = entry('groove', { measures: 4, review: [1] });
    const weak = (list: number[]) =>
      plan({ studies: [doubtful], takes: [take('groove', at(1), { weak: list })], parts: ['weak'] }).items;
    expect(weak([1, 7])).toEqual([]);
    expect(weak([1, 2, 7])).toMatchObject([{ range: { start: 2, end: 2 } }]);
  });

  it('prefers the stretch assessed last', () => {
    const both = [...takes, take('escala', at(1), { weak: [0] })];
    expect(chosen({ studies, takes: both, parts: ['weak'] })).toEqual({ weak: 'escala' });
  });

  it('does not change with what is done today, only when the day turns', () => {
    const before = plan({ studies, sessions, takes });
    const practiced = {
      studies,
      sessions: [...sessions, ...studies.map(({ id }) => session(id, at(0)))],
      takes: [...takes, take('groove', at(0), { weak: [] }), take('escala', at(0), { weak: [1] })],
      favorites: { groove: at(0) },
      earRounds: byId([earRound(at(0), 0)]),
    };
    expect(plan(practiced)).toEqual(before);
    const tomorrow = plan({ ...practiced, today: at(-1, 0) });
    expect(tomorrow.items.map(({ studyId }) => studyId)).toEqual([null, 'escala', 'repertorio/nova', 'groove']);
    expect(tomorrow.items[0].reason).toContain('para rever');
  });

  it('swaps a suggestion for the next one while there is another', () => {
    const song = (skipped: string[]) =>
      plan({ studies, sessions, parts: ['song'], skipped }).items.map((i) => [i.studyId, i.canSwap]);
    expect(song([])).toEqual([['repertorio/velha', true]]);
    expect(song(['repertorio/velha'])).toEqual([['repertorio/nova', false]]);
    // All of them passed over, as when a part is turned off: better an old one than none
    expect(song(['repertorio/velha', 'repertorio/nova'])).toEqual([['repertorio/velha', false]]);
  });

  it('does not bring back in another part what was passed over', () => {
    const idle = [session('repertorio/nova', at(9)), session('repertorio/velha', at(10))];
    const parts: PlanPart[] = ['song', 'resume'];
    expect(chosen({ studies, sessions: idle, parts, skipped: ['repertorio/velha'] })).toEqual({
      song: 'repertorio/nova',
      resume: 'escala',
    });
  });
});

function earRound(when: number, right: number, questions = 10): EarRound {
  const items = { up4: [right, questions] as const };
  return { skill: 'intervals', at: when, seconds: 60, level: 1, questions, right, items, mixups: {} } as EarRound;
}

describe('the choices of the player', () => {
  it('always keep a part on, in the order of the plan', () => {
    let choices = DEFAULT_PLAN_CHOICES;
    for (const part of ['ear', 'song', 'resume'] as const) choices = togglePart(choices, part);
    expect(choices.parts).toEqual(['weak']);
    expect(togglePart(choices, 'weak').parts).toEqual(['weak']);
    expect(togglePart(choices, 'ear').parts).toEqual(['ear', 'weak']);
  });

  it('pass over a study only for the day', () => {
    const skipped = skipStudy(skipStudy(DEFAULT_PLAN_CHOICES, 'a', today), 'b', today);
    expect(skippedOn(skipped, today)).toEqual(['a', 'b']);
    expect(skippedOn(skipped, at(-1, 0))).toEqual([]);
    expect(skippedOn(skipStudy(skipped, 'c', at(-1, 0)), at(-1, 0))).toEqual(['c']);
  });

  it('fall back to the usual ones when what was kept cannot be used', () => {
    expect(validChoices({})).toEqual(DEFAULT_PLAN_CHOICES);
    const broken = { minutes: 7, parts: ['outra'], skipped: null } as unknown as typeof DEFAULT_PLAN_CHOICES;
    expect(validChoices(broken)).toEqual(DEFAULT_PLAN_CHOICES);
    const kept = { minutes: 30, parts: ['song' as const], skipped: { day: today, ids: ['a'] } };
    expect(validChoices(kept)).toEqual(kept);
  });
});

describe('going on to the next item', () => {
  const items = (...done: boolean[]) =>
    done.map((isDone) => ({ progress: { minutes: 0, share: isDone ? 1 : 0, isDone } }));
  const nextOf = (from: number, ...done: boolean[]) => {
    const list = items(...done);
    const next = nextUnfinished(list, list[from]);
    return next && list.indexOf(next);
  };

  it('skips what is done, and comes back for what was left behind', () => {
    expect(nextOf(0, false, false, false)).toBe(1);
    expect(nextOf(0, true, true, false)).toBe(2);
    expect(nextOf(2, false, true, true)).toBe(0);
    expect(nextOf(1, true, false, true)).toBeNull();
  });
});

describe('progress of an item', () => {
  const song = { studyId: 'a', minutes: 10 };
  const played = (...sessions: PracticeSession[]) => itemProgress(song, byId(sessions), {}, today);

  it('adds up what was played today, of that study only', () => {
    expect(played()).toEqual({ minutes: 0, share: 0, isDone: false });
    expect(
      played(session('a', at(0), 200), session('a', at(0, 15), 160), session('a', at(1)), session('b', at(0))),
    ).toEqual({ minutes: 6, share: 0.6, isDone: false });
    expect(played(session('a', at(0), 599))).toMatchObject({ minutes: 9, isDone: false });
    expect(played(session('a', at(0), 900))).toEqual({ minutes: 10, share: 1, isDone: true });
  });

  it('counts the questions of the ear training', () => {
    const answered = (minutes: number, ...rounds: EarRound[]) =>
      itemProgress({ studyId: null, minutes }, {}, byId(rounds), today);
    expect(answered(5, earRound(at(1), 5))).toMatchObject({ minutes: 0, isDone: false, answered: 0 });
    // A mixed round is kept in one part for each exercise
    expect(answered(5, earRound(at(0), 2, 4))).toMatchObject({ minutes: 2, isDone: false });
    expect(answered(5, earRound(at(0), 2, 4), earRound(at(0), 0, 6))).toMatchObject({
      isDone: true,
      answered: 10,
    });
    expect(answered(20, earRound(at(0), 5))).toMatchObject({ minutes: 5, isDone: false });
  });
});
