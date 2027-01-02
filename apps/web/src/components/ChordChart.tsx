import React from 'react';
import type { EpartDocument } from '@epart/core';
import { usePlaybackValue } from '../hooks/usePlaybackValue';
import type { PlaybackStore } from '../playback-store';
import { chordIndexAt } from '../score-layout';
import { formatScale } from '../library';
import { getHarmonicFunctionColor, type ThemeTokens } from '../theme';
import type { ScaffoldingSettings } from '../types/studies';
import { positionLabel, voicingNotes } from '../voicing-text';
import { MeasureNumber } from './MeasureNumber';

export interface ChordChartProps {
  document: EpartDocument;
  scaffolding: ScaffoldingSettings;
  theme: ThemeTokens;
  /** Tells the notes the comping plays in each chord and, with the details on, their position. */
  showPositions?: boolean;
  /** The props below only matter on screen; on paper nothing is playing. */
  activeMeasureIndex?: number;
  /** Chord and beat of that measure, both from zero; -1 for none. */
  activeChordIndex?: number;
  activeBeatIndex?: number;
  inSelection?: (measureIndex: number) => boolean;
  onMeasureClick?: (measureIndex: number, shiftKey: boolean) => void;
  onPlayFrom?: (measureIndex: number) => void;
}

/** Real Book style grid with the chords of each measure. */
export const ChordChart: React.FC<ChordChartProps> = ({
  document,
  scaffolding,
  theme,
  showPositions = false,
  activeMeasureIndex = -1,
  activeChordIndex = -1,
  activeBeatIndex = -1,
  inSelection,
  onMeasureClick,
  onPlayFrom,
}) => (
  <div
    className={`backing-chart-grid${
      document.measures.length >= 8 ? ' is-realbook-4col' : ''
    }`}
  >
    {document.measures.map((measure) => {
      const isCurrent = measure.index === activeMeasureIndex;
      const inLoop = inSelection?.(measure.index);
      const beatCount = document.time.numerator;

      return (
        <React.Fragment key={measure.index}>
          {measure.section && (
            <div className="backing-section-divider">
              <span className="backing-section-tag">{measure.section}</span>
            </div>
          )}
          <div
            data-measure={measure.index}
            className={`backing-measure-cell${inLoop ? ' in-loop' : ''}${
              isCurrent ? ' is-current' : ''
            }`}
            onClick={(e) => onMeasureClick?.(measure.index, e.shiftKey)}
          >
            <MeasureNumber index={measure.index} number={measure.number} onPlayFrom={onPlayFrom} />

            <div className="backing-chord-row">
              {measure.chords.length > 0 ? (
                measure.chords.map((seg, idx) => {
                  const segActive = isCurrent && idx === activeChordIndex;
                  const fn = seg.harmonicFunction;
                  const fnColor = fn
                    ? getHarmonicFunctionColor(theme, fn.category)
                    : undefined;
                  return (
                    <div key={idx} className="backing-chord-item">
                      <div className="backing-chord-headline">
                        <div
                          className={`backing-chord-symbol${
                            segActive ? ' active-chord' : ''
                          }`}
                        >
                          {seg.symbol}
                        </div>
                        {scaffolding.showHarmonicFunction && fn && fnColor && (
                          <span
                            className="roman-numeral"
                            style={{ color: fnColor }}
                            title={`${fn.roman} · ${fn.label}: ${fn.description}`}
                          >
                            {fn.roman}
                          </span>
                        )}
                      </div>
                      {scaffolding.showChordDetails && fn && (
                        <div className="backing-scale-label">{fn.label}</div>
                      )}
                      {scaffolding.showChordDetails && seg.scale && (
                        <div className="backing-scale-label">{formatScale(seg.scale)}</div>
                      )}
                      {showPositions && seg.voicing.length > 0 && (
                        <div
                          className="backing-voicing"
                          title="Posição e notas da cama harmônica, do grave para o agudo"
                        >
                          {scaffolding.showChordDetails && <span>{positionLabel(seg)}</span>}
                          <span>{voicingNotes(seg)}</span>
                        </div>
                      )}
                    </div>
                  );
                })
              ) : (
                <div className="backing-chord-symbol">—</div>
              )}
            </div>

            <div
              className="backing-beats-bar"
              style={{ gridTemplateColumns: `repeat(${beatCount}, 1fr)` }}
            >
              {Array.from({ length: beatCount }, (_, bIdx) => (
                <div
                  key={bIdx}
                  className={`backing-beat-pip${
                    isCurrent && activeBeatIndex === bIdx ? ' active' : ''
                  }`}
                />
              ))}
            </div>

            {scaffolding.showChordsAndTips && measure.tip && (
              <div className="backing-tip">{measure.tip}</div>
            )}
          </div>
        </React.Fragment>
      );
    })}
  </div>
);

export type LiveChordChartProps = Omit<
  ChordChartProps,
  'activeMeasureIndex' | 'activeChordIndex' | 'activeBeatIndex'
> & { playback: PlaybackStore };

/** The chart on screen, which follows the music beat by beat. */
export const LiveChordChart: React.FC<LiveChordChartProps> = ({ playback, ...chart }) => {
  const { measures, time } = chart.document;
  return (
    <ChordChart
      {...chart}
      activeMeasureIndex={usePlaybackValue(playback, (now) => now.currentMeasureIndex)}
      activeChordIndex={usePlaybackValue(playback, ({ currentMeasureIndex, currentBeat }) =>
        chordIndexAt(measures[currentMeasureIndex]?.chords ?? [], currentBeat),
      )}
      activeBeatIndex={usePlaybackValue(playback, ({ status, currentBeat }) =>
        status === 'playing' ? Math.floor(currentBeat / time.beatUnitQuarter) : -1,
      )}
    />
  );
};
