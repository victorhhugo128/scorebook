import React, { useMemo } from 'react';
import {
  classifyNoteRole,
  eventTones,
  midiToPitch,
  resolveChord,
  type EpartDocument,
  type ResolvedNoteEvent,
  type ResolvedTone,
} from '@epart/core';
import { usePlaybackValue } from '../hooks/usePlaybackValue';
import { activeChordIn, type PlaybackStore } from '../playback-store';
import { getIntervalColor, PIANO_KEY_COLORS, useTheme } from '../theme';
import type { ScaffoldingSettings } from '../types/studies';
import { ChordHeadline } from './ChordHeadline';

export interface KeyboardViewProps {
  document: EpartDocument;
  playback: PlaybackStore;
  scaffolding: ScaffoldingSettings;
}

const VIEW_WIDTH = 1144;
const WHITE_HEIGHT = 128;
const BLACK_HEIGHT = 78;
const TOP = 6;
const BLACK_CHROMAS = new Set([1, 3, 6, 8, 10]);

interface PianoKey {
  midi: number;
  isBlack: boolean;
  x: number;
  width: number;
}

export function buildPianoKeys(low: number, high: number, totalWidth: number): PianoKey[] {
  const isBlack = (midi: number) => BLACK_CHROMAS.has(midi % 12);
  const midis = Array.from({ length: high - low + 1 }, (_, i) => low + i);
  const whiteWidth = totalWidth / midis.filter((m) => !isBlack(m)).length;
  const blackWidth = whiteWidth * 0.62;
  let whites = 0;
  return midis.map((midi) =>
    isBlack(midi)
      ? { midi, isBlack: true, x: whites * whiteWidth - blackWidth / 2, width: blackWidth }
      : { midi, isBlack: false, x: whites++ * whiteWidth, width: whiteWidth },
  );
}

/** Piano keyboard with the current chord and scale, and what each hand is playing. */
export const KeyboardView: React.FC<KeyboardViewProps> = ({
  document,
  playback,
  scaffolding,
}) => {
  const { theme } = useTheme();
  const { low, high } = document.instrumentProfile.range;
  const activeChord = usePlaybackValue(playback, activeChordIn(document));
  const nextChord = usePlaybackValue(playback, (now) => now.nextChord);
  const activeEvent = usePlaybackValue(playback, (now) => now.activeEvent);
  const activeLeftEvent = usePlaybackValue(playback, (now) => now.activeLeftEvent);
  const nextEvent = usePlaybackValue(playback, (now) => now.nextEvent);
  const keys = useMemo(() => buildPianoKeys(low, high, VIEW_WIDTH), [low, high]);

  // Degree and role of each of the twelve notes against the current chord
  const chordMap = useMemo(() => {
    if (!activeChord) return [];
    const { intervals } = resolveChord(activeChord.symbol);
    const preferFlats = [...activeChord.chordNotes, ...activeChord.scaleNotes].some((n) =>
      n.slice(1).includes('b'),
    );
    return Array.from({ length: 12 }, (_, chroma) => {
      const name = midiToPitch(60 + chroma, preferFlats).replace(/\d+$/, '');
      return {
        name,
        ...classifyNoteRole(
          name,
          activeChord.root,
          activeChord.chordNotes,
          intervals,
          activeChord.scaleNotes,
        ),
      };
    });
  }, [activeChord]);

  const byMidi = (event?: ResolvedNoteEvent | null) =>
    new Map<number | undefined, ResolvedTone>(
      event ? eventTones(event).map((tone) => [tone.midi, tone]) : [],
    );
  const rightTones = byMidi(activeEvent);
  const leftTones = byMidi(activeLeftEvent);
  const nextTones = byMidi(nextEvent);

  const labelOf = (tone: ResolvedTone) =>
    scaffolding.showDegrees && tone.degree ? tone.degree : (tone.pitch ?? '').replace(/-?\d+$/, '');

  const leftColor = theme.intervals.fifth;

  const renderKey = ({ midi, isBlack, x, width }: PianoKey) => {
    const height = isBlack ? BLACK_HEIGHT : WHITE_HEIGHT;
    const playing = rightTones.get(midi) ?? leftTones.get(midi);
    const playingColor = rightTones.has(midi) ? theme.intervals.active : leftColor;
    const chordNote = chordMap[midi % 12];
    const isChordTone = chordNote && chordNote.role !== 'scale' && chordNote.role !== 'outside';
    const cx = x + width / 2;
    const markerY = TOP + height - (isBlack ? 13 : 16);

    return (
      <g key={midi}>
        <rect
          x={x}
          y={TOP}
          width={width}
          height={height}
          rx={2.5}
          fill={playing ? playingColor : isBlack ? PIANO_KEY_COLORS.black : PIANO_KEY_COLORS.white}
          stroke={nextTones.has(midi) && !playing ? theme.ui.warning : PIANO_KEY_COLORS.border}
          strokeWidth={nextTones.has(midi) && !playing ? 2.4 : 0.8}
        />
        {!playing && chordNote && chordNote.role !== 'outside' && (
          <g opacity={isChordTone ? 0.95 : 0.55}>
            <title>{`${midiToPitch(midi)} (${chordNote.degree})`}</title>
            <circle
              cx={cx}
              cy={markerY}
              r={isChordTone ? (isBlack ? 6.6 : 8.6) : 3.6}
              fill={getIntervalColor(theme, chordNote.role)}
            />
            {isChordTone && (
              <text
                x={cx}
                y={markerY + 2.8}
                textAnchor="middle"
                fill={
                  chordNote.role === 'root' || theme.mode === 'light'
                    ? theme.intervals.noteTextLight
                    : theme.intervals.noteTextDark
                }
                fontFamily="JetBrains Mono, monospace"
                fontSize="8"
                fontWeight="700"
              >
                {scaffolding.showDegrees ? chordNote.degree : chordNote.name}
              </text>
            )}
          </g>
        )}
        {playing && (
          <g
            fontFamily="JetBrains Mono, monospace"
            fontWeight="800"
            textAnchor="middle"
            fill={theme.intervals.activeText}
          >
            <text x={cx} y={markerY + 4} fontSize="9.5">
              {labelOf(playing)}
            </text>
            {scaffolding.showFingering && playing.finger !== undefined && (
              <text x={cx} y={markerY - 12} fontSize="11">
                {playing.finger}
              </text>
            )}
          </g>
        )}
        {!isBlack && midi % 12 === 0 && (
          <text
            x={cx}
            y={TOP + WHITE_HEIGHT + 14}
            textAnchor="middle"
            fill={theme.fretboard.fretNumber}
            fontFamily="JetBrains Mono, monospace"
            fontSize="10"
          >
            {midiToPitch(midi)}
          </text>
        )}
      </g>
    );
  };

  const legend = [
    ['Mão direita', theme.intervals.active],
    ['Mão esquerda', leftColor],
    ['Tônica', theme.intervals.root],
    ['3ª', theme.intervals.third],
    ['5ª', theme.intervals.fifth],
    ['7ª', theme.intervals.seventh],
    ['Escala', theme.intervals.scale],
  ];

  return (
    <section className="panel-card" aria-label="Teclado">
      <div className="panel-card-header">
        <ChordHeadline
          chord={activeChord}
          nextChord={nextChord?.symbol !== activeChord?.symbol ? nextChord : undefined}
          showFunction={scaffolding.showHarmonicFunction}
        />
      </div>
      <div className="fretboard-body">
        <div className="fretboard-svg-wrap">
          <svg
            viewBox={`0 0 ${VIEW_WIDTH} ${TOP + WHITE_HEIGHT + 20}`}
            width="100%"
            style={{ display: 'block', minWidth: 740 }}
            role="img"
            aria-label="Teclado de piano"
          >
            {keys.filter((key) => !key.isBlack).map(renderKey)}
            {keys.filter((key) => key.isBlack).map(renderKey)}
          </svg>
        </div>
        <div className="fretboard-legend">
          <div className="legend-items">
            {legend.map(([label, color]) => (
              <span key={label} className="legend-item">
                <span className="legend-swatch" style={{ background: color }} />
                {label}
              </span>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
};
