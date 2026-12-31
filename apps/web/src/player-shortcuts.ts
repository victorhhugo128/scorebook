import { clampBpm } from './audio/tempo';
import type { Assessment } from './hooks/useAssessment';
import type { UsePlaybackReturn } from './hooks/usePlayback';

/** What the keys act on, as it is when they are pressed. */
export interface ShortcutTargets {
  playback: Pick<
    UsePlaybackReturn,
    | 'store'
    | 'play'
    | 'togglePlayPause'
    | 'stop'
    | 'bpm'
    | 'setBpm'
    | 'timeScale'
    | 'setTimeScale'
    | 'countIn'
    | 'setCountIn'
    | 'loop'
    | 'setLoop'
    | 'mixer'
    | 'setMixer'
  >;
  /** Only while the assessment is open. */
  assessment?: Pick<Assessment, 'phase' | 'isBusy' | 'locksTempo' | 'start' | 'stop'>;
  /** Draws another progression. Only in the Toque Livre. */
  generate?: () => void;
}

/** Where a key that is not of every player exists. */
export type ShortcutPlace = 'live-lab' | 'assessment';

interface Shortcut {
  /** `Space`, wherever it is on the keyboard, or what the key writes, in lower case. */
  key: string;
  /** Undefined when Shift makes no difference. */
  shift?: boolean;
  /** Without it, the key exists wherever there is a player. Elsewhere it is left to the browser. */
  only?: ShortcutPlace;
  /** When this is false, the key is still taken from the browser, but does nothing. */
  when?: (now: ShortcutTargets) => boolean;
  /** Holding the key down does not do it again. The key is still taken from the browser. */
  once?: boolean;
  run: (now: ShortcutTargets) => void;
  /** How the list of shortcuts shows it. A key without this is in the line of another. */
  label?: readonly [keys: string, action: string];
}

const isPlaying = ({ playback }: ShortcutTargets) => playback.store.get().status === 'playing';

/** Between the passes of a training there is nothing to pause, and playing would mix them up. */
const canPlayOrPause = (now: ShortcutTargets) => !now.assessment?.isBusy || isPlaying(now);

/** An assessment keeps tempo and loop to itself while it uses them. */
const isTempoFree = ({ assessment }: ShortcutTargets) => !assessment?.locksTempo;

/**
 * Every key of the player, to practice without letting go of the instrument. The keys that change
 * the notes under review are not here: they are of `NoteReviewPanel`, which knows what is selected
 * and has other rules for what is in focus. The two never want the same key, so it does not matter
 * which one hears it first.
 */
const SHORTCUTS: readonly Shortcut[] = [
  {
    key: 'Space',
    shift: false,
    once: true,
    when: canPlayOrPause,
    run: ({ playback }) => playback.togglePlayPause(),
    label: ['Espaço', 'Tocar ou pausar'],
  },
  {
    key: 'Space',
    shift: true,
    once: true,
    when: canPlayOrPause,
    run: (now) => {
      if (isPlaying(now)) now.playback.togglePlayPause();
      else now.playback.play(undefined, { skipCountIn: true });
    },
    label: ['Shift + Espaço', 'Tocar sem contagem'],
  },
  {
    key: 'r',
    run: ({ playback, assessment }) => {
      // Its clicks are not of the music, and it would wait for notes until they were over
      if (assessment?.phase === 'calibrating') assessment.stop();
      else playback.stop();
    },
    label: ['R', 'Parar e voltar ao início'],
  },
  {
    key: '[',
    when: isTempoFree,
    run: ({ playback }) => playback.setBpm(clampBpm(playback.bpm - 5)),
    label: ['[  ]', 'BPM −5 / +5'],
  },
  {
    key: ']',
    when: isTempoFree,
    run: ({ playback }) => playback.setBpm(clampBpm(playback.bpm + 5)),
  },
  {
    key: 'h',
    once: true,
    when: isTempoFree,
    run: ({ playback }) => playback.setTimeScale(playback.timeScale === 0.5 ? 1 : 0.5),
    label: ['H', 'Metade do tempo'],
  },
  {
    key: 'd',
    once: true,
    when: isTempoFree,
    run: ({ playback }) => playback.setTimeScale(playback.timeScale === 2 ? 1 : 2),
    label: ['D', 'Dobro do tempo'],
  },
  {
    key: 'c',
    once: true,
    run: ({ playback }) => playback.setCountIn(!playback.countIn),
    label: ['C', 'Contagem inicial'],
  },
  {
    key: 'l',
    once: true,
    when: isTempoFree,
    run: ({ playback: { loop, setLoop } }) => setLoop({ ...loop, enabled: !loop.enabled }),
    label: ['L', 'Loop'],
  },
  {
    key: 'm',
    once: true,
    run: ({ playback: { mixer, setMixer } }) => setMixer({ ...mixer, muteBass: !mixer.muteBass }),
    label: ['M', 'Mutar o instrumento'],
  },
  {
    key: 'g',
    only: 'live-lab',
    once: true,
    run: ({ generate }) => generate?.(),
    label: ['G', 'Gerar outra progressão'],
  },
  {
    key: 'a',
    only: 'assessment',
    once: true,
    run: ({ assessment }) => {
      if (assessment?.isBusy) assessment.stop();
      else if (assessment?.phase === 'ready') assessment.start();
    },
    label: ['A', 'Começar ou parar a avaliação'],
  },
];

/** The lines of the list of shortcuts: those of every player, and those of the place, if any. */
export const shortcutLabels = (place?: ShortcutPlace) =>
  SHORTCUTS.flatMap(({ label, only }) => (label && (!only || only === place) ? [label] : []));

/** Whether what is in focus has a use of its own for the key. */
function isTaken(target: HTMLElement | null, key: string): boolean {
  if (!target) return false;
  const { tagName, isContentEditable } = target;
  const { type } = target as HTMLInputElement;
  // A slider only uses the arrows and the like, and keeps the focus after the mouse lets go of it
  if (tagName === 'INPUT' && type === 'range') return false;
  // Space already activates these
  if (['BUTTON', 'SUMMARY'].includes(tagName) || (tagName === 'INPUT' && type === 'checkbox')) {
    return key === 'Space';
  }
  return isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(tagName);
}

/** Does what the key asks for, if it is one of the player's. */
export function runShortcut(e: KeyboardEvent, now: ShortcutTargets): void {
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  const key = e.code === 'Space' ? 'Space' : e.key.toLowerCase();
  if (isTaken(e.target as HTMLElement | null, key)) return;

  const exists = { 'live-lab': now.generate, assessment: now.assessment };
  const shortcut = SHORTCUTS.find(
    ({ key: wanted, shift, only }) =>
      wanted === key &&
      (shift === undefined || shift === e.shiftKey) &&
      (!only || exists[only]),
  );
  if (!shortcut) return;
  e.preventDefault();
  if (shortcut.once && e.repeat) return;
  if (shortcut.when?.(now) ?? true) shortcut.run(now);
}
