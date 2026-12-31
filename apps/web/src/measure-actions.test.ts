import { validateEpartYaml } from '@epart/core';
import { describe, expect, it } from 'vitest';
import type { LoopConfig } from './audio/AudioEngine';
import { measureActions } from './measure-actions';

const doc = validateEpartYaml(`title: "Teste"
mode: study
instrument: bass_4_eadg
time: 4/4
tempo: { default: 100, min: 60, max: 180 }
measures:
${'  - { notes: "D2/1@A5" }\n'.repeat(4)}`).document!;

const range = (start: number, end: number, enabled = true): LoopConfig => ({
  enabled,
  startMeasure: start,
  endMeasure: end,
});
const WHOLE = range(0, 3);

/** The actions over a loop, and what they ask of the player, in order. */
function open(loop: LoopConfig, locked = false) {
  const asked: unknown[][] = [];
  const note =
    (name: string) =>
    (...args: unknown[]) =>
      void asked.push([name, ...args]);
  const actions = measureActions(
    doc,
    {
      loop,
      setLoop: note('loop'),
      seekMeasure: note('seek'),
      play: note('play'),
      stop: note('stop'),
    },
    locked,
  );
  return { actions, asked };
}

describe('measureActions', () => {
  it('tells the measures being repeated, but not when they are the whole piece', () => {
    expect(open(range(1, 2)).actions.repeated).toEqual({ start: 1, end: 2 });
    expect(open(WHOLE).actions.repeated).toBeNull();
    expect(open(range(1, 2, false)).actions.repeated).toBeNull();
  });

  it('repeats a stretch from its beginning, and lets go of it the second time', () => {
    const first = open(WHOLE);
    expect(first.actions.toggleRepeat({ start: 1, end: 2 })).toBe(true);
    expect(first.asked).toEqual([['loop', range(1, 2)], ['seek', 1]]);
    const second = open(range(1, 2));
    expect(second.actions.toggleRepeat({ start: 1, end: 2 })).toBe(false);
    expect(second.asked).toEqual([['loop', WHOLE]]);
  });

  it('lets go of a loop that leaves out the place it goes to, and only then', () => {
    const out = open(range(0, 1));
    out.actions.playFrom(2);
    expect(out.asked).toEqual([['loop', WHOLE], ['stop'], ['play', 2, { skipCountIn: true }]]);
    const inside = open(range(0, 1));
    // The third beat of the second measure
    inside.actions.seekTick((4 + 2) * 48);
    expect(inside.asked).toEqual([['seek', 1, 2]]);
  });

  it('plays a stretch over and over', () => {
    const { actions, asked } = open(WHOLE);
    actions.listen({ start: 2, end: 3 });
    expect(asked).toEqual([['loop', range(2, 3)], ['stop'], ['play', 2, { skipCountIn: true }]]);
  });

  it('does not take the loop from an assessment', () => {
    const { actions, asked } = open(range(1, 1), true);
    actions.click(2, false);
    actions.repeatAll();
    expect(actions.toggleRepeat({ start: 2, end: 2 })).toBe(false);
    expect(asked).toEqual([]);
  });
});
