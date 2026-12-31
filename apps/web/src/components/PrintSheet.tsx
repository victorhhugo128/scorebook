import React, { useEffect, useMemo, useRef } from 'react';
import { createPortal } from 'react-dom';
import type { EpartDocument } from '@epart/core';
import { formatKey, LEVEL_LABELS } from '../library';
import { measureWidths } from '../draw-measure';
import { layoutScoreRows, rowScale, showsAsChart } from '../score-layout';
import { PRINT_THEME, themeVariables } from '../theme';
import type { ScaffoldingSettings } from '../types/studies';
import { ChordChart } from './ChordChart';
import { SingleMeasureSvg } from './ScoreView';

export interface PrintJob {
  id: number;
  document: EpartDocument;
  /** What to show on the notes and measures, as chosen on screen. */
  scaffolding: ScaffoldingSettings;
}

/** Width between the margins of an A4 page (see `@page`), in CSS pixels. */
const PAGE_WIDTH = 700;
/** Brings the notes from screen size to the size of printed music. */
const SCALE = 0.7;

/** Width of a row of measures, in the size they are drawn. */
const ROW_WIDTH = PAGE_WIDTH / SCALE;

const SHEET_STYLE = { ...themeVariables(PRINT_THEME), width: PAGE_WIDTH } as React.CSSProperties;

/** The whole study on paper. Opens the print dialog, where it can be saved as a PDF. */
export const PrintSheet: React.FC<{ job: PrintJob; onDone: () => void }> = ({ job, onDone }) => {
  const { document: doc, scaffolding } = job;
  const sheetRef = useRef<HTMLDivElement | null>(null);
  const rows = useMemo(
    () => layoutScoreRows(doc, ROW_WIDTH, measureWidths(doc, scaffolding)),
    [doc, scaffolding],
  );

  useEffect(() => {
    let cancelled = false;
    const page = window.document;
    const pageTitle = page.title;
    window.addEventListener('afterprint', onDone);

    // Measuring makes the browser ask for the fonts that only the sheet uses
    sheetRef.current?.getBoundingClientRect();
    void page.fonts.ready.then(() => {
      if (cancelled) return;
      // Browsers suggest the page title as the name of the PDF
      page.title = doc.title;
      window.print();
    });

    return () => {
      cancelled = true;
      page.title = pageTitle;
      window.removeEventListener('afterprint', onDone);
    };
  }, [doc, onDone]);

  const summary = [
    doc.instrumentProfile.label,
    ...(doc.key ? [formatKey(doc.key)] : []),
    doc.time.raw,
    `${doc.tempo.default} BPM`,
    ...(doc.level ? [LEVEL_LABELS[doc.level]] : []),
  ].join(' · ');

  return createPortal(
    <div ref={sheetRef} className="print-sheet" style={SHEET_STYLE} aria-hidden="true">
      <header className="print-header">
        <h1 className="page-title">{doc.title}</h1>
        <p className="page-summary">{summary}</p>
      </header>

      <div style={{ zoom: SCALE }}>
        {showsAsChart(doc, scaffolding) ? (
          <ChordChart document={doc} scaffolding={scaffolding} theme={PRINT_THEME} />
        ) : (
          rows.map((row) => (
            <div key={row[0].measure.index} className="print-row">
              <div className="print-row-measures" style={{ zoom: rowScale(row, ROW_WIDTH) }}>
                {row.map(({ measure, width }, column) => (
                  <SingleMeasureSvg
                    key={measure.index}
                    document={doc}
                    measure={measure}
                    isFirstInRow={column === 0}
                    isLastInRow={column === row.length - 1}
                    measureWidth={width}
                    scaffolding={scaffolding}
                    theme={PRINT_THEME}
                  />
                ))}
              </div>
              {scaffolding.showChordsAndTips && row.some(({ measure }) => measure.tip) && (
                <div className="print-row-measures">
                  {row.map(({ measure, width }) => (
                    <p
                      key={measure.index}
                      className="print-tip"
                      style={{ width: width * rowScale(row, ROW_WIDTH) }}
                    >
                      {measure.tip}
                    </p>
                  ))}
                </div>
              )}
            </div>
          ))
        )}
      </div>
    </div>,
    window.document.body,
  );
};
