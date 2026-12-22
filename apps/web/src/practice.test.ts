import { beforeEach, describe, expect, it, vi } from 'vitest';
import { validateEpartYaml } from '@epart/core';
import { reuseUnchanged } from './library';
import {
  addPracticeTime,
  addReachedBpm,
  formatLastPracticed,
  formatPracticeTime,
  progressSummary,
  sortByRecent,
  sustainedBpm,
} from './progress';
import { findUpcomingLine, followScrollTop } from './score-follow';
import {
  applyStored,
  changesFrom,
  defaultSettings,
  loadStudySettings,
  saveStudySettings,
} from './study-settings';
import type { StudyEntry } from './types/studies';

function entry(id: string, measures = 8, extra = ''): StudyEntry {
  const rawYaml = `title: ${id}\nmode: backing\ntempo: { default: 80, max: 120 }\n${extra}measures:\n${'  - chord: Dm7\n'.repeat(measures)}`;
  const filename = `${id}.epart.yaml`;
  const validation = validateEpartYaml(rawYaml);
  return { id, filename, relativePath: filename, mtimeMs: 0, rawYaml, validation };
}

const documentOf = (...args: Parameters<typeof entry>) => entry(...args).validation.document!;

describe('study settings', () => {
  beforeEach(() => {
    const data = new Map<string, string>();
    vi.stubGlobal('window', {
      localStorage: {
        getItem: (key: string) => data.get(key) ?? null,
        setItem: (key: string, value: string) => data.set(key, value),
      },
    });
  });

  const defaults = defaultSettings(documentOf('a'));

  it('brings back what the player changed, for that study only', () => {
    saveStudySettings('a', changesFrom(defaults, { bpm: 95 }));
    saveStudySettings(
      'a',
      changesFrom(defaults, { loop: { enabled: true, startMeasure: 2, endMeasure: 3 } }),
    );
    saveStudySettings(
      'a',
      changesFrom(defaults, { mixer: { ...defaults.mixer, drums: 0.2, muteComp: true } }),
    );
    expect(applyStored(defaults, loadStudySettings('a'))).toEqual({
      bpm: 95,
      loop: { enabled: true, startMeasure: 2, endMeasure: 3 },
      ramp: defaults.ramp,
      mixer: { ...defaults.mixer, drums: 0.2, muteComp: true },
    });
    expect(applyStored(defaults, loadStudySettings('b'))).toEqual(defaults);
  });

  it('forgets a setting that goes back to what the file asks for', () => {
    saveStudySettings('a', changesFrom(defaults, { bpm: 95 }));
    saveStudySettings('a', changesFrom(defaults, { bpm: 80 }));
    const faster = defaultSettings(documentOf('a', 8, ''));
    faster.bpm = 100;
    expect(applyStored(faster, loadStudySettings('a')).bpm).toBe(100);
  });

  it('fits the loop to a study that changed length', () => {
    const whole = changesFrom(defaults, { loop: { ...defaults.loop, enabled: false } });
    const part = changesFrom(defaults, { loop: { enabled: true, startMeasure: 4, endMeasure: 7 } });
    const longer = defaultSettings(documentOf('a', 12));
    const shorter = defaultSettings(documentOf('a', 6));
    const tiny = defaultSettings(documentOf('a', 2));
    expect(applyStored(longer, whole).loop).toEqual({ enabled: false, startMeasure: 0, endMeasure: 11 });
    expect(applyStored(shorter, part).loop).toEqual({ enabled: true, startMeasure: 4, endMeasure: 5 });
    expect(applyStored(tiny, part).loop).toEqual({ enabled: true, startMeasure: 0, endMeasure: 1 });
  });

  it('works without a storage', () => {
    vi.stubGlobal('window', {});
    saveStudySettings('a', { bpm: 95 });
    expect(loadStudySettings('a')).toEqual({});
  });
});

describe('progress', () => {
  const noon = new Date(2026, 4, 10, 12).getTime();

  it('adds up time and keeps the fastest tempo', () => {
    let log = addPracticeTime({}, 'a', 30, 1);
    log = addReachedBpm(log, 'a', 90, 2);
    log = addPracticeTime(log, 'a', 40, 3);
    log = addReachedBpm(log, 'a', 70, 4);
    expect(log).toEqual({ a: { seconds: 70, lastAt: 3, maxBpm: 90 } });
  });

  it('only credits a tempo that lasts', () => {
    expect(sustainedBpm([80, 80, 80], 8)).toBeNull();
    expect(sustainedBpm([80, 80, 80, 200], 8)).toBe(80);
    expect(sustainedBpm([80, 100, 105, 110, 115], 1 + 7)).toBe(100);
    expect(sustainedBpm([90, 90], 2)).toBe(90);
  });

  it('describes it in Portuguese', () => {
    const day = 86_400_000;
    expect(formatPracticeTime(59)).toBe('menos de 1 min');
    expect(formatPracticeTime(25 * 60)).toBe('25 min');
    expect(formatPracticeTime(3600)).toBe('1 h');
    expect(formatPracticeTime(80 * 60)).toBe('1 h 20 min');
    expect(formatLastPracticed(noon - 60_000, noon)).toBe('hoje');
    expect(formatLastPracticed(noon - 13 * 3_600_000, noon)).toBe('ontem');
    expect(formatLastPracticed(noon - 5 * day, noon)).toBe('há 5 dias');
    expect(formatLastPracticed(noon - 60 * day, noon)).toBe('em 11/03/2026');
    expect(progressSummary({ seconds: 600, lastAt: noon, maxBpm: 96 }, noon)).toBe(
      'Praticado hoje · 10 min · até 96 BPM',
    );
  });

  it('puts the latest first and leaves the others in order', () => {
    const studies = ['a', 'b', 'c', 'd'].map((id) => entry(id, 1));
    const log = { b: { seconds: 1, lastAt: 5 }, d: { seconds: 1, lastAt: 9 } };
    expect(sortByRecent(studies, log).map((s) => s.id)).toEqual(['d', 'b', 'a', 'c']);
  });
});

describe('reloading the studies', () => {
  it('keeps the entries whose file is the same', () => {
    const before = [entry('a'), entry('b')];
    const after = reuseUnchanged(before, [entry('a'), entry('b', 4), entry('c')]);
    expect(after[0]).toBe(before[0]);
    expect(after[1]).not.toBe(before[1]);
    expect(after.map((s) => s.id)).toEqual(['a', 'b', 'c']);
  });
});

describe('following the score', () => {
  const tops = [0, 0, 300, 300, 600, 600];

  it('looks ahead only in the last measure of a line, and back when the loop closes', () => {
    const loop = { enabled: true, start: 2, end: 5 };
    expect(findUpcomingLine(tops, 2, loop)).toBeNull();
    expect(findUpcomingLine(tops, 3, loop)).toBe(4);
    expect(findUpcomingLine(tops, 5, loop)).toBe(2);
    expect(findUpcomingLine(tops, 3, { enabled: true, start: 2, end: 3 })).toBeNull();
    expect(findUpcomingLine(tops, 5, { enabled: false, start: 0, end: 5 })).toBeNull();
  });

  const line = (top: number) => ({ top, bottom: top + 290 });

  it('stays still while both lines are visible', () => {
    expect(followScrollTop({ top: 0, height: 700 }, line(0), line(300))).toBeNull();
  });

  it('scrolls just enough to show the next line', () => {
    expect(followScrollTop({ top: 0, height: 700 }, line(300), line(600))).toBe(202);
    expect(followScrollTop({ top: 600, height: 700 }, line(0), line(300))).toBe(0);
  });

  it('never hides the line being played', () => {
    expect(followScrollTop({ top: 0, height: 400 }, line(300), line(600))).toBe(288);
    // The loop closes far above: wait for it
    expect(followScrollTop({ top: 900, height: 400 }, line(1000), line(0))).toBeNull();
  });
});
