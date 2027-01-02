import { beforeEach, describe, expect, it } from 'vitest';
import { validateEpartYaml } from '@epart/core';
import { reuseMeasures, reuseUnchanged } from './library';
import { changeSettings, EMPTY_PRACTICE, recordPractice } from './practice-data';
import {
  formatLastPracticed,
  formatPracticeTime,
  progressByStudy,
  progressSummary,
  sortByRecent,
  sustainedBpm,
} from './progress';
import { loopAfterClick } from './loop-selection';
import { findUpcomingLine, followScrollTop } from './score-follow';
import {
  applyStored,
  changesFrom,
  defaultSettings,
  openingLoop,
  type StoredSettings,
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
  let data = EMPTY_PRACTICE;
  const save = (id: string, changes: StoredSettings) => (data = changeSettings(data, id, changes, 1));
  const load = (id: string) => data.settings[id]?.value ?? {};
  beforeEach(() => {
    data = EMPTY_PRACTICE;
  });

  const defaults = defaultSettings(documentOf('a'));

  it('brings back what the player changed, for that study only', () => {
    save('a', changesFrom(defaults, { bpm: 95 }));
    save(
      'a',
      changesFrom(defaults, { loop: { enabled: true, startMeasure: 2, endMeasure: 3 } }),
    );
    save(
      'a',
      changesFrom(defaults, { mixer: { ...defaults.mixer, drums: 0.2, muteComp: true } }),
    );
    expect(applyStored(defaults, load('a'))).toEqual({
      bpm: 95,
      loop: { enabled: true, startMeasure: 2, endMeasure: 3 },
      ramp: defaults.ramp,
      mixer: { ...defaults.mixer, drums: 0.2, muteComp: true },
    });
    expect(applyStored(defaults, load('b'))).toEqual(defaults);
  });

  it('forgets a setting that goes back to what the file asks for', () => {
    save('a', changesFrom(defaults, { bpm: 95 }));
    save('a', changesFrom(defaults, { bpm: 80 }));
    const faster = defaultSettings(documentOf('a', 8, ''));
    faster.bpm = 100;
    expect(applyStored(faster, load('a')).bpm).toBe(100);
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

  it('opens with a stretch in the loop, or else with the loop the player left', () => {
    const doc = documentOf('a', 6);
    const stored: StoredSettings = { bpm: 95, loop: { enabled: false, range: [1, 2] } };
    const opened = (stretch: { start: number; end: number } | null, from = stored) =>
      openingLoop(doc, from, stretch);
    // Repeating is the point, even where the player does not
    expect(opened({ start: 3, end: 4 })).toEqual({ enabled: true, startMeasure: 3, endMeasure: 4 });
    expect(opened(null)).toEqual({ enabled: false, startMeasure: 1, endMeasure: 2 });
    expect(opened(null, {})).toEqual({ enabled: true, startMeasure: 0, endMeasure: 5 });
    // The study was cut short since
    expect(opened({ start: 4, end: 7 })).toEqual({ enabled: true, startMeasure: 4, endMeasure: 5 });
  });
});

describe('progress', () => {
  const noon = new Date(2026, 4, 10, 12).getTime();

  const minute = 60_000;

  it('keeps short pauses in one session and starts another after a long one', () => {
    let data = recordPractice(EMPTY_PRACTICE, 'a', { seconds: 30 }, noon);
    data = recordPractice(data, 'b', { seconds: 5 }, noon + minute);
    data = recordPractice(data, 'a', { bpm: 90 }, noon + 2 * minute);
    data = recordPractice(data, 'a', { seconds: 40 }, noon + 5 * minute);
    data = recordPractice(data, 'a', { bpm: 70 }, noon + 6 * minute);
    data = recordPractice(data, 'a', { seconds: 20, bpm: 80 }, noon + 60 * minute);
    expect(Object.values(data.sessions).filter((s) => s.studyId === 'a')).toEqual([
      { studyId: 'a', startedAt: noon - 30_000, endedAt: noon + 5 * minute, seconds: 70, maxBpm: 90 },
      {
        studyId: 'a',
        startedAt: noon + 60 * minute - 20_000,
        endedAt: noon + 60 * minute,
        seconds: 20,
        maxBpm: 80,
      },
    ]);
    expect(progressByStudy(data.sessions)).toEqual({
      a: { seconds: 90, lastAt: noon + 60 * minute, maxBpm: 90 },
      b: { seconds: 5, lastAt: noon + minute },
    });
  });

  it('starts another session when the day changes', () => {
    const midnight = new Date(2026, 4, 11).getTime();
    let data = recordPractice(EMPTY_PRACTICE, 'a', { seconds: 5 }, midnight - minute);
    data = recordPractice(data, 'a', { seconds: 5 }, midnight + minute);
    expect(Object.keys(data.sessions)).toHaveLength(2);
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

  it('keeps the measures an edit did not touch', () => {
    const before = entry('a', 4);
    const rawYaml = before.rawYaml.replace('  - chord: Dm7\n', '  - chord: G7\n');
    const after = reuseMeasures(before, { ...before, rawYaml, validation: validateEpartYaml(rawYaml) });
    const [old, doc] = [before, after].map((e) => e.validation.document!);
    expect(doc.measures[0].chords[0].symbol).toBe('G7');
    expect(doc.measures.map((m, i) => m === old.measures[i])).toEqual([false, true, true, true]);
    expect(doc.time).toBe(old.time);
    // A file that does not read has nothing to share
    const broken = { ...before, validation: validateEpartYaml('title: x') };
    expect(reuseMeasures(before, broken)).toBe(broken);
  });
});

describe('choosing the loop on the score', () => {
  const loop = (startMeasure: number, endMeasure: number, enabled = true) => ({
    enabled,
    startMeasure,
    endMeasure,
  });

  it('takes the first click as one end and the second as the other', () => {
    expect(loopAfterClick(loop(0, 7), 2, 8)).toEqual(loop(2, 2));
    expect(loopAfterClick(loop(2, 2), 5, 8)).toEqual(loop(2, 5));
    expect(loopAfterClick(loop(5, 5), 2, 8)).toEqual(loop(2, 5));
    expect(loopAfterClick(loop(0, 0), 7, 8)).toEqual(loop(0, 7));
  });

  it('starts over from a finished range or a loop that is off', () => {
    expect(loopAfterClick(loop(2, 5), 6, 8)).toEqual(loop(6, 6));
    expect(loopAfterClick(loop(2, 2, false), 6, 8)).toEqual(loop(6, 6));
  });

  it('goes back to the whole piece when the only measure is clicked again', () => {
    expect(loopAfterClick(loop(2, 2), 2, 8)).toEqual(loop(0, 7));
  });

  it('changes a range with shift', () => {
    expect(loopAfterClick(loop(2, 5), 7, 8, true)).toEqual(loop(2, 7));
    expect(loopAfterClick(loop(2, 5), 3, 8, true)).toEqual(loop(2, 3));
    expect(loopAfterClick(loop(2, 5), 0, 8, true)).toEqual(loop(0, 5));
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
