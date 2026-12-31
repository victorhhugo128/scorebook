import { measureTicks, TICKS_PER_QUARTER, type EpartDocument } from '@epart/core';
import type { UsePlaybackReturn } from './hooks/usePlayback';
import { loopAfterClick } from './loop-selection';
import type { MeasureRange } from './parts';

/** What the score, the parts and the menus ask of the music: where it goes and what it repeats. */
export interface MeasureActions {
  /** The measures being repeated, when they are not the whole piece. */
  repeated: MeasureRange | null;
  /** A click on a measure of the score, which picks one or both ends of the loop. */
  click: (index: number, shiftKey: boolean) => void;
  /** Leaves the music where it is. */
  repeat: (range: MeasureRange) => void;
  repeatAll: () => void;
  /** Goes to the measures and repeats them, or lets go of them. Says whether it is there now. */
  toggleRepeat: (range: MeasureRange) => boolean;
  seek: (index: number) => void;
  /** Takes the music to a place inside a measure, letting go of a loop that leaves it out. */
  seekTick: (tick: number) => void;
  /** The same, playing from the beginning of the measure. */
  playFrom: (index: number) => void;
  /** Plays the measures over and over, from the first one. */
  listen: (range: MeasureRange) => void;
}

export function measureActions(
  doc: EpartDocument | null,
  playback: Pick<UsePlaybackReturn, 'loop' | 'setLoop' | 'seekMeasure' | 'play' | 'stop'>,
  /** The loop belongs to an assessment for now. */
  locked: boolean,
): MeasureActions {
  const { loop } = playback;
  const last = doc ? Math.max(0, doc.measures.length - 1) : 0;
  const repeated =
    doc && loop.enabled && (loop.startMeasure > 0 || loop.endMeasure < last)
      ? { start: loop.startMeasure, end: loop.endMeasure }
      : null;

  const repeat = ({ start, end }: MeasureRange) =>
    playback.setLoop({ enabled: true, startMeasure: start, endMeasure: end });
  const repeatAll = () => {
    if (doc && !locked) repeat({ start: 0, end: last });
  };
  const letGoIfOut = (index: number) => {
    if (loop.enabled && (index < loop.startMeasure || index > loop.endMeasure)) repeatAll();
  };

  return {
    repeated,
    click: (index, shiftKey) => {
      if (!doc || locked) return;
      const next = loopAfterClick(loop, index, doc.measures.length, shiftKey);
      playback.setLoop(next);
      // Clicking the only measure picked lets go of it, and the music goes on from where it is
      const wasOnlyThis = loop.startMeasure === index && loop.endMeasure === index;
      if (!shiftKey && !wasOnlyThis) playback.seekMeasure(next.startMeasure);
    },
    repeat,
    repeatAll,
    toggleRepeat: (range) => {
      if (locked) return false;
      if (repeated?.start === range.start && repeated.end === range.end) {
        repeatAll();
        return false;
      }
      repeat(range);
      playback.seekMeasure(range.start);
      return true;
    },
    seek: (index) => playback.seekMeasure(index),
    seekTick: (tick) => {
      if (!doc) return;
      const size = measureTicks(doc.time);
      const index = Math.floor(tick / size);
      letGoIfOut(index);
      playback.seekMeasure(index, (tick % size) / TICKS_PER_QUARTER);
    },
    playFrom: (index) => {
      letGoIfOut(index);
      playback.stop();
      playback.play(index, { skipCountIn: true });
    },
    listen: (range) => {
      repeat(range);
      playback.stop();
      playback.play(range.start, { skipCountIn: true });
    },
  };
}

export const scrollToMeasure = (index: number) =>
  window.document
    .querySelector(`.score-card [data-measure="${index}"]`)
    ?.scrollIntoView({ block: 'center', behavior: 'smooth' });
