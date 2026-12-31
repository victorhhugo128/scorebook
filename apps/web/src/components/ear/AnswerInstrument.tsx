import React, { useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  fretToMidi,
  midiToPitch,
  type InstrumentProfile,
  type PlacedNote,
  type StringName,
} from '@epart/core';
import { samePlace } from '../../ear/ear-marks';
import { PIANO_KEY_COLORS, useTheme, type ThemeTokens } from '../../theme';
import { buildPianoKeys } from '../KeyboardView';
import { MAX_DISPLAY_FRET, NeckSvg, useNeckGeometry } from '../Neck';

/** `given` came with the question, `picked` is an answer still to be judged. */
export type MarkTone = 'given' | 'picked' | 'right' | 'wrong';

export interface InstrumentMark extends PlacedNote {
  label: string;
  tone: MarkTone;
  /** Which notes of the phrase it is, from 1 on, when their order has to be shown. */
  turns?: readonly number[];
}

export interface AnswerInstrumentProps {
  instrument: InstrumentProfile;
  marks: readonly InstrumentMark[];
  /** Without it, the instrument only shows the marks. */
  onPick?: (note: PlacedNote) => void;
}

const TONE_LABELS: Record<MarkTone, string> = {
  given: 'dada',
  picked: 'sua resposta',
  right: 'certa',
  wrong: 'sua resposta, errada',
};

const markLabel = ({ label, turns, tone }: InstrumentMark) =>
  `${label}${turns ? ` (nota ${turns.join(' e ')})` : ''}: ${TONE_LABELS[tone]}`;

/** Whether a note that was wrong takes the place of one of the right answer, or the opposite. */
const sharesPlace = (mark: InstrumentMark, marks: readonly InstrumentMark[]) =>
  marks.some((m) => samePlace(m, mark) && (m.tone === 'wrong') !== (mark.tone === 'wrong'));

function toneColors(theme: ThemeTokens, tone: MarkTone): { fill: string; text: string } {
  const text =
    theme.mode === 'dark' ? theme.intervals.noteTextDark : theme.intervals.noteTextLight;
  switch (tone) {
    case 'given':
      return { fill: theme.intervals.root, text: theme.intervals.noteTextLight };
    case 'picked':
      return { fill: theme.intervals.active, text: theme.intervals.activeText };
    case 'right':
      return { fill: theme.ui.success, text };
    case 'wrong':
      return { fill: theme.ui.danger, text };
  }
}

/** Round for every note but the wrong ones, which are square: they do not depend on the color. */
const Mark: React.FC<{ x: number; y: number; mark: InstrumentMark; size?: number }> = ({
  x,
  y,
  mark,
  size = 13,
}) => {
  const { theme } = useTheme();
  const { fill, text } = toneColors(theme, mark.tone);
  return (
    <g pointerEvents="none">
      <title>{markLabel(mark)}</title>
      <rect
        x={x - size}
        y={y - size}
        width={size * 2}
        height={size * 2}
        rx={mark.tone === 'wrong' ? 3 : size}
        fill={fill}
        stroke={theme.intervals.activeStroke}
        strokeWidth={2}
      />
      <text
        x={x}
        y={mark.turns ? y + 1 : y + 4}
        textAnchor="middle"
        fill={text}
        fontFamily="JetBrains Mono, monospace"
        fontSize="10.5"
        fontWeight="800"
      >
        {mark.label}
      </text>
      {mark.turns && (
        <text
          x={x}
          y={y + 9.5}
          textAnchor="middle"
          fill={text}
          fontFamily="JetBrains Mono, monospace"
          fontSize="8"
          fontWeight="800"
        >
          {mark.turns.join(',')}
        </text>
      )}
    </g>
  );
};

/** Moves with the arrows, Home and End; null for the other keys. */
function step(
  key: string,
  { row, column }: { row: number; column: number },
  rows: number,
  columns: number,
): { row: number; column: number } | null {
  switch (key) {
    case 'ArrowLeft':
      return { row, column: Math.max(0, column - 1) };
    case 'ArrowRight':
      return { row, column: Math.min(columns - 1, column + 1) };
    case 'ArrowUp':
      return { row: Math.max(0, row - 1), column };
    case 'ArrowDown':
      return { row: Math.min(rows - 1, row + 1), column };
    case 'Home':
      return { row, column: 0 };
    case 'End':
      return { row, column: columns - 1 };
    default:
      return null;
  }
}

interface PickAreaProps {
  label: string;
  rows: number;
  columns: number;
  start: { row: number; column: number };
  /** Says where the cursor is. */
  describe: (cell: { row: number; column: number }) => string;
  onPick?: (cell: { row: number; column: number }) => void;
  /** Where the first note is, from 0 to 1, to bring it into view on narrow screens. */
  center: number;
  children: (cursor: { row: number; column: number } | null) => React.ReactNode;
}

/** Lets the notes be chosen with the keyboard: arrows to move, Enter or Space to play one. */
const PickArea: React.FC<PickAreaProps> = ({
  label,
  rows,
  columns,
  start,
  describe,
  onPick,
  center,
  children,
}) => {
  const [cursor, setCursor] = useState(start);
  const [focused, setFocused] = useState(false);
  const wrapRef = useRef<HTMLDivElement | null>(null);
  useLayoutEffect(() => {
    const wrap = wrapRef.current;
    if (wrap) wrap.scrollLeft = center * wrap.scrollWidth - wrap.clientWidth / 2;
  }, [center]);

  if (!onPick) {
    return (
      <div ref={wrapRef} className="fretboard-svg-wrap">
        {children(null)}
      </div>
    );
  }
  return (
    <div
      ref={wrapRef}
      className="fretboard-svg-wrap ear-pick-area"
      role="application"
      aria-label={`${label}. Setas para andar, Enter para tocar a nota.`}
      tabIndex={0}
      onFocus={(e) => setFocused(e.currentTarget.matches(':focus-visible'))}
      onBlur={() => setFocused(false)}
      onKeyDown={(e) => {
        if (e.ctrlKey || e.metaKey || e.altKey) return;
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          // The page has its own use for them
          e.stopPropagation();
          if (e.repeat) return;
          setFocused(true);
          onPick(cursor);
          return;
        }
        const next = step(e.key, cursor, rows, columns);
        if (!next) return;
        e.preventDefault();
        setFocused(true);
        setCursor(next);
      }}
    >
      {children(focused ? cursor : null)}
      <span className="visually-hidden" aria-live="polite">
        {focused ? describe(cursor) : ''}
      </span>
    </div>
  );
};

const AnswerNeck: React.FC<AnswerInstrumentProps> = ({ instrument, marks, onPick }) => {
  const { theme } = useTheme();
  const geometry = useNeckGeometry(instrument);
  const { stringsTopDown, stringSpacing, neckLeft, neckTop, fretEdges, getFretCenterX, getStringY } =
    geometry;
  const frets = Math.min(MAX_DISPLAY_FRET, instrument.frets);
  const first = marks[0]?.position;
  const noteAt = (string: StringName, fret: number): PlacedNote => ({
    midi: fretToMidi(instrument, string, fret),
    position: { string, fret },
  });

  return (
    <PickArea
      label={`Braço de ${instrument.label}`}
      rows={stringsTopDown.length}
      columns={frets + 1}
      start={{
        row: Math.max(0, stringsTopDown.findIndex((s) => s.name === first?.string)),
        column: first?.fret ?? 5,
      }}
      center={getFretCenterX(first?.fret ?? 0) / geometry.viewWidth}
      describe={({ row, column }) =>
        `${midiToPitch(stringsTopDown[row].openMidi + column)}, corda ${stringsTopDown[row].name}, casa ${column}`
      }
      onPick={onPick && (({ row, column }) => onPick(noteAt(stringsTopDown[row].name, column)))}
    >
      {(cursor) => (
        <NeckSvg
          geometry={geometry}
          label={`Braço de ${instrument.label}: ${marks.map(markLabel).join(', ')}`}
          activeStrings={new Set(marks.map((m) => m.position?.string))}
        >
          {onPick &&
            stringsTopDown.map(({ name }) =>
              Array.from({ length: frets + 1 }, (_, fret) => {
                const left = fret === 0 ? neckLeft : fretEdges[fret - 1];
                return (
                  <g key={`${name}-${fret}`} className="ear-pick" onClick={() => onPick(noteAt(name, fret))}>
                    <rect
                      x={left}
                      y={getStringY(name) - stringSpacing / 2}
                      width={fretEdges[fret] - left}
                      height={stringSpacing}
                      fill="transparent"
                    />
                    <circle
                      cx={getFretCenterX(fret)}
                      cy={getStringY(name)}
                      r={11}
                      fill={theme.intervals.active}
                    />
                  </g>
                );
              }),
            )}
          {marks.map(
            (mark, i) =>
              mark.position && (
                <Mark
                  key={i}
                  x={
                    getFretCenterX(mark.position.fret) +
                    (sharesPlace(mark, marks) ? (mark.tone === 'wrong' ? -13 : 13) : 0)
                  }
                  y={getStringY(mark.position.string)}
                  mark={mark}
                />
              ),
          )}
          {cursor && (
            <circle
              cx={getFretCenterX(cursor.column)}
              cy={neckTop + 17 + cursor.row * stringSpacing}
              r={17}
              fill="none"
              stroke={theme.ui.accent}
              strokeWidth={2.5}
              pointerEvents="none"
            />
          )}
        </NeckSvg>
      )}
    </PickArea>
  );
};

const KEYS_WIDTH = 1140;
const KEYS_TOP = 6;
const WHITE_HEIGHT = 150;
const BLACK_HEIGHT = 94;
/** C3 to C6: what the questions use, with keys large enough to touch. */
const KEYS_RANGE = { low: 48, high: 84 };

const AnswerKeyboard: React.FC<AnswerInstrumentProps> = ({ marks, onPick }) => {
  const { theme } = useTheme();
  const { low, high } = KEYS_RANGE;
  const keys = useMemo(() => buildPianoKeys(low, high, KEYS_WIDTH), [low, high]);

  return (
    <PickArea
      label="Teclado de piano"
      rows={1}
      columns={keys.length}
      start={{ row: 0, column: Math.max(0, (marks[0]?.midi ?? 60) - low) }}
      center={((marks[0]?.midi ?? low) - low) / (high - low)}
      describe={({ column }) => midiToPitch(low + column)}
      onPick={onPick && (({ column }) => onPick({ midi: low + column }))}
    >
      {(cursor) => (
        <svg
          viewBox={`0 0 ${KEYS_WIDTH} ${KEYS_TOP + WHITE_HEIGHT + 20}`}
          width="100%"
          style={{ display: 'block', minWidth: 740, maxHeight: 240 }}
          role="img"
          aria-label={`Teclado de piano: ${marks.map(markLabel).join(', ')}`}
        >
          {[...keys]
            // The black ones go over the white ones
            .sort((a, b) => Number(a.isBlack) - Number(b.isBlack))
            .map(({ midi, isBlack, x, width }) => {
              const height = isBlack ? BLACK_HEIGHT : WHITE_HEIGHT;
              const isCursor = cursor?.column === midi - low;
              return (
                <g
                  key={midi}
                  className={onPick ? 'ear-pick' : undefined}
                  onClick={onPick && (() => onPick({ midi }))}
                >
                  <rect
                    x={x}
                    y={KEYS_TOP}
                    width={width}
                    height={height}
                    rx={3}
                    fill={isBlack ? PIANO_KEY_COLORS.black : PIANO_KEY_COLORS.white}
                    stroke={isCursor ? theme.ui.accent : PIANO_KEY_COLORS.border}
                    strokeWidth={isCursor ? 4 : 0.8}
                  />
                  {onPick && (
                    <circle
                      cx={x + width / 2}
                      cy={KEYS_TOP + height - 18}
                      r={9}
                      fill={theme.intervals.active}
                    />
                  )}
                  {!isBlack && midi % 12 === 0 && (
                    <text
                      x={x + width / 2}
                      y={KEYS_TOP + WHITE_HEIGHT + 15}
                      textAnchor="middle"
                      fill={theme.fretboard.fretNumber}
                      fontFamily="JetBrains Mono, monospace"
                      fontSize="11"
                    >
                      {midiToPitch(midi)}
                    </text>
                  )}
                </g>
              );
            })}
          {marks.map((mark, i) => {
            const key = keys.find((k) => k.midi === mark.midi);
            return (
              key && (
                <Mark
                  key={i}
                  x={key.x + key.width / 2}
                  y={
                    KEYS_TOP +
                    (key.isBlack ? BLACK_HEIGHT : WHITE_HEIGHT) -
                    (mark.tone === 'wrong' && sharesPlace(mark, marks) ? 44 : 18)
                  }
                  mark={mark}
                  size={12}
                />
              )
            );
          })}
        </svg>
      )}
    </PickArea>
  );
};

/** The neck or the keyboard, to answer with notes and to show the answers. */
export const AnswerInstrument: React.FC<AnswerInstrumentProps> = (props) =>
  props.instrument.strings.length > 0 ? <AnswerNeck {...props} /> : <AnswerKeyboard {...props} />;
