import React from 'react';
import { Icon } from './Icon';

export interface MeasureNumberProps {
  index: number;
  number: number;
  /** Plays from this measure; left out on paper and while the music cannot be moved. */
  onPlayFrom?: (index: number) => void;
}

/** The number of a measure, which turns into a play button under the pointer. */
export const MeasureNumber: React.FC<MeasureNumberProps> = ({ index, number, onPlayFrom }) =>
  onPlayFrom ? (
    <button
      type="button"
      className="score-measure-num"
      // One per measure is too many stops for the Tab key; the menu of the measure does the same
      tabIndex={-1}
      title="Tocar daqui"
      aria-label={`Tocar do compasso ${number}`}
      onClick={(e) => {
        // Around it, a click picks the measure
        e.stopPropagation();
        onPlayFrom(index);
      }}
    >
      <span>{number}</span>
      <Icon name="play" size={12} />
    </button>
  ) : (
    <span className="score-measure-num" title={`Compasso ${number}`}>
      {number}
    </span>
  );
