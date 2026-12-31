import { describe, expect, it } from 'vitest';
import { validateEpartYaml } from '@epart/core';
import { toVerdicts } from '../hooks/useAssessment';
import { align, type Verdict } from './align';
import { simulateBass, type SimulatedNote } from './bass-simulator';
import { inputKey } from './audio-input';
import { adoptDelays, delayKey, hasDelay, measureDelay } from './calibration';
import { NoteListener, type HeardNote } from './listener';
import { buildReport, likelyEquipmentDelay, weakMeasures } from './report';
import { canAssess, expectedNotes, musicSpan, scoreNotes, type ExpectedNote } from './score-notes';
import { afterPass, planTraining, type Training } from './training';

function study(...measures: string[]) {
  const result = validateEpartYaml(
    [
      'title: "Teste"',
      'mode: study',
      'instrument: bass_4_eadg',
      'time: 4/4',
      'tempo: { default: 120, min: 40, max: 240 }',
      'measures:',
      ...measures.map((notes) => `  - { notes: "${notes}" }`),
    ].join('\n'),
  );
  expect(result.errors).toEqual([]);
  return result.document!;
}

/** Every measure once at 120 BPM, from second 1 on. */
function play(doc: ReturnType<typeof study>, order = doc.measures.map((m) => m.index)) {
  return expectedNotes(
    scoreNotes(doc),
    order.map((measureIndex, i) => ({ measureIndex, startTime: 1 + i * 2, secPerQuarter: 0.5 })),
  );
}

const SCALE = study('E1/4 F#1 G#1 A1', 'B1/8 C#2 D#2 E2 F#2 E2 D#2 C#2', 'B1/4 A1/8 A1 G#1/2');

const heardAs = (note: ExpectedNote, change: Partial<HeardNote> = {}): HeardNote => ({
  time: note.time,
  midi: note.midis[0] ?? null,
  kind: 'attack',
  level: 0,
  doubtful: false,
  ...change,
});

const TOLERANCE = { tolerance: 0.06 };

describe('expectedNotes', () => {
  it('joins tied figures and keeps their ids together', () => {
    const doc = study('E1/4 G1/4_ G1/8 A1/8 r/4');
    expect(play(doc).map((n) => [n.time, n.midis, n.eventIds.length])).toEqual([
      [1, [28], 1],
      [1.5, [31], 2],
      [2.25, [33], 1],
    ]);
  });

  it('strikes a note held across the barline only when the music begins on it', () => {
    const doc = study('E1/2 G1/2_', 'G1/2 A1/2');
    expect(play(doc).map((n) => n.midis[0])).toEqual([28, 31, 33]);
    expect(play(doc, [1]).map((n) => [n.measureIndex, n.midis[0]])).toEqual([[1, 31], [1, 33]]);
  });

  it('accepts any pitch in a dead note and tells what has no attack', () => {
    const doc = study('x/4@E0 G1/4 A1/4[h] r/4');
    expect(play(doc).map((n) => [n.midis, n.legato])).toEqual([[[], false], [[31], false], [[33], true]]);
  });

  it('knows which notes come out of the one before, on the same string', () => {
    const doc = study('E1/4 G1[h] r G1[h]', 'A1/2@E5[/] C2@A3[h]', 'D2/2[h] D2[p]');
    expect(play(doc).map((n) => n.linked)).toEqual([false, true, false, true, false, true, false]);
    // Nothing comes before where the music begins
    expect(play(doc, [1]).map((n) => [n.legato, n.linked])).toEqual([[false, false], [true, false]]);
  });

  it('is only offered for a bass with written notes', () => {
    expect(canAssess(SCALE)).toBe(true);
    expect(canAssess(study('r/1'))).toBe(false);
  });
});

describe('toVerdicts', () => {
  it('paints every figure of a tied note, and keeps the measures where nothing changed', () => {
    const doc = study('E1/4 G1/4_ G1/8 A1/8 r/4', 'E1/1');
    const measureOf = new Map(doc.measures.flatMap((m) => m.events.map((e) => [e.id, m.index] as const)));
    const notes = play(doc);
    const paint = (now: number, previous = {}) => {
      const heard = notes.filter((n) => n.time <= now).map((n) => heardAs(n));
      return toVerdicts(align(notes, heard, { ...TOLERANCE, now }).judgements, measureOf, previous);
    };
    const first = paint(2.9);
    expect(Object.values(first[0])).toEqual(['right', 'right', 'right', 'right']);
    expect(first[1]).toBeUndefined();
    expect(paint(2.9, first)).toBe(first);
    const whole = paint(9, first);
    expect(whole[0]).toBe(first[0]);
    expect(Object.values(whole[1])).toEqual(['right']);
  });
});

describe('align', () => {
  const notes = play(SCALE);
  const verdicts = (heard: HeardNote[]) => align(notes, heard, TOLERANCE).judgements.map((j) => j.verdict);
  const allBut = (changes: Record<number, Verdict>) => notes.map((_, i) => changes[i] ?? 'right');
  const perfect = notes.map((n) => heardAs(n));

  it('finds nothing wrong in a perfect take', () => {
    expect(align(notes, perfect, TOLERANCE)).toMatchObject({ extras: [] });
    expect(verdicts(perfect)).toEqual(allBut({}));
  });

  it('tells a wrong note, one missing and one too many', () => {
    const heard = perfect.filter((_, i) => i !== 5);
    heard[2] = { ...heard[2], midi: 33 };
    heard.push(heardAs(notes[10], { time: notes[10].time + 0.12, midi: 47 }));
    heard.sort((a, b) => a.time - b.time);
    const result = align(notes, heard, TOLERANCE);
    expect(result.judgements.map((j) => j.verdict)).toEqual(allBut({ 2: 'wrong', 5: 'missed' }));
    expect(result.extras.map((n) => n.midi)).toEqual([47]);
  });

  it('tells early from late, and forgives what is within the tolerance', () => {
    const heard = perfect.map((n, i) => ({ ...n, time: n.time + ([0.05, 0.1, -0.1, -0.05][i] ?? 0) }));
    expect(verdicts(heard)).toEqual(allBut({ 1: 'late', 2: 'early' }));
  });

  it('goes on after a note is skipped, a note is repeated or the wrong octave is played', () => {
    const skipped = perfect.filter((_, i) => i !== 6);
    expect(verdicts(skipped)).toEqual(allBut({ 6: 'missed' }));
    const repeated = [...perfect, heardAs(notes[4], { time: notes[4].time + 0.13 })].sort(
      (a, b) => a.time - b.time,
    );
    expect(verdicts(repeated)).toEqual(allBut({}));
    expect(align(notes, repeated, TOLERANCE).extras).toHaveLength(1);
    const octave = perfect.map((n, i) => (i === 3 ? { ...n, midi: n.midi! + 12 } : n));
    expect(verdicts(octave)).toEqual(allBut({ 3: 'wrong' }));
  });

  it('does not blame the player for faint noises or for a pitch it could not hear', () => {
    const noises = notes.map((n) => heardAs(n, { time: n.time - 0.1, midi: 40, level: -20 }));
    const heard = [...perfect, ...noises].sort((a, b) => a.time - b.time);
    heard[1] = { ...heard[1], midi: null };
    expect(verdicts(heard)).toEqual(allBut({}));
    expect(align(notes, heard, TOLERANCE).extras).toEqual([]);
  });

  it('waits for the notes that may still come', () => {
    const { judgements } = align(notes, perfect.slice(0, 2), { ...TOLERANCE, now: notes[3].time });
    expect(judgements.map((j) => j.verdict).slice(0, 5)).toEqual(['right', 'right', 'missed', null, null]);
  });

  it('handles a silent take and one with nothing to play', () => {
    expect(verdicts([])).toEqual(notes.map(() => 'missed'));
    expect(align([], perfect, TOLERANCE).extras).toHaveLength(perfect.length);
  });
});

describe('a whole take, from the sound to the report', () => {
  const RATE = 48000;
  const notes = play(SCALE);

  function assess(take: SimulatedNote[], asked = notes) {
    const heard: HeardNote[] = [];
    const listener = new NoteListener(RATE, {
      range: { low: 28, high: 67 },
      onNote: (n) => heard.push(n),
    });
    const sound = simulateBass(take, RATE, 8);
    for (let i = 0; i < sound.length; i += 1024) listener.push(sound.subarray(i, i + 1024), i / RATE);
    listener.flush();
    heard.sort((a, b) => a.time - b.time);
    return align(asked, heard, TOLERANCE);
  }
  const perfect = notes.map((n): SimulatedNote => ({ time: n.time, midi: n.midis[0] }));

  it('approves a perfect one', () => {
    expect(buildReport(assess(perfect))).toMatchObject({ precision: 1, extras: 0, mistakes: [] });
  });

  it('finds every mistake that was planted, and only those', () => {
    const take = perfect.map((n) => ({ ...n }));
    take[1].midi! += 1;
    take[3].time += 0.1;
    take[7].time -= 0.09;
    take[9].midi! += 12;
    take.splice(12, 1);
    const report = buildReport(assess(take));
    expect(report.mistakes.map((j) => [j.note.index, j.verdict])).toEqual([
      [1, 'wrong'],
      [3, 'late'],
      [7, 'early'],
      [9, 'wrong'],
      [12, 'missed'],
    ]);
    expect(report.extras).toBe(0);
  });

  describe('with notes that come out of the one before', () => {
    const asked = play(study('A1/4 B1[h] A1[p] C2@E8[/]', 'D2/4 E2[h] G1 C2@E8[/]', 'C2/4@E8 A1[\\\\] A1/2'));
    const played = (link: 'legato' | 'slide' | undefined) =>
      asked.map(({ time, midis, linked }): SimulatedNote => ({
        time,
        midi: midis[0],
        ...(linked && link ? { link } : {}),
      }));

    it.each(['legato', 'slide'] as const)('approves a %s, whichever is written', (link) => {
      expect(buildReport(assess(played(link), asked))).toMatchObject({ precision: 1, extras: 0, struck: [] });
    });

    it('tells the ones that were plucked, without lowering the precision', () => {
      const report = buildReport(assess(played(undefined), asked));
      expect(report).toMatchObject({ precision: 1, extras: 0 });
      expect(report.struck.map((j) => j.note.index)).toEqual([1, 2, 3, 5, 7, 9]);
    });

    it('hears a slide of an octave, there and back', () => {
      const octaves = play(study('A1/4@E5 A2@E17[/] A1@E5[\\\\] r'));
      const take = octaves.map(({ time, midis }, i): SimulatedNote => ({
        time,
        midi: midis[0],
        ...(i > 0 ? { link: 'slide' } : {}),
      }));
      expect(buildReport(assess(take, octaves))).toMatchObject({ precision: 1, extras: 0, struck: [] });
      // A string that only rings on says nothing about them
      const { mistakes } = buildReport(assess([{ ...take[0], end: 3 }], octaves));
      expect(mistakes.map((j) => j.verdict)).toEqual(['missed', 'missed']);
    });

    it('misses the ones that were not played', () => {
      const report = buildReport(assess(played('legato').filter((_, i) => i !== 1 && i !== 2), asked));
      expect(report.mistakes.map((j) => [j.note.index, j.verdict])).toEqual([[1, 'missed'], [2, 'missed']]);
    });
  });

  describe('with notes struck together', () => {
    const asked = play(
      study('E1/4+B1 G1+D2 A1+G2 C2+E2', 'A1/8+E2 B1+F#2 C2+G2 D2+A2 E2/4 D2', 'E1/4+E2 A1+A2 E1+B2 G1+D3'),
    );
    const played = asked.map(({ time, midis }): SimulatedNote => ({ time, midi: midis[0], others: midis.slice(1) }));
    const mistakes = (take: SimulatedNote[]) =>
      buildReport(assess(take, asked)).mistakes.map((j) => [j.note.index, j.verdict, j.missing]);

    it('approves both', () => {
      expect(mistakes(played)).toEqual([]);
    });

    it('tells which one is missing, high or low', () => {
      const take = played.map((n) => ({ ...n }));
      take[0].others = [];
      take[2] = { time: take[2].time, midi: 43 };
      take[5].others = [];
      take[7].others = [44];
      expect(mistakes(take)).toEqual([
        [0, 'partial', [35]],
        [2, 'partial', [33]],
        [5, 'partial', [42]],
        [7, 'partial', [45]],
      ]);
    });

    it('gives the benefit of the doubt when one hides inside the other', () => {
      const take = played.map((n, i) => (i < 10 ? n : { ...n, others: [] }));
      expect(mistakes(take)).toEqual([]);
    });

    it('tells another note, or none at all', () => {
      const take = played.map((n) => ({ ...n }));
      take[1] = { time: take[1].time, midi: 34 };
      take.splice(3, 1);
      expect(mistakes(take)).toEqual([[1, 'wrong', undefined], [3, 'missed', undefined]]);
    });

    it('only looks for the lowest of three or more', () => {
      const chords = play(study('A1/2+E2+C#3 G1/2+D2+B2', 'A1/2+E2+C#3 G1/2+D2+B2'));
      const take = chords.map(({ time, midis }): SimulatedNote => ({ time, midi: midis[0], others: midis.slice(1) }));
      take[1].others = [];
      take[2] = { time: take[2].time, midi: 40, others: [49] };
      const report = buildReport(assess(take, chords));
      expect(report.mistakes.map((j) => [j.note.index, j.verdict, j.missing])).toEqual([[2, 'partial', [33]]]);
    });
  });

  it('measures a tendency to rush', () => {
    const report = buildReport(assess(perfect.map((n) => ({ ...n, time: n.time - 0.04 }))));
    expect(report.precision).toBe(1);
    expect(Math.round(report.bias! * 100)).toBe(-4);
    expect(likelyEquipmentDelay(report)).toBeCloseTo(-0.04, 1);
  });
});

describe('buildReport', () => {
  const notes = play(SCALE);

  it('puts the worst measure first and counts the extra notes', () => {
    const heard = notes
      .filter((_, i) => i !== 0 && i !== 4 && i !== 5 && i !== 6)
      .map((n) => heardAs(n));
    heard.push(heardAs(notes[14], { time: notes[14].time + 0.5, midi: 50 }));
    const report = buildReport(align(notes, heard, TOLERANCE));
    expect(weakMeasures(report).map((m) => m.measureIndex)).toEqual([1, 0, 2]);
    expect(report.measures[2]).toMatchObject({ notes: 4, right: 4, extras: 1 });
    expect(report.precision).toBeCloseTo(12 / 16);
  });

  it('does not blame the player for what sounds before or after the music', () => {
    const quarter = { secPerQuarter: 0.5 };
    const during = musicSpan(
      SCALE.measures.map(({ index }) => ({ measureIndex: index, startTime: 1 + index * 2, ...quarter })),
      4,
    );
    expect(during).toEqual({ start: 1, end: 7 });
    const perfect = notes.map((n) => heardAs(n));
    const report = (...others: number[]) => {
      const heard = [...perfect, ...others.map((time) => heardAs(notes[0], { time, midi: 40 }))];
      heard.sort((a, b) => a.time - b.time);
      return buildReport(align(notes, heard, { ...TOLERANCE, during }));
    };
    // Along with the count-in, and on the first beat after the end, even if a little early
    const around = report(-0.5, 0, 0.5, 6.97, 7.02);
    expect(around).toMatchObject({ precision: 1, extras: 0 });
    expect(planTraining(around, 120)).toBeNull();
    expect(report(1.25, 6.75).extras).toBe(2);
    // An early first note is still the first note
    const early = perfect.map((n, i) => (i === 0 ? { ...n, time: 0.9 } : n));
    expect(align(notes, early, { ...TOLERANCE, during }).judgements[0].verdict).toBe('early');
    expect(musicSpan([], 4).start).toBe(Infinity);
  });

  it('does not see a tendency in too few notes or when they vary a lot', () => {
    const few = align(notes, notes.slice(0, 3).map((n) => heardAs(n)), TOLERANCE);
    expect(buildReport(few).bias).toBeNull();
    const loose = notes.map((n, i) => heardAs(n, { time: n.time + (i % 2 ? 0.09 : -0.01) }));
    expect(likelyEquipmentDelay(buildReport(align(notes, loose, TOLERANCE)))).toBeNull();
  });
});

describe('training', () => {
  const report = (errors: Record<number, number>) => ({
    ...buildReport({ judgements: [], extras: [] }),
    measures: Array.from({ length: 12 }, (_, measureIndex) => ({
      measureIndex,
      notes: 8,
      right: 8 - (errors[measureIndex] ?? 0),
      extras: 0,
    })),
  });

  it('joins neighbours and begins with the worst part, slowly', () => {
    expect(planTraining(report({}), 100)).toBeNull();
    expect(planTraining(report({ 1: 2, 2: 1, 7: 5, 9: 1, 11: 1 }), 100)).toMatchObject({
      segments: [{ start: 7, end: 9 }, { start: 1, end: 2 }, { start: 11, end: 11 }],
      bpm: 70,
      targetBpm: 100,
    });
  });

  it('only gets faster when the pass went well, and ends at the tempo of the take', () => {
    let training: Training = planTraining(report({ 3: 4, 8: 1 }), 100)!;
    const log = [0.95, 0.7, 0.4, 1, 1, 1, 1, 1].map((precision) => {
      const result = afterPass(training, precision);
      training = result.training;
      return `${result.step} ${training.bpm}`;
    });
    expect(log).toEqual([
      'faster 78', 'again 78', 'slower 70', 'faster 78', 'faster 86', 'faster 94', 'faster 100', 'next 70',
    ]);
    training = { ...training, bpm: 100 };
    expect(afterPass(training, 1).step).toBe('finished');
  });

  it('does not slow down forever', () => {
    let training = planTraining(report({ 0: 8 }), 60)!;
    for (let i = 0; i < 10; i++) training = afterPass(training, 0).training;
    expect(training.bpm).toBe(30);
  });

  it('never asks for less than the player can do', () => {
    let training = planTraining(report({ 0: 8, 5: 1 }), 30)!;
    expect(training.bpm).toBe(25);
    expect(afterPass(training, 0)).toMatchObject({ step: 'again', training: { bpm: 25 } });
    training = afterPass({ ...training, bpm: 30 }, 1).training;
    expect(training).toMatchObject({ current: 1, bpm: 25 });
    training = planTraining(report({ 0: 8 }), 40)!;
    for (let i = 0; i < 5; i++) training = afterPass(training, 0).training;
    expect(training.bpm).toBe(25);
  });
});

describe('delay of each input', () => {
  const card = inputKey('default', 'Padrão - Interface');
  const webcam = inputKey('default', 'Padrão - Webcam');

  it('is not shared by the inputs that were the default one', () => {
    expect(delayKey(card, 'Fones')).not.toBe(delayKey(webcam, 'Fones'));
    // The others have an id of their own, and keep what was measured with it
    expect(inputKey('a1b2', 'Interface')).toBe('a1b2');
    expect(inputKey('default', '')).toBe('default');
  });

  it('takes what an older version measured to the default input, only once', () => {
    const old = { 'default|Fones': 0.15, 'default|Caixa': 0.08, 'a1b2|Fones': 0.1 };
    const delays = adoptDelays(old, 'default', card);
    expect(delays).toEqual({
      [delayKey(card, 'Fones')]: 0.15,
      [delayKey(card, 'Caixa')]: 0.08,
      'a1b2|Fones': 0.1,
    });
    expect(adoptDelays(delays, 'default', webcam)).toBe(delays);
    expect([hasDelay(delays, card), hasDelay(delays, webcam)]).toEqual([true, false]);
    // What was measured since then is worth more
    const both = { ...delays, 'default|Fones': 0.3 };
    expect(adoptDelays(both, 'default', card)).toEqual(delays);
    expect(adoptDelays(old, 'a1b2', 'a1b2')).toBe(old);
  });
});

describe('measureDelay', () => {
  const clicks = Array.from({ length: 12 }, (_, i) => 10 + i * 0.6);

  it('finds the delay despite a missed click, a stray note and small variations', () => {
    const attacks = clicks.map((t, i) => t + 0.085 + (i % 3) * 0.004);
    attacks.splice(4, 2);
    attacks.push(12.05, 13.3);
    const result = measureDelay(clicks, attacks);
    expect(result!.delay).toBeCloseTo(0.089, 2);
  });

  it('refuses what does not agree', () => {
    expect(measureDelay(clicks, [])).toBeNull();
    expect(measureDelay(clicks, clicks.map((t, i) => t + ((i * 7) % 12) * 0.04))).toBeNull();
    expect(measureDelay(clicks, clicks.slice(0, 5).map((t) => t + 0.1))).toBeNull();
  });
});
