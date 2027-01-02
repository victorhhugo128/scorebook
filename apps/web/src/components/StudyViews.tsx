import React from 'react';
import type { EpartDocument } from '@epart/core';
import type { ScoreVerdicts } from '../hooks/useAssessment';
import type { UsePlaybackReturn } from '../hooks/usePlayback';
import type { MeasureActions } from '../measure-actions';
import type { ScaffoldingSettings } from '../types/studies';
import { FretboardView } from './FretboardView';
import { KeyboardView } from './KeyboardView';
import { ScoreView, type ScorePlace, type ScoreReview } from './ScoreView';

export interface StudyViewsProps {
  document: EpartDocument;
  playback: UsePlaybackReturn;
  measures: MeasureActions;
  scaffolding: ScaffoldingSettings;
  onMenu: (place: ScorePlace) => void;
  showPositions?: boolean;
  chartHint?: string;
  review?: ScoreReview;
  verdicts?: ScoreVerdicts;
  /** Puts the instrument under the score, where the page can keep it in sight (`usePinnedPanels`). */
  scoreFirst?: boolean;
  /** Goes right above the score. */
  children?: React.ReactNode;
}

/** The instrument and the score that follow the music, the same in a study and in the Toque Livre. */
export const StudyViews: React.FC<StudyViewsProps> = ({
  document,
  playback,
  measures,
  scaffolding,
  onMenu,
  showPositions,
  chartHint,
  review,
  verdicts,
  scoreFirst = false,
  children,
}) => {
  const { store, loop } = playback;
  const Instrument = document.instrumentProfile.family === 'piano' ? KeyboardView : FretboardView;
  const instrument = scaffolding.showFretboard && (
    <Instrument document={document} playback={store} scaffolding={scaffolding} />
  );
  return (
    <>
      {!scoreFirst && instrument}
      {children}
      <ScoreView
        document={document}
        scaffolding={scaffolding}
        playback={store}
        loopEnabled={loop.enabled}
        loopStart={loop.startMeasure}
        loopEnd={loop.endMeasure}
        onMeasureClick={measures.click}
        onMenu={onMenu}
        onResetLoop={measures.repeatAll}
        showPositions={showPositions}
        chartHint={chartHint}
        review={review}
        verdicts={verdicts}
      />
      {scoreFirst && instrument}
    </>
  );
};
