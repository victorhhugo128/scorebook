import React, { useMemo, useState } from 'react';
import { eventTones } from '@epart/core';
import type {
  ChordSegment,
  FretboardHighlight,
  InstrumentProfile,
  IntervalRole,
  ResolvedMeasure,
  ResolvedNoteEvent,
  StringName,
} from '@epart/core';
import { getHarmonicFunctionColor, getIntervalColor, useTheme } from '../theme';
import type { ScaffoldingSettings } from '../types/studies';

export interface FretboardViewProps {
  instrument: InstrumentProfile;
  activeChord?: ChordSegment;
  nextChord?: ChordSegment;
  isApproachingNextChord?: boolean;
  documentKey?: string;
  activeEvent?: ResolvedNoteEvent | null;
  nextEvent?: ResolvedNoteEvent | null;
  activeMeasure?: ResolvedMeasure;
  scaffolding: ScaffoldingSettings;
}

type RegionPreset = 'all' | 'auto' | '0-5' | '4-9' | '7-12' | '12-17';
type LabelMode = 'auto' | 'degree' | 'note';
type TargetLayerFilter = 'all' | 'tetrad' | 'triad' | 'guide_tones' | 'roots_only';

const MAX_DISPLAY_FRET = 20;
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

function noteClassOnly(pitch?: string): string {
  if (!pitch) return '';
  return pitch.replace(/-?\d+$/, '');
}

function matchesLayerFilter(role: IntervalRole, filter: TargetLayerFilter): boolean {
  switch (filter) {
    case 'all':
      return role !== 'outside';
    case 'tetrad':
      return role === 'root' || role === 'third' || role === 'fifth' || role === 'seventh';
    case 'triad':
      return role === 'root' || role === 'third' || role === 'fifth';
    case 'guide_tones':
      return role === 'third' || role === 'seventh';
    case 'roots_only':
      return role === 'root';
  }
}

export const FretboardView: React.FC<FretboardViewProps> = ({
  instrument,
  activeChord,
  nextChord,
  isApproachingNextChord = false,
  documentKey,
  activeEvent,
  nextEvent,
  activeMeasure,
  scaffolding,
}) => {
  const { theme } = useTheme();
  const [regionPreset, setRegionPreset] = useState<RegionPreset>('all');
  const [labelMode, setLabelMode] = useState<LabelMode>('auto');
  const [layerFilter, setLayerFilter] = useState<TargetLayerFilter>('all');

  const stringsTopDown = useMemo(
    () => [...instrument.strings].reverse(),
    [instrument.strings],
  );

  const effectiveLabelMode: 'degree' | 'note' = useMemo(() => {
    if (labelMode !== 'auto') return labelMode;
    if (scaffolding.showDegrees) return 'degree';
    return 'note';
  }, [labelMode, scaffolding.showDegrees]);

  const activeRegion: [number, number] | null = useMemo(() => {
    if (regionPreset === 'all') return null;
    if (regionPreset === '0-5') return [0, 5];
    if (regionPreset === '4-9') return [4, 9];
    if (regionPreset === '7-12') return [7, 12];
    if (regionPreset === '12-17') return [12, 17];

    const frettedValues: number[] = [];
    if (activeEvent?.position && activeEvent.position.fret > 0) {
      frettedValues.push(activeEvent.position.fret);
    }
    if (nextEvent?.position && nextEvent.position.fret > 0) {
      frettedValues.push(nextEvent.position.fret);
    }
    if (activeMeasure) {
      for (const { position } of activeMeasure.events.flatMap(eventTones)) {
        if (position && position.fret > 0) {
          frettedValues.push(position.fret);
        }
      }
    }
    if (frettedValues.length === 0) return [3, 9];
    const minF = Math.min(...frettedValues);
    const maxF = Math.max(...frettedValues);
    return [Math.max(0, minF - 1), Math.min(MAX_DISPLAY_FRET, Math.max(maxF + 1, minF + 4))];
  }, [regionPreset, activeEvent, nextEvent, activeMeasure]);

  const numStrings = stringsTopDown.length;
  const viewWidth = 1140;
  const neckLeft = 58;
  const nutX = 96;
  const neckRight = viewWidth - 22;
  const neckTop = 26;
  const stringSpacing = numStrings === 6 ? 27 : numStrings === 5 ? 30 : 35;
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

  const backgroundHighlights = useMemo(() => {
    if (!activeChord) return [] as FretboardHighlight[];
    return activeChord.fretboardMap.filter(
      (h) => h.fret <= MAX_DISPLAY_FRET && matchesLayerFilter(h.role, layerFilter),
    );
  }, [activeChord, layerFilter]);

  // Ghost Root positions for upcoming chord anticipation
  const ghostNextRoots = useMemo(() => {
    if (!nextChord || !activeChord || nextChord.symbol === activeChord.symbol) {
      return [] as FretboardHighlight[];
    }
    return nextChord.fretboardMap.filter(
      (h) => h.role === 'root' && h.fret <= MAX_DISPLAY_FRET,
    );
  }, [nextChord, activeChord]);

  const isInRegion = (fret: number): boolean => {
    if (!activeRegion) return true;
    return fret >= activeRegion[0] && fret <= activeRegion[1];
  };

  const activePos = activeEvent?.kind === 'note' ? activeEvent.position : undefined;
  const nextPos =
    nextEvent?.kind === 'note' && nextEvent.position && nextEvent.position.fret <= MAX_DISPLAY_FRET
      ? nextEvent.position
      : undefined;
  const isSameNextPos = Boolean(
    activePos &&
      nextPos &&
      activePos.string === nextPos.string &&
      activePos.fret === nextPos.fret,
  );
  // The remaining notes of a chord; the first one is drawn from activePos
  const chordTones = (activeEvent?.chordNotes ?? []).filter(
    (tone) => tone.position && tone.position.fret <= MAX_DISPLAY_FRET,
  );
  const nextChordTones = (nextEvent?.chordNotes ?? []).filter(
    (tone) => tone.position && tone.position.fret <= MAX_DISPLAY_FRET,
  );
  const activeStringNames = new Set(
    activeEvent ? eventTones(activeEvent).map((tone) => tone.position?.string) : [],
  );
  const funcInfo = activeChord?.harmonicFunction;
  const funcColor = funcInfo ? getHarmonicFunctionColor(theme, funcInfo.category) : undefined;
  const nextFuncInfo = nextChord?.harmonicFunction;
  const showNextPreview = Boolean(nextChord && activeChord && nextChord.symbol !== activeChord.symbol);

  return (
    <section className="panel-card">
      <div className="panel-card-header">
        <div className="panel-card-title">
          <span>Braço Interativo ({instrument.label})</span>
          {activeChord && (
            <span className="badge badge-study">
              {activeChord.symbol}
              {activeChord.scale ? ` · ${activeChord.scale}` : ''}
            </span>
          )}
          {showNextPreview && nextChord && (
            <span
              className={`badge next-chord-badge${isApproachingNextChord ? ' is-approaching' : ''}`}
              title="Próximo acorde da progressão"
            >
              Próximo → {nextChord.symbol}
              {scaffolding.showHarmonicFunction && nextFuncInfo ? ` (${nextFuncInfo.roman})` : ''}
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
          {nextEvent?.kind === 'note' && nextPos && (
            <span
              className="badge badge-next-note"
              title="Próxima nota a ser tocada no braço"
            >
              Próx. nota → {nextEvent.pitch ? `${nextEvent.pitch} ` : ''}@{nextPos.string}
              {nextPos.fret}
              {nextEvent.degree ? ` (${nextEvent.degree})` : ''}
              {nextEvent.finger !== undefined ? ` · dedo ${nextEvent.finger}` : ''}
              {isSameNextPos ? ' · repetir' : ''}
            </span>
          )}
        </div>

        <div className="panel-controls">
          <label className="inline-control-label">
            Notas:
            <select
              className="compact-select"
              value={layerFilter}
              onChange={(e) => setLayerFilter(e.target.value as TargetLayerFilter)}
              aria-label="Filtrar notas-alvo no braço"
            >
              <option value="all">Escala completa</option>
              <option value="tetrad">Tétrade (R-3-5-7)</option>
              <option value="triad">Tríade (R-3-5)</option>
              <option value="guide_tones">Notas-Guia (3ª e 7ª)</option>
              <option value="roots_only">Só Tônicas (R)</option>
            </select>
          </label>

          <label className="inline-control-label">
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

          <label className="inline-control-label">
            Rótulo:
            <select
              className="compact-select"
              value={labelMode}
              onChange={(e) => setLabelMode(e.target.value as LabelMode)}
            >
              <option value="auto">
                Auto ({effectiveLabelMode === 'degree' ? 'Graus' : 'Notas'})
              </option>
              <option value="degree">Graus (R, 3, 5, 7)</option>
              <option value="note">Notas (C, E, G, B)</option>
            </select>
          </label>
        </div>
      </div>

      {/* Harmonic Function Legend Banner for the Current Chord */}
      {scaffolding.showHarmonicFunction && activeChord && funcInfo && funcColor && (
        <div
          className="harmonic-function-banner"
          style={{ borderLeftColor: funcColor }}
        >
          <div className="harmonic-function-main">
            <span
              className="harmonic-roman-pill"
              style={{
                background: funcColor,
                color:
                  theme.mode === 'dark'
                    ? theme.intervals.noteTextDark
                    : theme.intervals.noteTextLight,
              }}
            >
              {funcInfo.roman}
            </span>
            <span className="harmonic-chord-name">{activeChord.symbol}</span>
            <span className="harmonic-role-tag" style={{ color: funcColor, borderColor: funcColor }}>
              {funcInfo.label}
            </span>
            {documentKey && (
              <span className="harmonic-key-pill">Tom: {documentKey}</span>
            )}
          </div>
          <span className="harmonic-function-desc">{funcInfo.description}</span>
        </div>
      )}

      <div className="fretboard-body">
        <div className="fretboard-svg-wrap">
          <svg
            viewBox={`0 0 ${viewWidth} ${viewHeight}`}
            width="100%"
            style={{ display: 'block', minWidth: 740, maxHeight: 240 }}
            role="img"
            aria-label={`Braço interativo de ${instrument.label}`}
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
              <marker
                id="epart-next-note-arrow"
                viewBox="0 0 10 10"
                refX="7"
                refY="5"
                markerWidth="6"
                markerHeight="6"
                orient="auto-start-reverse"
              >
                <path d="M 1 1.5 L 8.5 5 L 1 8.5 z" fill={theme.ui.warning} />
              </marker>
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

            {/* Fret numbers */}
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

            {/* Strings */}
            {stringsTopDown.map((str, idx) => {
              const y = neckTop + 17 + idx * stringSpacing;
              const thickness = 1.4 + idx * 0.72;
              const isStrActive = activeStringNames.has(str.name);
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

            {/* LAYER 0.5: Upcoming Chord Ghost Roots (dashed anticipation rings) */}
            {ghostNextRoots.map((item) => {
              const cx = getFretCenterX(item.fret);
              const cy = getStringY(item.string);
              const inWindow = isInRegion(item.fret);
              const ghostOpacity = isApproachingNextChord
                ? inWindow
                  ? 0.92
                  : 0.35
                : inWindow
                  ? 0.32
                  : 0.1;

              return (
                <g key={`ghost-${item.string}-${item.fret}`} opacity={ghostOpacity}>
                  <title>{`Próxima Tônica: ${nextChord?.symbol} — ${item.pitch} @${item.string}${item.fret}`}</title>
                  <circle
                    cx={cx}
                    cy={cy}
                    r={isApproachingNextChord ? 15 : 13.5}
                    fill="none"
                    stroke={theme.intervals.root}
                    strokeWidth={isApproachingNextChord ? 2.2 : 1.4}
                    strokeDasharray="3.5 2.5"
                  />
                </g>
              );
            })}

            {/* LAYER 1 (Background): Chord & Scale Shape Map */}
            {backgroundHighlights.map((item) => {
              if (
                activeEvent &&
                eventTones(activeEvent).some(
                  ({ position }) => position?.string === item.string && position.fret === item.fret,
                )
              ) {
                return null;
              }
              if (
                nextPos &&
                !isSameNextPos &&
                nextPos.string === item.string &&
                nextPos.fret === item.fret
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
                <g key={`bg-${item.string}-${item.fret}`} opacity={opacity}>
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

            {/* LAYER 1.8: Next Note Trajectory & Target Indicator (Upcoming Note Anticipation) */}
            {nextPos && !isSameNextPos && (
              <g pointerEvents="none">
                {(() => {
                  const nx = getFretCenterX(nextPos.fret);
                  const ny = getStringY(nextPos.string);
                  const nextLabel =
                    effectiveLabelMode === 'degree' && nextEvent?.degree
                      ? nextEvent.degree
                      : noteClassOnly(nextEvent?.pitch) || `${nextPos.string}${nextPos.fret}`;

                  let guideLine: React.ReactNode = null;
                  if (activePos && activePos.fret <= MAX_DISPLAY_FRET) {
                    const ax = getFretCenterX(activePos.fret);
                    const ay = getStringY(activePos.string);
                    const dx = nx - ax;
                    const dy = ny - ay;
                    const dist = Math.hypot(dx, dy);
                    if (dist > 38) {
                      const ux = dx / dist;
                      const uy = dy / dist;
                      guideLine = (
                        <line
                          x1={ax + ux * 19}
                          y1={ay + uy * 19}
                          x2={nx - ux * 19}
                          y2={ny - uy * 19}
                          stroke={theme.ui.warning}
                          strokeWidth={1.8}
                          strokeDasharray="4 3"
                          opacity={0.72}
                          markerEnd="url(#epart-next-note-arrow)"
                        />
                      );
                    }
                  }

                  return (
                    <>
                      {guideLine}
                      <g>
                        <title>
                          {`Próxima nota: ${nextEvent?.pitch ?? ''} @${nextPos.string}${nextPos.fret}${
                            nextEvent?.finger !== undefined ? ` (dedo ${nextEvent.finger})` : ''
                          }`}
                        </title>
                        <circle
                          cx={nx}
                          cy={ny}
                          r={16}
                          fill="none"
                          stroke={theme.ui.warning}
                          strokeWidth={2}
                          strokeDasharray="4 3"
                          opacity={0.92}
                        />
                        <circle
                          cx={nx}
                          cy={ny}
                          r={12}
                          fill={theme.fretboard.woodBg}
                          fillOpacity={0.92}
                          stroke={theme.ui.warning}
                          strokeWidth={2.2}
                        />
                        <text
                          x={nx}
                          y={ny + 3.8}
                          textAnchor="middle"
                          fill={theme.ui.warning}
                          fontFamily="JetBrains Mono, monospace"
                          fontSize="9.8"
                          fontWeight="800"
                        >
                          {nextLabel}
                        </text>

                        {scaffolding.showFingering && nextEvent?.finger !== undefined && (
                          <g transform={`translate(${nx + 11}, ${ny - 11})`}>
                            <circle
                              r={7.5}
                              fill={theme.ui.warning}
                              stroke={theme.fretboard.woodBg}
                              strokeWidth={1.4}
                            />
                            <text
                              x={0}
                              y={3}
                              textAnchor="middle"
                              fill={
                                theme.mode === 'dark'
                                  ? theme.intervals.noteTextDark
                                  : theme.intervals.noteTextLight
                              }
                              fontFamily="JetBrains Mono, monospace"
                              fontSize="8.5"
                              fontWeight="800"
                            >
                              {nextEvent.finger}
                            </text>
                          </g>
                        )}
                      </g>
                    </>
                  );
                })()}
              </g>
            )}

            {/* Other notes of the next chord: rings only, the active chord is drawn above */}
            {nextChordTones.map(({ position }) => (
              <circle
                key={`next-${position!.string}`}
                cx={getFretCenterX(position!.fret)}
                cy={getStringY(position!.string)}
                r={16}
                fill="none"
                stroke={theme.ui.warning}
                strokeWidth={2}
                strokeDasharray="4 3"
                opacity={0.92}
              />
            ))}

            {/* Other notes of the active chord */}
            {chordTones.map((tone) => {
              const cx = getFretCenterX(tone.position!.fret);
              const cy = getStringY(tone.position!.string);
              return (
                <g key={`chord-${tone.position!.string}`} filter="url(#epart-active-glow)">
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
                    {effectiveLabelMode === 'degree' && tone.degree
                      ? tone.degree
                      : noteClassOnly(tone.pitch)}
                  </text>
                  {scaffolding.showFingering && tone.finger !== undefined && (
                    <g transform={`translate(${cx + 12}, ${cy - 12})`}>
                      <circle
                        r={8}
                        fill={theme.intervals.root}
                        stroke={theme.intervals.activeStroke}
                        strokeWidth={1.4}
                      />
                      <text
                        y={3.2}
                        textAnchor="middle"
                        fill={theme.intervals.noteTextLight}
                        fontFamily="JetBrains Mono, monospace"
                        fontSize="9"
                        fontWeight="800"
                      >
                        {tone.finger}
                      </text>
                    </g>
                  )}
                </g>
              );
            })}

            {/* LAYER 2 (Foreground): Exact Currently Played Note (or Guide Bass note) + Finger */}
            {activePos && activePos.fret <= MAX_DISPLAY_FRET && (
              <g filter="url(#epart-active-glow)">
                {(() => {
                  const cx = getFretCenterX(activePos.fret);
                  const cy = getStringY(activePos.string);
                  const mainLabel =
                    effectiveLabelMode === 'degree' && activeEvent?.degree
                      ? activeEvent.degree
                      : noteClassOnly(activeEvent?.pitch) ||
                        `${activePos.string}${activePos.fret}`;

                  return (
                    <>
                      {isSameNextPos && (
                        <circle
                          cx={cx}
                          cy={cy}
                          r={20.5}
                          fill="none"
                          stroke={theme.ui.warning}
                          strokeWidth={2}
                          strokeDasharray="4 3"
                          opacity={0.95}
                        />
                      )}
                      <circle
                        cx={cx}
                        cy={cy}
                        r={17}
                        fill="none"
                        stroke={theme.intervals.active}
                        strokeWidth={2}
                        opacity={0.75}
                      />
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

        {/* Interval & Ghost Root Legend */}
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
            {nextPos && (
              <span
                className="legend-item"
                title="Alvo pontilhado em âmbar indica a próxima nota e dedo a tocar"
              >
                <span
                  className="legend-swatch"
                  style={{
                    background: 'transparent',
                    border: `2px dashed ${theme.ui.warning}`,
                  }}
                />
                Próx. Nota
              </span>
            )}
            {showNextPreview && (
              <span className="legend-item" title="Anel pontilhado mostra a tônica do próximo acorde">
                <span
                  className="legend-swatch"
                  style={{
                    background: 'transparent',
                    border: `2px dashed ${theme.intervals.root}`,
                  }}
                />
                Próx. Tônica
              </span>
            )}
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
