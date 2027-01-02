import React from 'react';
import type { ChordSegment } from '@epart/core';
import { formatScale } from '../library';
import { getHarmonicFunctionColor, useTheme } from '../theme';

export interface ChordHeadlineProps {
  chord?: ChordSegment;
  /** Left out while the chord is not about to change. */
  nextChord?: ChordSegment;
  isApproaching?: boolean;
  showFunction: boolean;
}

/** The current chord, its role in the key and what comes next, in one line. */
export const ChordHeadline: React.FC<ChordHeadlineProps> = ({
  chord,
  nextChord,
  isApproaching = false,
  showFunction,
}) => {
  const { theme } = useTheme();
  if (!chord) return <div className="chord-headline" />;
  const fn = showFunction ? chord.harmonicFunction : undefined;
  const nextFn = showFunction ? nextChord?.harmonicFunction : undefined;

  return (
    <div className="chord-headline">
      <strong className="chord-headline-symbol">{chord.symbol}</strong>
      {fn && (
        <span
          className="roman-numeral"
          style={{ color: getHarmonicFunctionColor(theme, fn.category) }}
        >
          {fn.roman}
        </span>
      )}
      <span className="chord-headline-text" title={fn?.description}>
        {[chord.scale && formatScale(chord.scale), fn?.label, fn?.description].filter(Boolean).join(' · ')}
      </span>
      {nextChord && (
        <span className={`chord-headline-next${isApproaching ? ' is-approaching' : ''}`}>
          Próximo: <strong>{nextChord.symbol}</strong>
          {nextFn ? ` (${nextFn.roman})` : ''}
        </span>
      )}
    </div>
  );
};
