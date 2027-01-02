import { useCallback, useEffect, useState } from 'react';
import type { EpartDocument } from '@epart/core';
import type { LoopConfig } from '../audio/AudioEngine';
import type { MeasureRange } from '../parts';
import { practiceStore } from '../practice-store';
import { openingLoop } from '../study-settings';
import type { UsePlaybackReturn } from './usePlayback';

interface Opening {
  studyId: string;
  stretch: MeasureRange | null;
}

const sameLoop = (a: LoopConfig, b: LoopConfig) =>
  a.enabled === b.enabled && a.startMeasure === b.startMeasure && a.endMeasure === b.endMeasure;

/**
 * Gives a function to call along with going to a study, to have it open with a stretch in the loop.
 * The loop saved for the study stays as it was, and comes back when it is opened without a stretch.
 * Must come after `usePlayback` and `useStudyTools`, whose effects load the study and may move it.
 */
export function useStretch(
  studyId: string | null,
  document: EpartDocument | null,
  playback: UsePlaybackReturn,
): (studyId: string, stretch: MeasureRange | null) => void {
  const [opening, setOpening] = useState<Opening | null>(null);
  const { loop: current, seekMeasure, tryOut } = playback;

  useEffect(() => {
    // The study asked for may not have opened; what it would repeat is of no use to another
    if (!opening || opening.studyId !== studyId || !document) return;
    const stored = practiceStore().get().settings[studyId]?.value ?? {};
    const loop = openingLoop(document, stored, opening.stretch);
    tryOut({ loop });
    seekMeasure(loop.enabled ? loop.startMeasure : 0);
    // Only once for each time it is asked
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [opening]);

  return useCallback(
    (id, stretch) => {
      if (id === studyId && document) {
        const stored = practiceStore().get().settings[id]?.value ?? {};
        // Already as asked: going on with it does not lose the place
        if (sameLoop(current, openingLoop(document, stored, stretch))) return;
      }
      setOpening({ studyId: id, stretch });
    },
    [studyId, document, current],
  );
}
