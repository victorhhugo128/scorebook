import React from 'react';
import type { ValidationIssue } from '@epart/core';
import { Icon } from './Icon';
import { Popover } from './Popover';

export interface StudyWarningsProps {
  warnings: readonly ValidationIssue[];
  /** Brings a measure, counted from 0, into view. */
  onGoToMeasure: (index: number) => void;
}

/** Short tips about the fingering, out of the way until they are asked for. */
export const StudyWarnings: React.FC<StudyWarningsProps> = ({ warnings, onGoToMeasure }) => (
  <Popover
    label="Avisos de digitação"
    title="Avisos de digitação"
    buttonClassName="btn btn-warning"
    trigger={
      <>
        <Icon name="warning" />
        {warnings.length === 1 ? '1 aviso' : `${warnings.length} avisos`}
      </>
    }
  >
    {(close) => (
      <ul className="warning-list">
        {warnings.map(({ measure, message, suggestion }, idx) => (
          <li key={idx}>
            {measure !== undefined && (
              <button
                type="button"
                className="btn"
                title="Ver na partitura"
                onClick={() => {
                  close();
                  onGoToMeasure(measure - 1);
                }}
              >
                Compasso {measure}
              </button>
            )}
            <span>
              {message}{' '}
              {/* The same tip is not repeated line after line */}
              {suggestion !== warnings[idx - 1]?.suggestion && <small>{suggestion}</small>}
            </span>
          </li>
        ))}
      </ul>
    )}
  </Popover>
);
