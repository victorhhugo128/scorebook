import React from 'react';

export interface LegendItem {
  label: string;
  color: string;
  /** Drawn on the instrument as a dashed ring. */
  isRing?: boolean;
  title?: string;
}

export interface InstrumentPanelProps {
  label: string;
  /** The current chord; left out in a piece without chords, for the rest to take a single line. */
  headline?: React.ReactNode;
  actions?: React.ReactNode;
  legend: readonly LegendItem[];
  /** In words, what is being played. */
  status?: React.ReactNode;
  /** The drawing of the instrument. */
  children: React.ReactNode;
}

/** What goes around the neck and the keyboard. */
export const InstrumentPanel: React.FC<InstrumentPanelProps> = ({
  label,
  headline,
  actions,
  legend,
  status,
  children,
}) => {
  const captions = (
    <div className="fretboard-legend">
      <div className="legend-items">
        {legend.map(({ label: name, color, isRing, title }) => (
          <span key={name} className="legend-item" title={title}>
            <span
              className="legend-swatch"
              style={isRing ? { border: `2px dashed ${color}` } : { background: color }}
            />
            {name}
          </span>
        ))}
      </div>
      {status && <span className="fretboard-status">{status}</span>}
    </div>
  );

  return (
    <section className="panel-card instrument-panel" aria-label={label}>
      <div className="instrument-panel-header">
        {headline ?? captions}
        {actions}
      </div>
      <div className="fretboard-svg-wrap">{children}</div>
      {headline && captions}
    </section>
  );
};
