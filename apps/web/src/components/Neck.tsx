import React, { useMemo } from 'react';
import type { InstrumentProfile, StringName, StringSpec } from '@epart/core';
import { useTheme } from '../theme';

export const MAX_DISPLAY_FRET = 20;
const INLAY_FRETS = new Set([3, 5, 7, 9, 15, 17, 19]);

function buildFretEdges(startX: number, totalWidth: number, maxFret: number): number[] {
  const weights: number[] = [];
  let sum = 0;
  for (let f = 1; f <= maxFret; f++) {
    const w = Math.pow(0.972, f - 1);
    weights.push(w);
    sum += w;
  }

  const edges: number[] = [startX];
  let cursor = startX;
  for (const w of weights) {
    cursor += (w / sum) * totalWidth;
    edges.push(cursor);
  }
  return edges;
}

/** Where everything is on the drawing of a neck. */
export interface NeckGeometry {
  /** From the highest string to the lowest, as they are drawn. */
  stringsTopDown: readonly StringSpec[];
  stringSpacing: number;
  viewWidth: number;
  viewHeight: number;
  neckLeft: number;
  nutX: number;
  neckRight: number;
  neckTop: number;
  neckBottom: number;
  neckHeight: number;
  /** The nut and then the wire that ends each fret. */
  fretEdges: readonly number[];
  getFretCenterX: (fret: number) => number;
  getStringY: (stringName: StringName) => number;
}

/** Where the strings go; `edge` is the wood above the first one and below the last. */
interface NeckSpacing {
  top: number;
  bottom: number;
  edge: number;
  between: (stringCount: number) => number;
}

const ROOMY: NeckSpacing = {
  top: 26,
  bottom: 32,
  edge: 17,
  between: (count) => (count === 6 ? 27 : count === 5 ? 30 : 35),
};

/** As low as it can be with the notes as big as in the other one. */
const COMPACT: NeckSpacing = {
  top: 9,
  bottom: 20,
  edge: 15,
  between: (count) => (count === 6 ? 23 : count === 5 ? 25 : 27),
};

function buildNeckGeometry(strings: readonly StringSpec[], spacing: NeckSpacing): NeckGeometry {
  const stringsTopDown = [...strings].reverse();
  const numStrings = stringsTopDown.length;
  const viewWidth = 1140;
  const neckLeft = 58;
  const nutX = 96;
  const neckRight = viewWidth - 22;
  const neckTop = spacing.top;
  const stringSpacing = spacing.between(numStrings);
  const neckHeight = (numStrings - 1) * stringSpacing + 2 * spacing.edge;
  const neckBottom = neckTop + neckHeight;
  const viewHeight = neckBottom + spacing.bottom;

  const fretEdges = buildFretEdges(nutX, neckRight - nutX, MAX_DISPLAY_FRET);

  const getFretCenterX = (fret: number): number => {
    if (fret === 0) return (neckLeft + nutX) / 2;
    const clamped = Math.min(MAX_DISPLAY_FRET, Math.max(1, fret));
    return (fretEdges[clamped - 1] + fretEdges[clamped]) / 2;
  };

  const getStringY = (stringName: StringName): number => {
    const idx = stringsTopDown.findIndex((s) => s.name === stringName);
    const safeIdx = idx >= 0 ? idx : 0;
    return neckTop + spacing.edge + safeIdx * stringSpacing;
  };

  return {
    stringsTopDown,
    stringSpacing,
    viewWidth,
    viewHeight,
    neckLeft,
    nutX,
    neckRight,
    neckTop,
    neckBottom,
    neckHeight,
    fretEdges,
    getFretCenterX,
    getStringY,
  };
}

export function useNeckGeometry(
  { strings }: InstrumentProfile,
  { compact = false } = {},
): NeckGeometry {
  return useMemo(
    () => buildNeckGeometry(strings, compact ? COMPACT : ROOMY),
    [strings, compact],
  );
}

export interface NeckSvgProps {
  geometry: NeckGeometry;
  label: string;
  /** Strings drawn as ringing. */
  activeStrings?: ReadonlySet<StringName | undefined>;
  defs?: React.ReactNode;
  /** Drawn over the wood and under the frets and strings. */
  underlay?: React.ReactNode;
  /** The notes, over everything else. */
  children?: React.ReactNode;
}

const NO_STRINGS: ReadonlySet<StringName | undefined> = new Set();

/** An empty neck: wood, frets and strings. */
export const NeckSvg: React.FC<NeckSvgProps> = ({
  geometry,
  label,
  activeStrings = NO_STRINGS,
  defs,
  underlay,
  children,
}) => {
  const { theme } = useTheme();
  const {
    stringsTopDown,
    viewWidth,
    viewHeight,
    neckLeft,
    nutX,
    neckRight,
    neckTop,
    neckBottom,
    neckHeight,
    fretEdges,
    getFretCenterX,
    getStringY,
  } = geometry;
  const numberY = Math.min(neckBottom + 19, viewHeight - 5);

  return (
    <svg
      viewBox={`0 0 ${viewWidth} ${viewHeight}`}
      width="100%"
      style={{ display: 'block', minWidth: 740, maxHeight: 'var(--neck-height, 240px)' }}
      role="img"
      aria-label={label}
    >
      <defs>
        <linearGradient id="epart-neck-wood" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={theme.fretboard.woodGradientStart} />
          <stop offset="100%" stopColor={theme.fretboard.woodGradientEnd} />
        </linearGradient>
        {defs}
      </defs>

      {/* Open string / headstock zone */}
      <rect
        x={neckLeft}
        y={neckTop}
        width={nutX - neckLeft}
        height={neckHeight}
        rx={6}
        fill={theme.ui.bgElevated}
        stroke={theme.fretboard.border}
        strokeWidth={1}
      />

      {/* Main fretboard wood */}
      <rect
        x={nutX}
        y={neckTop}
        width={neckRight - nutX}
        height={neckHeight}
        rx={5}
        fill="url(#epart-neck-wood)"
        stroke={theme.fretboard.border}
        strokeWidth={1.2}
      />

      {/* Position inlays */}
      {Array.from({ length: MAX_DISPLAY_FRET }, (_, idx) => {
        const fret = idx + 1;
        const cx = getFretCenterX(fret);
        const midY = neckTop + neckHeight / 2;

        if (fret === 12) {
          return (
            <g key={`inlay-${fret}`}>
              <circle
                cx={cx}
                cy={midY - neckHeight * 0.23}
                r={5.5}
                fill={theme.fretboard.inlay}
              />
              <circle
                cx={cx}
                cy={midY + neckHeight * 0.23}
                r={5.5}
                fill={theme.fretboard.inlay}
              />
            </g>
          );
        }
        if (INLAY_FRETS.has(fret)) {
          return (
            <circle
              key={`inlay-${fret}`}
              cx={cx}
              cy={midY}
              r={5.5}
              fill={theme.fretboard.inlay}
            />
          );
        }
        return null;
      })}

      {underlay}

      {/* Fret wires */}
      {fretEdges.map((x, fretIdx) => (
        <line
          key={`fret-${fretIdx}`}
          x1={x}
          y1={neckTop}
          x2={x}
          y2={neckBottom}
          stroke={fretIdx === 0 ? theme.fretboard.nut : theme.fretboard.fretWire}
          strokeWidth={fretIdx === 0 ? 5 : 1.5}
        />
      ))}

      {/* Fret numbers */}
      <text
        x={getFretCenterX(0)}
        y={numberY}
        textAnchor="middle"
        fill={theme.fretboard.fretNumber}
        fontFamily="JetBrains Mono, monospace"
        fontSize="10.5"
        fontWeight="600"
      >
        0
      </text>
      {Array.from({ length: MAX_DISPLAY_FRET }, (_, idx) => {
        const fret = idx + 1;
        const isLandmark = fret === 12 || INLAY_FRETS.has(fret);
        return (
          <text
            key={`fnum-${fret}`}
            x={getFretCenterX(fret)}
            y={numberY}
            textAnchor="middle"
            fill={isLandmark ? theme.ui.textPrimary : theme.fretboard.fretNumber}
            fontFamily="JetBrains Mono, monospace"
            fontSize={isLandmark ? '11' : '10'}
            fontWeight={isLandmark ? '700' : '500'}
          >
            {fret}
          </text>
        );
      })}

      {/* Strings */}
      {stringsTopDown.map((str, idx) => {
        const y = getStringY(str.name);
        const thickness = 1.4 + idx * 0.72;
        const isStrActive = activeStrings.has(str.name);
        return (
          <g key={`string-${str.name}`}>
            <text
              x={26}
              y={y + 4.5}
              textAnchor="middle"
              fill={
                isStrActive ? theme.fretboard.stringActive : theme.fretboard.stringLabel
              }
              fontFamily="JetBrains Mono, monospace"
              fontSize="13"
              fontWeight="700"
            >
              {str.name}
            </text>
            <line
              x1={neckLeft}
              y1={y}
              x2={neckRight}
              y2={y}
              stroke={
                isStrActive ? theme.fretboard.stringActive : theme.fretboard.stringColor
              }
              strokeWidth={isStrActive ? thickness + 0.8 : thickness}
              opacity={isStrActive ? 1 : 0.85}
            />
          </g>
        );
      })}

      {children}
    </svg>
  );
};
