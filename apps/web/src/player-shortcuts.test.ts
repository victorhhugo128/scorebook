import { describe, expect, it } from 'vitest';
import { runShortcut, shortcutLabels, type ShortcutTargets } from './player-shortcuts';
import { shortcutEdit } from './review-shortcuts';

type Player = ShortcutTargets['playback'];

interface Situation {
  playing?: boolean;
  player?: Partial<Player>;
  assessment?: Partial<NonNullable<ShortcutTargets['assessment']>>;
  inLab?: boolean;
}

/** Presses a key and tells what was asked for, and whether the browser was kept from using it. */
function press(
  key: string,
  { playing = false, player, assessment, inLab }: Situation = {},
  event: Partial<KeyboardEvent> = {},
) {
  const asked: unknown[][] = [];
  const note =
    (name: string) =>
    (...args: unknown[]) =>
      void asked.push([name, ...args]);
  let taken = false;
  const playback = {
    store: { get: () => ({ status: playing ? 'playing' : 'paused' }) },
    bpm: 100,
    timeScale: 1,
    countIn: true,
    loop: { enabled: true, startMeasure: 1, endMeasure: 2 },
    mixer: { muteBass: false },
    play: note('play'),
    togglePlayPause: note('toggle'),
    stop: note('stop'),
    setBpm: note('bpm'),
    setTimeScale: note('scale'),
    setCountIn: note('countIn'),
    setLoop: note('loop'),
    setMixer: note('mixer'),
    ...player,
  } as unknown as Player;
  runShortcut(
    {
      key,
      code: key === ' ' ? 'Space' : '',
      shiftKey: false,
      target: null,
      preventDefault: () => (taken = true),
      ...event,
    } as KeyboardEvent,
    {
      playback,
      assessment: assessment && {
        phase: 'ready',
        isBusy: false,
        locksTempo: false,
        start: note('start'),
        stop: note('end'),
        ...assessment,
      },
      generate: inLab ? note('generate') : undefined,
    },
  );
  return { asked, taken };
}

const NOTHING = { asked: [], taken: false };
const ONLY_TAKEN = { asked: [], taken: true };
const on = (tagName: string, type?: string) => ({
  target: { tagName, type } as unknown as EventTarget,
});

describe('shortcuts of the player', () => {
  it('play and pause, skipping the count-in only to begin', () => {
    expect(press(' ').asked).toEqual([['toggle']]);
    const shift = { shiftKey: true };
    expect(press(' ', {}, shift).asked).toEqual([['play', undefined, { skipCountIn: true }]]);
    expect(press(' ', { playing: true }, shift).asked).toEqual([['toggle']]);
  });

  it('do not play between the passes of a training, nor let the page scroll', () => {
    const between = { assessment: { isBusy: true, locksTempo: true } };
    expect(press(' ', between)).toEqual(ONLY_TAKEN);
    expect(press(' ', between, { shiftKey: true })).toEqual(ONLY_TAKEN);
    expect(press(' ', { ...between, playing: true }).asked).toEqual([['toggle']]);
  });

  it('leave tempo and loop to the assessment that uses them', () => {
    const locked = { assessment: { locksTempo: true } };
    for (const key of ['h', 'D', 'l', '[', ']']) expect(press(key, locked)).toEqual(ONLY_TAKEN);
    for (const key of ['r', 'c', 'm']) expect(press(key, locked).asked).toHaveLength(1);
    for (const key of ['h', 'D', 'l', '[', ']']) {
      expect(press(key, { assessment: {} }).asked).toHaveLength(1);
    }
  });

  it('end a calibration, and not only its clicks', () => {
    expect(press('r').asked).toEqual([['stop']]);
    const calibrating = { assessment: { phase: 'calibrating', isBusy: true } } as const;
    expect(press('r', calibrating).asked).toEqual([['end']]);
  });

  it('exist only in their place, once for each time the key goes down', () => {
    expect(press('g')).toEqual(NOTHING);
    expect(press('G', { inLab: true }).asked).toEqual([['generate']]);
    expect(press('g', { inLab: true }, { repeat: true })).toEqual(ONLY_TAKEN);
    expect(press('a')).toEqual(NOTHING);
    expect(press('a', { assessment: {} }).asked).toEqual([['start']]);
    expect(press('a', { assessment: { isBusy: true } }).asked).toEqual([['end']]);
    expect(press('a', { assessment: { phase: 'opening' } })).toEqual(ONLY_TAKEN);
  });

  it('do not switch back and forth while the key is held, nor let the page scroll', () => {
    for (const key of [' ', 'h', 'd', 'c', 'l', 'm']) {
      expect(press(key, {}, { repeat: true })).toEqual(ONLY_TAKEN);
    }
    expect(press(' ', {}, { repeat: true, shiftKey: true })).toEqual(ONLY_TAKEN);
    // The tempo does go on while its keys are held
    expect(press(']', {}, { repeat: true }).asked).toEqual([['bpm', 105]]);
  });

  it('are left to what is in focus, and to the browser with other keys', () => {
    for (const tag of ['INPUT', 'TEXTAREA', 'SELECT']) {
      expect(press('m', {}, on(tag))).toEqual(NOTHING);
    }
    expect(press(' ', {}, on('BUTTON'))).toEqual(NOTHING);
    expect(press('m', {}, on('BUTTON')).taken).toBe(true);
    for (const held of ['ctrlKey', 'metaKey', 'altKey']) {
      expect(press('c', {}, { [held]: true })).toEqual(NOTHING);
    }
  });

  it('are heard on a slider, and on a checkbox only the ones it has no use for', () => {
    for (const type of ['range', 'checkbox']) {
      expect(press('m', {}, on('INPUT', type)).asked).toHaveLength(1);
    }
    expect(press(' ', {}, on('INPUT', 'range')).asked).toEqual([['toggle']]);
    expect(press(' ', {}, on('INPUT', 'checkbox'))).toEqual(NOTHING);
    for (const type of ['number', 'text']) {
      expect(press('m', {}, on('INPUT', type))).toEqual(NOTHING);
      expect(press(' ', {}, on('INPUT', type))).toEqual(NOTHING);
    }
  });

  it('never want a key that changes the notes under review', () => {
    const keys = ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Enter', 'Delete', 'Backspace', 't'];
    for (const shiftKey of [false, true]) {
      for (const key of keys) {
        expect(press(key, { inLab: true, assessment: {} }, { shiftKey })).toEqual(NOTHING);
      }
      for (const key of ' r[]hdclmga') expect(shortcutEdit(key, shiftKey, 'sixteenth')).toBeNull();
    }
  });

  it('are listed by place', () => {
    const everywhere = shortcutLabels().map(([keys]) => keys);
    expect(everywhere).toEqual(['Espaço', 'Shift + Espaço', 'R', '[  ]', 'H', 'D', 'C', 'L', 'M']);
    expect(shortcutLabels('live-lab').map(([keys]) => keys)).toEqual([...everywhere, 'G']);
    expect(shortcutLabels('assessment').map(([keys]) => keys)).toEqual([...everywhere, 'A']);
  });
});
