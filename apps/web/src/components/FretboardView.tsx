import React, { useMemo, useState } from 'react';
import type {
  ChordSegment,
  FretboardHighlight,
  InstrumentProfile,
  ResolvedMeasure,
  ResolvedNoteEvent,
  StringName,
} from '@epart/core';
import { getIntervalColor, useTheme } from '../theme';
import type { ScaffoldingSettings } from '../types/studies';

export interface FretboardViewProps {
  instrument: InstrumentProfile;
  activeChord?: ChordSegment;
  activeEvent?: ResolvedNoteEvent | null;
  activeMeasure?: ResolvedMeasure;
  scaffolding: ScaffoldingSettings;
}

type RegionPreset = 'all' | 'auto' | '0-5' | '4-9' | '7-12' | '12-17';
type LabelMode = 'auto' | 'degree' | 'note';

const MAX_DISPLAY_FRET = 20;
const INLAY_FRETS = new Set([3, 5, 7, 9, 15, 17, 19]);

/**
 * Generates gently tapered X positions for frets 0..MAX_DISPLAY_FRET so lower frets
 * have slightly more breathing room, mimicking a real bass neck while keeping fret 20 legible.
 */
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

function noteClassOnly(pitch?: string): string {
  if (!pitch) return '';
  return pitch.replace(/-?\d+$/, '');
}

export const FretboardView: React.FC<FretboardViewProps> = ({
  instrument,
  activeChord,
  activeEvent,
  activeMeasure,
  scaffolding,
}) => {
  const { theme } = useTheme();
  const [regionPreset, setRegionPreset] = useState<RegionPreset>('all');
  const [labelMode, setLabelMode] = useState<LabelMode>('auto');

  // Top-down visual order: G on top -> B (or E) on bottom
  const stringsTopDown = useMemo(
    () => [...instrument.strings].reverse(),
    [instrument.strings],
  );

  // Determine effective label mode
  const effectiveLabelMode: 'degree' | 'note' = useMemo(() => {
    if (labelMode !== 'auto') return labelMode;
    if (scaffolding.showDegrees) return 'degree';
    return 'note';
  }, [labelMode, scaffolding.showDegrees]);

  // Compute active fret window if user chose a region filter
  const activeRegion: [number, number] | null = useMemo(() => {
    if (regionPreset === 'all') return null;
    if (regionPreset === '0-5') return [0, 5];
    if (regionPreset === '4-9') return [4, 9];
    if (regionPreset === '7-12') return [7, 12];
    if (regionPreset === '12-17') return [12, 17];

    // 'auto': focus around active event or current measure's written frets
    const frettedValues: number[] = [];
    if (activeEvent?.position && activeEvent.position.fret > 0) {
      frettedValues.push(activeEvent.position.fret);
    }
    if (activeMeasure) {
      for (const ev of activeMeasure.events) {
        if (ev.position && ev.position.fret > 0) {
          frettedValues.push(ev.position.fret);
        }
      }
    }
    if (frettedValues.length === 0) return [3, 9];
    const minF = Math.min(...frettedValues);
    const maxF = Math.max(...frettedValues);
    return [Math.max(0, minF - 1), Math.min(MAX_DISPLAY_FRET, Math.max(maxF + 1, minF + 4))];
  }, [regionPreset, activeEvent, activeMeasure]);

  // Geometry constants
  const numStrings = stringsTopDown.length;
  const viewWidth = 1140;
  const neckLeft = 58;
  const nutX = 96;
  const neckRight = viewWidth - 22;
  const neckTop = 26;
  const stringSpacing = numStrings === 5 ? 30 : 35;
  const neckHeight = (numStrings - 1) * stringSpacing + 34;
  const neckBottom = neckTop + neckHeight;
  const viewHeight = neckBottom + 32;

  const fretEdges = useMemo(
    () => buildFretEdges(nutX, neckRight - nutX, MAX_DISPLAY_FRET),
    [nutX, neckRight],
  );

  const getFretCenterX = (fret: number): number => {
    if (fret === 0) return (neckLeft + nutX) / 2;
    const clamped = Math.min(MAX_DISPLAY_FRET, Math.max(1, fret));
    return (fretEdges[clamped - 1] + fretEdges[clamped]) / 2;
  };

  const getStringY = (stringName: StringName): number => {
    const idx = stringsTopDown.findIndex((s) => s.name === stringName);
    const safeIdx = idx >= 0 ? idx : 0;
    return neckTop + 17 + safeIdx * stringSpacing;
  };

  // Filter fretboard map to visible frets (0..20)
  const backgroundHighlights = useMemo(() => {
    if (!activeChord) return [] as FretboardHighlight[];
    return activeChord.fretboardMap.filter((h) => h.fret <= MAX_DISPLAY_FRET);
  }, [activeChord]);

  const isInRegion = (fret: number): boolean => {
    if (!activeRegion) return true;
    return fret >= activeRegion[0] && fret <= activeRegion[1];
  };

  const activePos = activeEvent?.kind === 'note' ? activeEvent.position : undefined;
  const activeStringName = activePos?.string;

  return (
    <section className="panel-card">
      <div className="panel-card-header">
        <div className="panel-card-title">
          <span>Braço Interativo ({instrument.name})</span>
          {activeChord && (
            <span className="badge badge-study">
              {activeChord.symbol}
              {activeChord.scale ? ` · ${activeChord.scale}` : ''}
            </span>
          )}
          {activeEvent?.kind === 'note' && activeEvent.pitch && activePos && (
            <span className="badge badge-backing">
              {activeEvent.pitch} @{activePos.string}
              {activePos.fret}
              {activeEvent.degree ? ` (${activeEvent.degree})` : ''}
              {activeEvent.finger !== undefined ? ` · dedo ${activeEvent.finger}` : ''}
            </span>
          )}
        </div>

        <div className="panel-controls">
          <label
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6,
              fontSize: 11,
              color: theme.ui.textSecondary,
            }}
          >
            Região:
            <select
              className="compact-select"
              value={regionPreset}
              onChange={(e) => setRegionPreset(e.target.value as RegionPreset)}
            >
              <option value="all">Braço todo (0–20)</option>
              <option value="auto">Região ativa</option>
              <option value="0-5">Casas 0–5</option>
              <option value="4-9">Casas 4–9 (5ª)</option>
              <option value="7-12">Casas 7–12</option>
              <option value="12-17">Casas 12–17</option>
            </select>
          </label>

          <label
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6,
              fontSize: 11,
              color: theme.ui.textSecondary,
            }}
          >
            Rótulo:
            <select
              className="compact-select"
              value={labelMode}
              onChange={(e) => setLabelMode(e.target.value as LabelMode)}
            >
              <option value="auto">Auto ({effectiveLabelMode === 'degree' ? 'Graus' : 'Notas'})</option>
              <option value="degree">Graus (R, 3, 5, 7)</option>
              <option value="note">Notas (C, E, G, B)</option>
            </select>
          </label>
        </div>
      </div>

      <div className="fretboard-body">
        <div className="fretboard-svg-wrap">
          <svg
            viewBox={`0 0 ${viewWidth} ${viewHeight}`}
            width="100%"
            style={{ display: 'block', minWidth: 740, maxHeight: 240 }}
            role="img"
            aria-label={`Braço interativo de ${instrument.name}`}
          >
            <defs>
              <linearGradient id="epart-neck-wood" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor={theme.fretboard.woodGradientStart} />
                <stop offset="100%" stopColor={theme.fretboard.woodGradientEnd} />
              </linearGradient>
              <filter id="epart-active-glow" x="-40%" y="-40%" width="180%" height="180%">
                <feGaussianBlur stdDeviation="3.5" result="blur" />
                <feMerge>
                  <feMergeNode in="blur" />
                  <feMergeNode in="SourceGraphic" />
                </feMerge>
              </filter>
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

            {/* Position inlays (3, 5, 7, 9, 12 double, 15, 17, 19) */}
            {Array.from({ length: MAX_DISPLAY_FRET }, (_, idx) => {
              const fret = idx + 1;
              const cx = getFretCenterX(fret);
              const midY = neckTop + neckHeight / 2;

              if (fret === 12) {
                return (
                  <g key={`inlay-${fret}`}>
                    <circle cx={cx} cy={midY - neckHeight * 0.23} r={5.5} fill={theme.fretboard.inlay} />
                    <circle cx={cx} cy={midY + neckHeight * 0.23} r={5.5} fill={theme.fretboard.inlay} />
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

            {/* Active region focus highlight */}
            {activeRegion && (
              <g pointerEvents="none">
                {activeRegion[0] > 0 && (
                  <rect
                    x={neckLeft}
                    y={neckTop}
                    width={fretEdges[activeRegion[0] - 1] - neckLeft}
                    height={neckHeight}
                    fill={theme.fretboard.regionShade}
                  />
                )}
                {activeRegion[1] < MAX_DISPLAY_FRET && (
                  <rect
                    x={fretEdges[activeRegion[1]]}
                    y={neckTop}
                    width={neckRight - fretEdges[activeRegion[1]]}
                    height={neckHeight}
                    fill={theme.fretboard.regionShade}
                  />
                )}
                <rect
                  x={activeRegion[0] === 0 ? neckLeft : fretEdges[activeRegion[0] - 1]}
                  y={neckTop}
                  width={
                    fretEdges[activeRegion[1]] -
                    (activeRegion[0] === 0 ? neckLeft : fretEdges[activeRegion[0] - 1])
                  }
                  height={neckHeight}
                  fill="none"
                  stroke={theme.fretboard.regionBorder}
                  strokeWidth={2}
                  strokeDasharray="5 4"
                  rx={4}
                />
              </g>
            )}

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

            {/* Fret numbers along the bottom */}
            <text
              x={getFretCenterX(0)}
              y={neckBottom + 19}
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
                  y={neckBottom + 19}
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

            {/* Strings (G top -> B/E bottom with graduated bass gauge thickness) */}
            {stringsTopDown.map((str, idx) => {
              const y = neckTop + 17 + idx * stringSpacing;
              const thickness = 1.4 + idx * 0.72;
              const isStrActive = activeStringName === str.name;
              return (
                <g key={`string-${str.name}`}>
                  <text
                    x={26}
                    y={y + 4.5}
                    textAnchor="middle"
                    fill={isStrActive ? theme.fretboard.stringActive : theme.fretboard.stringLabel}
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
                    stroke={isStrActive ? theme.fretboard.stringActive : theme.fretboard.stringColor}
                    strokeWidth={isStrActive ? thickness + 0.8 : thickness}
                    opacity={isStrActive ? 1 : 0.85}
                  />
                </g>
              );
            })}

            {/* LAYER 1 (Background): Chord & Scale Shape Map */}
            {backgroundHighlights.map((item) => {
              // Skip drawing background dot directly underneath the currently active note
              if (
                activePos &&
                activePos.string === item.string &&
                activePos.fret === item.fret
              ) {
                return null;
              }
              const cx = getFretCenterX(item.fret);
              const cy = getStringY(item.string);
              const color = getIntervalColor(theme, item.role);
              const isChordTone = item.role !== 'scale' && item.role !== 'outside';
              const inWindow = isInRegion(item.fret);
              const radius = isChordTone ? 11.5 : 8.5;
              const opacity = inWindow ? (isChordTone ? 0.92 : 0.56) : 0.2;
              const label =
                effectiveLabelMode === 'degree' ? item.degree : item.pitchClass;
              const textColor =
                item.role === 'root' || item.role === 'scale'
                  ? theme.intervals.noteTextLight
                  : theme.mode === 'dark'
                    ? theme.intervals.noteTextDark
                    : theme.intervals.noteTextLight;

              return (
                <g
                  key={`bg-${item.string}-${item.fret}`}
                  opacity={opacity}
                >
                  <title>{`${item.pitch} @${item.string}${item.fret} (${item.degree})`}</title>
                  <circle
                    cx={cx}
                    cy={cy}
                    r={radius}
                    fill={color}
                    stroke={theme.fretboard.woodBg}
                    strokeWidth={1.5}
                  />
                  {(isChordTone || inWindow) && (
                    <text
                      x={cx}
                      y={cy + 3.5}
                      textAnchor="middle"
                      fill={textColor}
                      fontFamily="JetBrains Mono, monospace"
                      fontSize={isChordTone ? '9.5' : '8'}
                      fontWeight="700"
                    >
                      {label}
                    </text>
                  )}
                </g>
              );
            })}

            {/* LAYER 2 (Foreground): Exact Currently Played Note + Left-Hand Finger */}
            {activePos && activePos.fret <= MAX_DISPLAY_FRET && (
              <g filter="url(#epart-active-glow)">
                {(() => {
                  const cx = getFretCenterX(activePos.fret);
                  const cy = getStringY(activePos.string);
                  const mainLabel =
                    effectiveLabelMode === 'degree' && activeEvent?.degree
                      ? activeEvent.degree
                      : noteClassOnly(activeEvent?.pitch) || `${activePos.string}${activePos.fret}`;

                  return (
                    <>
                      {/* Outer pulse ring */}
                      <circle
                        cx={cx}
                        cy={cy}
                        r={17}
                        fill="none"
                        stroke={theme.intervals.active}
                        strokeWidth={2}
                        opacity={0.75}
                      />
                      {/* Active dot */}
                      <circle
                        cx={cx}
                        cy={cy}
                        r={13.5}
                        fill={theme.intervals.active}
                        stroke={theme.intervals.activeStroke}
                        strokeWidth={2.2}
                      />
                      <text
                        x={cx}
                        y={cy + 4}
                        textAnchor="middle"
                        fill={theme.intervals.activeText}
                        fontFamily="JetBrains Mono, monospace"
                        fontSize="10.5"
                        fontWeight="800"
                      >
                        {mainLabel}
                      </text>

                      {/* Finger badge (1-4 or 0) */}
                      {scaffolding.showFingering && activeEvent?.finger !== undefined && (
                        <g transform={`translate(${cx + 12}, ${cy - 12})`}>
                          <circle
                            r={8}
                            fill={theme.intervals.root}
                            stroke={theme.intervals.activeStroke}
                            strokeWidth={1.4}
                          />
                          <text
                            x={0}
                            y={3.2}
                            textAnchor="middle"
                            fill={theme.intervals.noteTextLight}
                            fontFamily="JetBrains Mono, monospace"
                            fontSize="9"
                            fontWeight="800"
                          >
                            {activeEvent.finger}
                          </text>
                        </g>
                      )}
                    </>
                  );
                })()}
              </g>
            )}
          </svg>
        </div>

        {/* Interval color legend */}
        <div className="fretboard-legend">
          <div className="legend-items">
            <span className="legend-item">
              <span className="legend-swatch" style={{ background: theme.intervals.root }} />
              Tônica (R)
            </span>
            <span className="legend-item">
              <span className="legend-swatch" style={{ background: theme.intervals.third }} />
              3ª (3 / b3)
            </span>
            <span className="legend-item">
              <span className="legend-swatch" style={{ background: theme.intervals.fifth }} />
              5ª (5 / b5)
            </span>
            <span className="legend-item">
              <span className="legend-swatch" style={{ background: theme.intervals.seventh }} />
              7ª (7 / b7)
            </span>
            <span className="legend-item">
              <span className="legend-swatch" style={{ background: theme.intervals.scale }} />
              Escala
            </span>
            <span className="legend-item">
              <span
                className="legend-swatch"
                style={{
                  background: theme.intervals.active,
                  boxShadow: `0 0 8px ${theme.intervals.active}`,
                }}
              />
              Nota Ativa
            </span>
          </div>

          {activeChord && (
            <div style={{ fontFamily: 'JetBrains Mono, monospace' }}>
              Acorde: <strong>{activeChord.chordNotes.join(' – ')}</strong>
            </div>
          )}
        </div>
      </div>
    </section>
  );
};
