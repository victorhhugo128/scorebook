import React from 'react';
import type { EpartDocument } from '@epart/core';
import { getHarmonicFunctionColor, type ThemeTokens } from '../theme';
import type { ScaffoldingSettings } from '../types/studies';

export interface ChordChartProps {
  document: EpartDocument;
  scaffolding: ScaffoldingSettings;
  theme: ThemeTokens;
  /** The props below only matter on screen; on paper nothing is playing. */
  activeMeasureIndex?: number;
  activeBeat?: number;
  isPlaying?: boolean;
  inSelection?: (measureIndex: number) => boolean;
  onMeasureClick?: (measureIndex: number, shiftKey: boolean) => void;
}

/** Real Book style grid with the chords of each measure. */
export const ChordChart: React.FC<ChordChartProps> = ({
  document,
  scaffolding,
  theme,
  activeMeasureIndex = -1,
  activeBeat = 0,
  isPlaying = false,
  inSelection,
  onMeasureClick,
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
      const activeBeatSlot = isCurrent
        ? Math.floor(activeBeat / document.time.beatUnitQuarter)
        : -1;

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
            <div className="score-measure-num" title={`Compasso ${measure.number}`}>
              {measure.number}
            </div>

            <div className="backing-chord-row">
              {measure.chords.length > 0 ? (
                measure.chords.map((seg, idx) => {
                  const segActive =
                    isCurrent &&
                    activeBeat >= seg.startBeat - 1e-4 &&
                    activeBeat < seg.startBeat + seg.durationBeats - 1e-4;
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
                      {scaffolding.showHarmonicFunction && fn && (
                        <div className="backing-scale-label">{fn.label}</div>
                      )}
                      {scaffolding.showChordsAndTips && seg.scale && (
                        <div className="backing-scale-label">{seg.scale}</div>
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
                    isCurrent && isPlaying && activeBeatSlot === bIdx ? ' active' : ''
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
