import { describe, expect, it } from 'vitest';
import { validateEpartYaml } from '@epart/core';
import type { EarRounds } from './ear/ear-data';
import {
  discardTake,
  EMPTY_PRACTICE,
  mergePractice,
  parsePractice,
  recordTake,
  type PracticeData,
  type PracticeSession,
  type PracticeTake,
} from './practice-data';
import {
  idleStudies,
  practicedDays,
  practiceStreak,
  practiceTimeline,
  precisionHistory,
  progressByStudy,
  progressSummary,
  tempoHistory,
  timeAxisTicks,
} from './progress';
import type { StudyEntry } from './types/studies';

/** A Wednesday. */
const now = new Date(2026, 4, 13, 12).getTime();
const at = (daysAgo: number, hour = 10) => new Date(2026, 4, 13 - daysAgo, hour).getTime();

const session = (
  studyId: string,
  startedAt: number,
  seconds: number,
  extra: Partial<PracticeSession> = {},
): PracticeSession => ({ studyId, startedAt, endedAt: startedAt + seconds * 1000, seconds, ...extra });

const byId = (...list: PracticeSession[]) => Object.fromEntries(list.map((s, i) => [String(i), s]));

describe('practice timeline', () => {
  const sessions = byId(
    session('a', at(0), 60),
    session('b', at(0, 0), 30),
    session('a', at(3), 100), // Sunday
    session('a', at(4, 23), 200), // Saturday
    session('a', at(40), 999),
    session('old', at(1), 5000, { imported: true }),
  );

  it('adds up each day, leaving out what is older or has no real date', () => {
    const days = practiceTimeline(sessions, 'day', 5, now);
    expect(days.map((d) => d.seconds)).toEqual([200, 100, 0, 0, 90]);
    expect(days[4].start).toBe(at(0, 0));
    expect(days[4].end).toBe(at(-1, 0));
  });

  it('starts the weeks on Sunday', () => {
    const weeks = practiceTimeline(sessions, 'week', 2, now);
    expect(weeks.map((w) => w.seconds)).toEqual([200, 190]);
    expect(weeks[1].start).toBe(at(3, 0));
    expect(weeks[0].end).toBe(weeks[1].start);
  });

  it('puts round values on the axis, up to the longest time or above it', () => {
    expect(timeAxisTicks(0)).toEqual([0, 300]);
    expect(timeAxisTicks(150)).toEqual([0, 300]);
    expect(timeAxisTicks(35 * 60).map((s) => s / 60)).toEqual([0, 10, 20, 30, 40]);
    expect(timeAxisTicks(4 * 3600).map((s) => s / 3600)).toEqual([0, 1, 2, 3, 4]);
    for (const hours of [0.3, 1.7, 9, 17, 61]) {
      const ticks = timeAxisTicks(hours * 3600);
      expect(ticks.at(-1)).toBeGreaterThanOrEqual(hours * 3600);
      expect(ticks.length).toBeLessThanOrEqual(5);
    }
  });
});

describe('practice streak', () => {
  const streakOf = (sessions: PracticeData['sessions'], rounds: EarRounds = {}) =>
    practiceStreak(practicedDays(sessions, rounds, now));
  const streak = (...daysAgo: number[]) =>
    streakOf(byId(...daysAgo.map((d) => session('a', at(d), 60))));

  it('counts days in a row, and waits for the end of today to break', () => {
    expect(streak()).toBe(0);
    expect(streak(0)).toBe(1);
    expect(streak(0, 0, 1, 2, 4)).toBe(3);
    expect(streak(1, 2)).toBe(2);
    expect(streak(2, 3)).toBe(0);
  });

  it('counts the ear training too', () => {
    const round = (daysAgo: number, questions = 10) => ({
      ...{ skill: 'intervals', at: at(daysAgo), seconds: 60, level: 1 },
      ...{ questions, right: 5, items: {}, mixups: {} },
    });
    expect(streakOf({}, { r: round(0) })).toBe(1);
    expect(streakOf(byId(session('a', at(1), 60)), { r: round(0), s: round(2) })).toBe(3);
    expect(streakOf({}, { r: round(0, 0) })).toBe(0);
  });

  it('leaves out a day without any practice time, as the charts do', () => {
    const played = session('a', at(1), 60);
    expect(streakOf(byId(session('a', at(0), 0, { maxBpm: 240 }), played))).toBe(1);
    expect(streakOf(byId(session('a', at(0), 0, { maxBpm: 240 })))).toBe(0);
  });
});

describe('tempo history', () => {
  it('keeps the best of each day in order, skipping sessions without a held tempo', () => {
    const history = tempoHistory(
      byId(
        session('a', at(0, 9), 60, { maxBpm: 90 }),
        session('a', at(5), 60, { maxBpm: 70 }),
        session('a', at(0, 11), 60, { maxBpm: 84 }),
        session('a', at(2), 60),
        session('b', at(1), 60),
      ),
    );
    expect(history).toEqual({
      a: [
        { day: at(5, 0), bpm: 70 },
        { day: at(0, 0), bpm: 90 },
      ],
    });
  });
});

describe('idle studies', () => {
  it('lists what was practiced and left for a week, the longest first', () => {
    const studies = ['new', 'recent', 'week', 'month'].map((id): StudyEntry => {
      const filename = `${id}.epart.yaml`;
      const validation = validateEpartYaml('');
      return { id, filename, relativePath: filename, mtimeMs: 0, rawYaml: '', validation };
    });
    const log = progressByStudy(
      byId(
        session('recent', at(6), 60),
        session('week', at(7, 23), 60),
        session('month', at(30), 60),
        session('deleted', at(90), 60),
      ),
    );
    expect(idleStudies(studies, log, now).map((s) => s.id)).toEqual(['month', 'week']);
  });
});

describe('assessments', () => {
  const take = (studyId: string, date: number, right: number, notes = 10): PracticeTake => ({
    studyId,
    at: date,
    bpm: 80,
    from: 0,
    to: 3,
    notes,
    right,
    early: 0,
    late: 0,
    wrong: notes - right,
    missed: 0,
    extras: 0,
  });

  it('gives the precision of each day, where the longer takes weigh more', () => {
    const takes = { x: take('a', at(0), 9), y: take('a', at(2), 5), z: take('a', at(2, 9), 28, 30) };
    expect(precisionHistory(takes)).toEqual({
      a: [
        { day: at(2, 0), precision: 33 / 40 },
        { day: at(0, 0), precision: 0.9 },
      ],
    });
  });

  it('shows the latest precision with the rest of the progress', () => {
    const { a } = progressByStudy(byId(session('a', at(0), 600)), { x: take('a', at(0), 9) });
    expect(progressSummary(a, now)).toContain('90% das notas certas');
  });

  it('keeps the takes of both copies, and the one judged last', () => {
    const first = recordTake(EMPTY_PRACTICE, 'x', take('a', at(1), 5));
    const again = recordTake(first, 'x', take('a', at(1), 9));
    const other = recordTake(EMPTY_PRACTICE, 'y', take('b', at(0), 7));
    const merged = mergePractice(mergePractice(first, other), again);
    expect(merged.takes).toMatchObject({ x: { right: 9 }, y: { right: 7 } });
    expect(mergePractice(again, mergePractice(other, first))).toEqual(merged);
  });

  it('leaves a discarded take out, whatever copy it is merged with, until it counts again', () => {
    const good = recordTake(EMPTY_PRACTICE, 'x', take('a', at(1), 9));
    const both = recordTake(good, 'y', take('a', at(0), 1));
    const without = discardTake(both, 'y', true);
    expect(precisionHistory(without.takes).a).toEqual([{ day: at(1, 0), precision: 0.9 }]);
    expect(mergePractice(both, without).takes.y.discarded).toBe(true);
    // Correcting the delay judges it again, but does not bring it back
    expect(recordTake(without, 'y', take('a', at(0), 8)).takes.y.discarded).toBe(true);
    expect(precisionHistory(discardTake(without, 'y', false).takes)).toEqual(precisionHistory(both.takes));
    const none = discardTake(discardTake(both, 'x', true), 'y', true);
    expect(progressByStudy(byId(session('a', at(0), 60)), none.takes).a.precision).toBeUndefined();
  });

  it('reads files from before the assessments, and leaves out broken takes', () => {
    const { takes: _none, ...old } = EMPTY_PRACTICE;
    expect(parsePractice(old)?.takes).toEqual({});
    const stored = { ...EMPTY_PRACTICE, takes: { x: take('a', at(0), 9), y: { studyId: 'a' } } };
    expect(Object.keys(parsePractice(JSON.parse(JSON.stringify(stored)))?.takes ?? {})).toEqual(['x']);
  });

  it('keeps the weak measures of a take through copies, corrections and discards', () => {
    const reread = (data: PracticeData) => parsePractice(JSON.parse(JSON.stringify(data)))!;
    const first = { ...take('a', at(0), 6), weak: [3, 0] };
    const data = reread(recordTake(EMPTY_PRACTICE, 'x', first));
    expect(data.takes.x.weak).toEqual([3, 0]);
    expect(reread(discardTake(data, 'x', true)).takes.x).toMatchObject({ weak: [3, 0], discarded: true });
    // Judged again with another delay, in which one of them was right after all
    const again = recordTake(data, 'x', { ...first, right: 8, weak: [3] });
    for (const merged of [mergePractice(data, again), mergePractice(again, data)]) {
      expect(merged.takes.x.weak).toEqual([3]);
    }
  });

  it('leaves out weak measures it cannot read, but not the take', () => {
    const read = (weak: unknown) =>
      parsePractice({ ...EMPTY_PRACTICE, takes: { x: { ...take('a', at(0), 9), weak } } })!.takes.x;
    expect(read([])).toEqual({ ...take('a', at(0), 9), weak: [] });
    for (const broken of ['3', [1.5], [-1], ['a'], null, Array.from({ length: 9 }, (_, i) => i)]) {
      expect(read(broken)).toEqual(take('a', at(0), 9));
    }
  });

  it('keeps the takes from before notes were struck together, and the ones after', () => {
    const takes = { old: take('a', at(0), 9), new: { ...take('a', at(1), 8), partial: 2 } };
    expect(parsePractice(JSON.parse(JSON.stringify({ ...EMPTY_PRACTICE, takes })))?.takes).toEqual(takes);
    const broken = { x: { ...takes.new, partial: 'dois' } };
    expect(parsePractice({ ...EMPTY_PRACTICE, takes: broken })?.takes).toEqual({});
  });
});
