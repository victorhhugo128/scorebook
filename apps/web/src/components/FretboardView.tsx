import React, { useMemo } from 'react';
import { eventTones } from '@epart/core';
import type {
  EpartDocument,
  FretboardHighlight,
  IntervalRole,
  ResolvedNoteEvent,
} from '@epart/core';
import { usePlaybackValue } from '../hooks/usePlaybackValue';
import { useStored } from '../hooks/useStored';
import { activeChordIn, type PlaybackStore } from '../playback-store';
import { getIntervalColor, useTheme } from '../theme';
import type { ScaffoldingSettings } from '../types/studies';
import { ChordHeadline } from './ChordHeadline';
import { Icon } from './Icon';
import { MAX_DISPLAY_FRET, NeckSvg, useNeckGeometry } from './Neck';
import { Popover } from './Popover';

export interface FretboardViewProps {
  document: EpartDocument;
  playback: PlaybackStore;
  scaffolding: ScaffoldingSettings;
}

type RegionPreset = 'all' | 'auto' | '0-5' | '4-9' | '7-12' | '12-17';
type LabelMode = 'auto' | 'degree' | 'note';
type TargetLayerFilter = 'all' | 'tetrad' | 'triad' | 'guide_tones' | 'roots_only';

interface FretboardSettings {
  region: RegionPreset;
  labels: LabelMode;
  layer: TargetLayerFilter;
}

const DEFAULT_SETTINGS: FretboardSettings = { region: 'all', labels: 'auto', layer: 'all' };

function noteClassOnly(pitch?: string): string {
  if (!pitch) return '';
  return pitch.replace(/-?\d+$/, '');
}

/** "C2 (R), dedo 4 na casa 8 da corda E" */
function describeNote({ pitch, position, degree, finger }: ResolvedNoteEvent): string {
  const note = `${pitch ?? ''}${degree ? ` (${degree})` : ''}`;
  if (!position) return note;
  const where =
    position.fret === 0 ? `corda ${position.string} solta` : `casa ${position.fret} da corda ${position.string}`;
  return `${note}, ${finger ? `dedo ${finger}, ` : ''}${where}`;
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
  document,
  playback,
  scaffolding,
}) => {
  const instrument = document.instrumentProfile;
  const activeChord = usePlaybackValue(playback, activeChordIn(document));
  const nextChord = usePlaybackValue(playback, (now) => now.nextChord);
  const isApproachingNextChord = usePlaybackValue(playback, (now) => now.isApproachingNextChord);
  const activeEvent = usePlaybackValue(playback, (now) => now.activeEvent);
  const nextEvent = usePlaybackValue(playback, (now) => now.nextEvent);
  const { theme } = useTheme();
  const [settings, changeSettings] = useStored('epart-fretboard-v1', DEFAULT_SETTINGS);
  const { region: regionPreset, labels: labelMode, layer: layerFilter } = settings;
  // Only the region that follows the music looks at the whole measure
  const activeMeasure = usePlaybackValue(playback, (now) =>
    regionPreset === 'auto' ? document.measures[now.currentMeasureIndex] : undefined,
  );
  const patch = (next: Partial<FretboardSettings>) =>
    changeSettings((prev) => ({ ...prev, ...next }));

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

  const geometry = useNeckGeometry(instrument);
  const { neckLeft, neckRight, neckTop, neckHeight, fretEdges, getFretCenterX, getStringY } = geometry;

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
  const showNextPreview = Boolean(nextChord && activeChord && nextChord.symbol !== activeChord.symbol);

  return (
    <section className="panel-card" aria-label={`Braço (${instrument.label})`}>
      <div className="panel-card-header">
        <ChordHeadline
          chord={activeChord}
          nextChord={showNextPreview ? nextChord : undefined}
          isApproaching={isApproachingNextChord}
          showFunction={scaffolding.showHarmonicFunction}
        />

        <Popover
          label="Ajustes do braço"
          title="Escolher notas, região e rótulos do braço"
          buttonClassName="btn btn-quiet"
          trigger={
            <>
              <Icon name="settings" />
              Ajustar braço
            </>
          }
        >
          <div className="settings-list">
          <label className="settings-stack">
            Notas
            <select
              className="field"
              value={layerFilter}
              onChange={(e) => patch({ layer: e.target.value as TargetLayerFilter })}
              aria-label="Filtrar notas-alvo no braço"
            >
              <option value="all">Escala completa</option>
              <option value="tetrad">Tétrade (R-3-5-7)</option>
              <option value="triad">Tríade (R-3-5)</option>
              <option value="guide_tones">Notas-Guia (3ª e 7ª)</option>
              <option value="roots_only">Só Tônicas (R)</option>
            </select>
          </label>

          <label className="settings-stack">
            Região
            <select
              className="field"
              value={regionPreset}
              onChange={(e) => patch({ region: e.target.value as RegionPreset })}
            >
              <option value="all">Braço todo (0–20)</option>
              <option value="auto">Região ativa</option>
              <option value="0-5">Casas 0–5</option>
              <option value="4-9">Casas 4–9 (5ª)</option>
              <option value="7-12">Casas 7–12</option>
              <option value="12-17">Casas 12–17</option>
            </select>
          </label>

          <label className="settings-stack">
            Rótulos
            <select
              className="field"
              value={labelMode}
              onChange={(e) => patch({ labels: e.target.value as LabelMode })}
            >
              <option value="auto">
                Auto ({effectiveLabelMode === 'degree' ? 'Graus' : 'Notas'})
              </option>
              <option value="degree">Graus (R, 3, 5, 7)</option>
              <option value="note">Notas (C, E, G, B)</option>
            </select>
          </label>
          </div>
        </Popover>
      </div>

      <div className="fretboard-body">
        <div className="fretboard-svg-wrap">
          <NeckSvg
            geometry={geometry}
            label={`Braço interativo de ${instrument.label}`}
            activeStrings={activeStringNames}
            defs={
              <>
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
              </>
            }
            // Active region focus highlight
            underlay={
              activeRegion && (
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
              )
            }
          >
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
          </NeckSvg>
        </div>

        {/* Interval & Ghost Root Legend */}
        <div className="fretboard-legend">
          <div className="legend-items">
            <span className="legend-item">
              <span className="legend-swatch" style={{ background: theme.intervals.root }} />
              Tônica
            </span>
            <span className="legend-item">
              <span className="legend-swatch" style={{ background: theme.intervals.third }} />
              3ª
            </span>
            <span className="legend-item">
              <span className="legend-swatch" style={{ background: theme.intervals.fifth }} />
              5ª
            </span>
            <span className="legend-item">
              <span className="legend-swatch" style={{ background: theme.intervals.seventh }} />
              7ª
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
              Tocando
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
                Próxima nota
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
                Próxima tônica
              </span>
            )}
          </div>

          <span className="fretboard-status">
            {activeEvent?.kind === 'note' && activePos
              ? describeNote(activeEvent)
              : activeChord?.chordNotes.join(' – ')}
            {nextEvent?.kind === 'note' && nextPos && (
              <span className="fretboard-next">
                {' → '}
                {isSameNextPos ? 'repetir' : describeNote(nextEvent)}
              </span>
            )}
          </span>
        </div>
      </div>
    </section>
  );
};
