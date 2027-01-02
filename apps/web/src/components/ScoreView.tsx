import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  analyzeChordFunction,
  measureTicks,
  nearestPlace,
  noteAt,
  readNoteLine,
  toTicks,
  type EpartDocument,
  type HarmonicFunctionInfo,
  type InstrumentProfile,
  type NoteStep,
  type ResolvedMeasure,
  type ResolvedNoteEvent,
} from '@epart/core';
import { useFollowPlayhead } from '../hooks/useFollowPlayhead';
import { usePlaybackValue } from '../hooks/usePlaybackValue';
import { activeChordIn, inMeasure, type PlaybackStore } from '../playback-store';
import {
  getHarmonicFunctionColor,
  sheetTheme,
  themeVariables,
  useTheme,
  type ThemeTokens,
} from '../theme';
import { drawMeasure, measureWidths, neighborsOf } from '../draw-measure';
import {
  beatLabel,
  chordIndexAt,
  cursorX,
  layoutScoreRows,
  rowScale,
  showsAsChart,
  tickAtX,
  xAtTick,
  type DrawnNotes,
  type PlacedTick,
} from '../score-layout';
import type { Span } from '../hooks/useNoteReview';
import type { ScaffoldingSettings } from '../types/studies';
import type { Verdict } from '../assessment/align';
import type { ScoreVerdicts } from '../hooks/useAssessment';
import { LiveChordChart } from './ChordChart';
import { Icon } from './Icon';
import { MeasureNumber } from './MeasureNumber';

export interface ScoreViewProps {
  document: EpartDocument;
  scaffolding: ScaffoldingSettings;
  playback: PlaybackStore;
  loopEnabled: boolean;
  loopStart: number;
  loopEnd: number;
  onMeasureClick: (measureIndex: number, shiftKey: boolean) => void;
  /** Undefined while the music cannot be moved. */
  onPlayFrom?: (measureIndex: number) => void;
  /** The right button, or a long touch, on a measure. */
  onMenu?: (place: ScorePlace) => void;
  onResetLoop: () => void;
  /** Tells in which position the comping plays each chord of the chart. */
  showPositions?: boolean;
  /** What else can be done with the chords of the chart. */
  chartHint?: string;
  /** While the notes are being reviewed, a click picks a note instead of a measure. */
  review?: ScoreReview;
  /** What was heard of each note, while the player is assessed. */
  verdicts?: ScoreVerdicts;
}

/** What a click does: picks one note, adds or takes it out (Ctrl), or goes up to it (Shift). */
/** Where a menu was asked for: a measure and, under review, the note or rest under the pointer. */
export interface ScorePlace {
  measure: number;
  tick: number | null;
  x: number;
  y: number;
}

export type NotePick = 'only' | 'toggle' | 'range';

export interface ScoreReview {
  /** The selected notes, or a rest. */
  selected: readonly Span[];
  onSelect: (tick: number, pick: NotePick) => void;
  /** The places where a dragged note can be dropped. */
  step: NoteStep;
  /** Takes the notes that start at these ticks to another place. */
  onMove: (starts: readonly number[], ticks: number) => void;
}

/** Narrower than any phone. On one, the rows have a single measure, for no note to be out of sight. */
const MIN_ROW_WIDTH = 240;
/** A hand that moves less than this meant to click, not to drag. */
const DRAG_PX = 4;
/** How far from the middle of a note it can still be grabbed. */
const GRAB_PX = 16;

/** The note or rest at a pixel of a measure, if there is one close enough. */
function figureNear(points: readonly PlacedTick[], x: number): PlacedTick | null {
  // The last point is the barline
  const figures = points.slice(0, -1);
  const distance = (p: PlacedTick) => Math.abs(p.x - x);
  const nearest = figures.reduce<PlacedTick | null>(
    (a, b) => (a && distance(a) <= distance(b) ? a : b),
    null,
  );
  return nearest && distance(nearest) <= GRAB_PX ? nearest : null;
}

interface NoteDrag {
  /** Every note that goes along, and the one under the pointer. */
  starts: readonly number[];
  grabbed: number;
  /** From where the grabbed figure is written to where its note starts, as it may be a tied one. */
  figureTicks: number;
  /** From the middle of the figure to the pointer. */
  offsetX: number;
  from: { x: number; y: number };
  moved: boolean;
  /** How far the notes would go if they were dropped now. */
  ticks: number;
}

const CLEF_LABELS: Record<InstrumentProfile['clef'], string> = {
  bass: 'Clave de Fá 8vb',
  treble: 'Clave de Sol 8vb',
  grand: 'Claves de Sol e Fá',
};

interface MeasureRenderMeta extends DrawnNotes {
  /** How wide the measure was drawn. */
  width: number;
}

interface SingleMeasureSvgProps {
  document: EpartDocument;
  measure: ResolvedMeasure;
  isFirstInRow: boolean;
  isLastInRow: boolean;
  measureWidth: number;
  scaffolding: ScaffoldingSettings;
  theme: ThemeTokens;
  /** The props below only matter on screen; on paper nothing is playing. */
  isCurrentMeasure?: boolean;
  /** The chord being played, from zero; -1 for none. */
  activeChordIndex?: number;
  activeEventId?: string | null;
  /** Left-hand event being played, on two-staff instruments. */
  activeLeftEventId?: string | null;
  /** What the cursor follows. */
  playback?: PlaybackStore;
  inLoop?: boolean;
  onMeasureClick?: (measureIndex: number, shiftKey: boolean) => void;
  onPlayFrom?: (measureIndex: number) => void;
  /** Picks a note by the tick where it is; undefined when the notes are not being reviewed. */
  onNoteClick?: (tick: number, pick: NotePick) => void;
  /** What is selected in this measure. */
  selectedSpans?: readonly Span[];
  /** Where the notes being dragged would start in this measure. */
  dropStarts?: readonly number[];
  /** Tells where the figures were drawn, for the notes to be dragged. */
  onDrawn?: (measureIndex: number, points: readonly PlacedTick[]) => void;
  verdicts?: ScoreVerdicts[number];
}

/** Always the same list, or the measures with nothing selected would be drawn again. */
const NOTHING: readonly Span[] = [];
const NOWHERE: readonly number[] = [];

/** From where the notes may start to the middle of the first one. */
const FIRST_NOTE_PX = 18;

/**
 * The figures of a measure and its last barline, by when they are played. With nothing written, the
 * measure is a rest from beginning to end.
 */
function placesOf(
  measure: ResolvedMeasure,
  time: EpartDocument['time'],
  meta: DrawnNotes,
): PlacedTick[] {
  const figures =
    measure.events.length > 0
      ? measure.events.map((ev) => ({
          tick: toTicks(ev.startBeat),
          x: meta.eventPositions[ev.id],
        }))
      : [{ tick: 0, x: meta.noteStartX + FIRST_NOTE_PX }];
  return [...figures, { tick: measureTicks(time), x: meta.noteEndX }];
}

/** The color alone would not tell everyone what happened. */
const VERDICT_SIGNS: Record<Verdict, { sign: string; title: string } | null> = {
  right: null,
  early: { sign: '←', title: 'Adiantada' },
  late: { sign: '→', title: 'Atrasada' },
  wrong: { sign: '×', title: 'Nota errada' },
  partial: { sign: '−', title: 'Faltou uma nota' },
  missed: { sign: '○', title: 'Não foi ouvida' },
};

/**
 * Whether a measure would look the same. Of the document it only reads what is compared here, so
 * that changing one measure does not draw all the others again.
 */
function isSameMeasure(a: SingleMeasureSvgProps, b: SingleMeasureSvgProps): boolean {
  const { document: before, ...rest } = a;
  const { document: after, ...nextRest } = b;
  const keys = Object.keys({ ...rest, ...nextRest }) as Array<keyof typeof rest>;
  if (!keys.every((key) => Object.is(rest[key], nextRest[key]))) return false;
  if (before === after) return true;
  const { length } = after.measures;
  const { index } = b.measure;
  return (
    before.measures.length === length &&
    before.key === after.key &&
    before.time === after.time &&
    before.instrumentProfile === after.instrumentProfile &&
    // Ties and chords look at the neighbors
    before.measures[index - 1] === after.measures[index - 1] &&
    before.measures[(index + 1) % length] === after.measures[(index + 1) % length]
  );
}

/** The line that goes over the notes with the music, drawn apart because it may move on every frame. */
const Cursor: React.FC<{
  playback: PlaybackStore;
  notes: DrawnNotes;
  measureBeats: number;
  color: string;
}> = ({ playback, notes, measureBeats, color }) => {
  const left = usePlaybackValue(playback, (now) => cursorX(now, notes, measureBeats));
  if (left === null) return null;
  return (
    <div
      style={{
        position: 'absolute',
        top: 6,
        bottom: 8,
        left,
        width: 2.5,
        borderRadius: 2,
        background: color,
        boxShadow: `0 0 10px ${color}`,
        pointerEvents: 'none',
        transform: 'translateX(-1px)',
      }}
    />
  );
};

export const SingleMeasureSvg: React.FC<SingleMeasureSvgProps> = React.memo(
  ({
    document,
    measure,
    isFirstInRow,
    isLastInRow,
    measureWidth,
    scaffolding,
    theme,
    isCurrentMeasure = false,
    activeChordIndex = -1,
    activeEventId = null,
    activeLeftEventId = null,
    playback,
    inLoop = false,
    onMeasureClick,
    onPlayFrom,
    onNoteClick,
    selectedSpans = NOTHING,
    dropStarts = NOWHERE,
    onDrawn,
    verdicts,
  }) => {
    const isLastOverall = measure.index === document.measures.length - 1;
    const containerRef = useRef<HTMLDivElement | null>(null);
    const [meta, setMeta] = useState<MeasureRenderMeta | null>(null);

    const { showScore, showTab, showNoteNames, showDegrees, showFingering } = scaffolding;
    const {
      heldFromBefore,
      heldIntoNext,
      leftHeldFromBefore,
      leftHeldIntoNext,
      linkedBefore,
      linkedAfter,
    } = neighborsOf(document, measure.index);

    useEffect(() => {
      const host = containerRef.current;
      if (!host) return;
      const notes = drawMeasure(host, {
        measure,
        neighbors: {
          heldFromBefore,
          heldIntoNext,
          leftHeldFromBefore,
          leftHeldIntoNext,
          linkedBefore,
          linkedAfter,
        },
        time: document.time,
        songKey: document.key,
        instrument: document.instrumentProfile,
        width: measureWidth,
        isFirstInRow,
        isLastInRow,
        isLastOverall,
        layers: { showScore, showTab, showNoteNames, showDegrees, showFingering },
        theme,
      });
      setMeta(notes && { ...notes, width: measureWidth });
    }, [
      measure,
      heldFromBefore,
      heldIntoNext,
      leftHeldFromBefore,
      leftHeldIntoNext,
      linkedBefore,
      linkedAfter,
      document.time,
      document.key,
      document.instrumentProfile,
      measureWidth,
      isFirstInRow,
      isLastInRow,
      isLastOverall,
      showScore,
      showTab,
      showNoteNames,
      showDegrees,
      showFingering,
      theme,
    ]);

    const places = useMemo(
      () => (meta ? placesOf(measure, document.time, meta) : []),
      [meta, measure, document.time],
    );
    useEffect(() => onDrawn?.(measure.index, places), [onDrawn, measure.index, places]);

    // Lightweight active-note highlight directly on SVG elements (no VexFlow re-render). `meta`
    // changes whenever the notes are drawn again, and what was marked goes with the old ones
    useEffect(() => {
      const host = containerRef.current;
      if (!host) return;
      const svgEl = host.querySelector('svg');
      if (!svgEl) return;

      const prevHighlighted = svgEl.querySelectorAll('[data-epart-active="true"]');
      prevHighlighted.forEach((el) => {
        el.removeAttribute('data-epart-active');
        (el as SVGElement).style.filter = '';
      });

      if (!isCurrentMeasure) return;

      for (const id of [activeEventId, activeLeftEventId]) {
        if (!id) continue;
        svgEl.querySelectorAll(`[data-event-id="${id}"]`).forEach((el) => {
          el.setAttribute('data-epart-active', 'true');
          (el as SVGElement).style.filter = `drop-shadow(0 0 6px ${theme.score.activeNote})`;
        });
      }
    }, [activeEventId, activeLeftEventId, isCurrentMeasure, theme.score.activeNote, meta]);

    useEffect(() => {
      containerRef.current?.querySelectorAll('[data-event-id]').forEach((el) => {
        const verdict = verdicts?.[el.getAttribute('data-event-id') ?? ''];
        if (verdict) el.setAttribute('data-verdict', verdict);
        else el.removeAttribute('data-verdict');
      });
    }, [verdicts, meta]);

    const resolvedHarmonicFunctions = useMemo<Array<HarmonicFunctionInfo | undefined>>(() => {
      if (measure.chords.length === 0) return [];
      const nextMeasure =
        document.measures.length > 1
          ? document.measures[(measure.index + 1) % document.measures.length]
          : undefined;
      return measure.chords.map((seg, idx) => {
        if (seg.harmonicFunction) return seg.harmonicFunction;
        if (!document.key) return undefined;
        const nextSymbol =
          measure.chords[idx + 1]?.symbol ?? nextMeasure?.chords[0]?.symbol;
        return analyzeChordFunction(seg.symbol, document.key, nextSymbol);
      });
    }, [document.key, document.measures, measure.chords, measure.index]);

    const showHeaderChords =
      measure.chords.length > 0 &&
      (scaffolding.showChordsAndTips ||
        (scaffolding.showHarmonicFunction &&
          resolvedHarmonicFunctions.some((fn) => Boolean(fn))));

    const firstTick = measure.index * measureTicks(document.time);
    const tickOf = (event: ResolvedNoteEvent) => firstTick + toTicks(event.startBeat);

    const handleClick = (e: React.MouseEvent) => {
      if (!onNoteClick || !meta) return onMeasureClick?.(measure.index, e.shiftKey);
      const box = containerRef.current?.getBoundingClientRect();
      const pick = e.shiftKey ? 'range' : e.ctrlKey || e.metaKey ? 'toggle' : 'only';
      if (measure.events.length === 0) return onNoteClick(firstTick, pick);
      // A rest is only picked by itself, to put a note there
      const events = measure.events.filter((ev) => pick === 'only' || ev.kind !== 'rest');
      if (!box || events.length === 0) return;
      // The staves may be zoomed, so the click is brought to their own scale
      const x = ((e.clientX - box.left) / box.width) * meta.width;
      const distance = (ev: ResolvedNoteEvent) => Math.abs((meta.eventPositions[ev.id] ?? 0) - x);
      const nearest = events.reduce((a, b) => (distance(b) < distance(a) ? b : a));
      onNoteClick(tickOf(nearest), pick);
    };

    const noteMarks =
      onNoteClick && meta
        ? // Without the barline
          places.slice(0, -1).flatMap((place) => {
            const tick = firstTick + place.tick;
            const selected =
              selectedSpans.some((s) => tick >= s.start && tick < s.start + s.length);
            const doubtful = measure.review?.some((beat) => toTicks(beat) === place.tick);
            if (!selected && !doubtful) return [];
            const kind = `${selected ? ' is-selected' : ''}${doubtful ? ' is-doubtful' : ''}`;
            return [
              <span
                key={place.tick}
                className={`note-mark${kind}`}
                style={{ left: place.x }}
              />,
            ];
          })
        : null;

    const verdictSigns =
      verdicts && meta
        ? measure.events.flatMap((ev, idx) => {
            const verdict = verdicts[ev.id];
            const mark = verdict && VERDICT_SIGNS[verdict];
            // Tied figures are a single note
            const continues = idx === 0 ? heldFromBefore : measure.events[idx - 1].tie;
            if (!mark || continues) return [];
            return [
              <span
                key={ev.id}
                className="verdict-sign"
                data-verdict={verdict}
                style={{ left: meta.eventPositions[ev.id] }}
                title={mark.title}
              >
                {mark.sign}
              </span>,
            ];
          })
        : null;

    return (
      <div
        className={`score-measure-wrapper${inLoop ? ' in-loop' : ''}${
          isCurrentMeasure ? ' is-current' : ''
        }`}
        data-measure={measure.index}
        style={{ width: measureWidth }}
        // Shift would also select the text on the page
        onMouseDown={(e) => e.shiftKey && e.preventDefault()}
        onClick={handleClick}
        title={
          onNoteClick
            ? `Compasso ${measure.number} — Clique em uma nota para corrigir e ouvir a partir dela, ou arraste para outro tempo`
            : measure.tip
            ? `Compasso ${measure.number}: ${measure.tip}`
            : `Compasso ${measure.number} — Clique para definir loop`
        }
      >
        <div className="score-measure-header">
          <MeasureNumber index={measure.index} number={measure.number} onPlayFrom={onPlayFrom} />

          {measure.section && (
            <span className="score-measure-section">{measure.section}</span>
          )}

          {showHeaderChords && (
            <div
              className="score-chord-strip"
              style={{
                gridTemplateColumns: measure.chords
                  .map((seg) => `${Math.max(0.5, seg.durationBeats)}fr`)
                  .join(' '),
              }}
            >
              {measure.chords.map((seg, idx) => {
                const segActive = isCurrentMeasure && idx === activeChordIndex;
                const fn = resolvedHarmonicFunctions[idx];
                const fnColor = fn ? getHarmonicFunctionColor(theme, fn.category) : undefined;
                return (
                  <div key={idx} className="score-chord-item">
                    {scaffolding.showChordsAndTips && (
                      <span
                        className={`score-chord-symbol${segActive ? ' active-chord' : ''}`}
                      >
                        {seg.symbol}
                      </span>
                    )}
                    {scaffolding.showHarmonicFunction && fn && fnColor && (
                      <span
                        className="roman-numeral"
                        style={{ color: fnColor }}
                        title={`${fn.roman} · ${fn.label}: ${fn.description}`}
                      >
                        {fn.roman}
                      </span>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <div className="score-measure-svg-host">
          <div ref={containerRef} />
          {noteMarks}
          {meta &&
            dropStarts.map((tick) => (
              <span
                key={tick}
                className="note-mark is-drop"
                style={{ left: xAtTick(places, tick - firstTick) }}
              >
                <span>{beatLabel(tick - firstTick, document.time.beatUnitQuarter)}</span>
              </span>
            ))}
          {verdictSigns}
          {playback && meta && isCurrentMeasure && (
            <Cursor
              playback={playback}
              notes={meta}
              measureBeats={document.time.quarterBeats}
              color={theme.score.cursor}
            />
          )}
        </div>
      </div>
    );
  },
  isSameMeasure,
);

SingleMeasureSvg.displayName = 'SingleMeasureSvg';

type LiveMeasureProps = Omit<
  SingleMeasureSvgProps,
  'isCurrentMeasure' | 'activeChordIndex' | 'activeEventId' | 'activeLeftEventId'
> & { playback: PlaybackStore };

/** A measure on screen. It follows the music by itself, so that only the one being played is redrawn. */
const LiveMeasure: React.FC<LiveMeasureProps> = (props) => {
  const { playback, measure } = props;
  const { index, chords } = measure;
  return (
    <SingleMeasureSvg
      {...props}
      isCurrentMeasure={usePlaybackValue(playback, inMeasure(index, () => true, false))}
      activeChordIndex={usePlaybackValue(
        playback,
        inMeasure(index, (now) => chordIndexAt(chords, now.currentBeat), -1),
      )}
      activeEventId={usePlaybackValue(playback, inMeasure(index, (now) => now.activeEventId, null))}
      activeLeftEventId={usePlaybackValue(
        playback,
        inMeasure(index, (now) => now.activeLeftEvent?.id ?? null, null),
      )}
    />
  );
};

/** The tip of the measure being played, if it has one. */
const ScoreTip: React.FC<{ document: EpartDocument; playback: PlaybackStore }> = ({
  document,
  playback,
}) => {
  const measure = usePlaybackValue(playback, (now) => document.measures[now.currentMeasureIndex]);
  const symbol = usePlaybackValue(playback, (now) => activeChordIn(document)(now)?.symbol);
  if (!measure?.tip) return null;
  return (
    <>
      <strong>
        Compasso {measure.number}
        {symbol ? ` · ${symbol}` : ''}
      </strong>{' '}
      {measure.tip}
    </>
  );
};

export const ScoreView: React.FC<ScoreViewProps> = ({
  document,
  scaffolding,
  playback,
  loopEnabled,
  loopStart,
  loopEnd,
  onMeasureClick,
  onPlayFrom,
  onMenu,
  onResetLoop,
  showPositions,
  chartHint,
  review,
  verdicts,
}) => {
  const appTheme = useTheme().theme;
  const theme = sheetTheme(appTheme);
  // Everything inside takes the colors of the sheet, when it has its own
  const sheetStyle = useMemo<React.CSSProperties | undefined>(
    () => appTheme.sheet && { ...themeVariables(appTheme.sheet), colorScheme: appTheme.sheet.mode },
    [appTheme],
  );
  // The same function for the whole life of the score, or every render would redraw all measures
  const onMeasureClickRef = useRef(onMeasureClick);
  onMeasureClickRef.current = onMeasureClick;
  const clickMeasure = useCallback(
    (index: number, shiftKey: boolean) => onMeasureClickRef.current(index, shiftKey),
    [],
  );
  const onPlayFromRef = useRef(onPlayFrom);
  onPlayFromRef.current = onPlayFrom;
  const playFrom = useCallback((index: number) => onPlayFromRef.current?.(index), []);
  const onSelectRef = useRef(review?.onSelect);
  onSelectRef.current = review?.onSelect;
  const clickNote = useCallback(
    (tick: number, pick: NotePick) => onSelectRef.current?.(tick, pick),
    [],
  );
  const { clef, strings } = document.instrumentProfile;
  const showTab = scaffolding.showTab && strings.length > 0;
  const containerRef = useRef<HTMLDivElement | null>(null);
  const sectionRef = useRef<HTMLElement | null>(null);
  const [viewport, setViewport] = useState({ width: 960, scale: 1 });
  const viewportWidth = viewport.width;

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const update = () => {
      const available = el.clientWidth - 36;
      // Bigger notes instead of longer staves on wide screens
      const scale = Math.min(1.35, Math.max(1, available / 1400));
      setViewport({ width: Math.max(MIN_ROW_WIDTH, Math.floor(available / scale)), scale });
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  useFollowPlayhead(sectionRef, playback, {
    enabled: loopEnabled,
    start: loopStart,
    end: loopEnd,
  });

  const { showScore, showNoteNames, showDegrees, showFingering } = scaffolding;
  const rows = useMemo(() => {
    const layers = { showScore, showTab, showNoteNames, showDegrees, showFingering };
    return layoutScoreRows(document, viewportWidth, measureWidths(document, layers));
  }, [document, viewportWidth, showScore, showTab, showNoteNames, showDegrees, showFingering]);

  const isPartialLoop =
    loopEnabled && (loopStart > 0 || loopEnd < document.measures.length - 1);

  const inSelection = (index: number) =>
    isPartialLoop && index >= loopStart && index <= loopEnd;

  const ticks = measureTicks(document.time);
  const selected = review?.selected ?? NOTHING;
  /** Only the measures that show something selected hear about it, so the others are not redrawn. */
  const selectedIn = useMemo(() => {
    const byMeasure = new Map<number, Span[]>();
    for (const span of selected) {
      const last = Math.floor((span.start + span.length - 1) / ticks);
      for (let index = Math.floor(span.start / ticks); index <= last; index++) {
        byMeasure.set(index, [...(byMeasure.get(index) ?? []), span]);
      }
    }
    return byMeasure;
  }, [selected, ticks]);

  const drawnRef = useRef(new Map<number, readonly PlacedTick[]>());
  const onDrawn = useCallback((index: number, points: readonly PlacedTick[]) => {
    drawnRef.current.set(index, points);
  }, []);

  /** The measure under the pointer and where in it, in the scale it was drawn. */
  const placeUnder = (target: Element | null, clientX: number) => {
    const el = target?.closest<HTMLElement>('[data-measure]');
    if (!el || !containerRef.current?.contains(el)) return null;
    const index = Number(el.dataset.measure);
    const points = drawnRef.current.get(index);
    const box = el.getBoundingClientRect();
    // The staves may be zoomed
    const x = (clientX - box.left) / (box.width / parseFloat(el.style.width));
    return points ? { index, points, x } : null;
  };

  const dragRef = useRef<NoteDrag | null>(null);
  // The end of a drag may be a click too
  const skipClickRef = useRef(false);
  const [drop, setDrop] = useState<{ starts: readonly number[]; ticks: number } | null>(null);
  const isDragging = drop !== null;

  const grabNote = (e: React.PointerEvent) => {
    dragRef.current = null;
    skipClickRef.current = false;
    if (!review || e.button !== 0 || e.shiftKey || e.ctrlKey || e.metaKey) return;
    const target = e.target as Element;
    const place = target.closest('button') ? null : placeUnder(target, e.clientX);
    if (!place) return;
    const figure = figureNear(place.points, place.x);
    if (!figure) return;
    const tick = place.index * ticks + figure.tick;
    const note = noteAt(readNoteLine(document), tick);
    if (!note) return;
    const isSelected = review.selected.some((span) => span.start === note.start);
    dragRef.current = {
      starts: isSelected ? review.selected.map((span) => span.start) : [note.start],
      grabbed: note.start,
      figureTicks: tick - note.start,
      offsetX: place.x - figure.x,
      from: { x: e.clientX, y: e.clientY },
      moved: false,
      ticks: 0,
    };
  };

  const openMenu = (e: React.MouseEvent) => {
    const target = e.target as Element;
    const measure = target.closest<HTMLElement>('[data-measure]')?.dataset.measure;
    if (!onMenu || measure === undefined) return;
    e.preventDefault();
    const place =
      review && !target.closest('.score-measure-header') ? placeUnder(target, e.clientX) : null;
    const figure = place && figureNear(place.points, place.x);
    const index = Number(measure);
    onMenu({
      measure: index,
      tick: figure ? index * ticks + figure.tick : null,
      x: e.clientX,
      y: e.clientY,
    });
  };

  const dragNote = (e: PointerEvent) => {
    const drag = dragRef.current;
    if (!drag || !review) return;
    if (!(e.buttons & 1)) return letGo();
    if (!drag.moved) {
      if (Math.hypot(e.clientX - drag.from.x, e.clientY - drag.from.y) < DRAG_PX) return;
      drag.moved = true;
    }
    const place = placeUnder(window.document.elementFromPoint(e.clientX, e.clientY), e.clientX);
    if (place) {
      const under = place.index * ticks + tickAtX(place.points, place.x - drag.offsetX);
      const wanted = under - drag.figureTicks;
      const nearest = nearestPlace(document, wanted, review.step);
      // Where it was is also a place to drop it, even off the grid of the step
      const isBack = Math.abs(wanted - drag.grabbed) <= Math.abs(wanted - nearest);
      drag.ticks = isBack ? 0 : nearest - drag.grabbed;
    } else {
      // Out of the score there is nowhere to drop it
      drag.ticks = 0;
    }
    setDrop((prev) =>
      prev?.ticks === drag.ticks ? prev : { starts: drag.starts, ticks: drag.ticks },
    );
  };

  const letGo = () => {
    dragRef.current = null;
    setDrop(null);
  };

  const dropNote = () => {
    const drag = dragRef.current;
    letGo();
    if (!drag?.moved) return;
    skipClickRef.current = true;
    if (drag.ticks !== 0) review?.onMove(drag.starts, drag.ticks);
  };

  // On the window, as the pointer may leave the score with the note
  const dragHandlers = useRef({ dragNote, dropNote, letGo });
  dragHandlers.current = { dragNote, dropNote, letGo };
  const canDrag = review !== undefined;
  useEffect(() => {
    if (!canDrag) return;
    const onMove = (e: PointerEvent) => dragHandlers.current.dragNote(e);
    const onUp = () => dragHandlers.current.dropNote();
    const onCancel = () => dragHandlers.current.letGo();
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || !dragRef.current?.moved) return;
      skipClickRef.current = true;
      onCancel();
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onCancel);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      onCancel();
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onCancel);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [canDrag]);

  /** As with the selection, only the measures that get a note hear about it. */
  const dropIn = useMemo(() => {
    const byMeasure = new Map<number, number[]>();
    for (const start of drop?.starts ?? []) {
      const at = start + drop!.ticks;
      const index = Math.floor(at / ticks);
      byMeasure.set(index, [...(byMeasure.get(index) ?? []), at]);
    }
    return byMeasure;
  }, [drop, ticks]);

  const asChart = showsAsChart(document, scaffolding);
  const title = asChart
    ? 'Grade harmônica'
    : [
        scaffolding.showScore && `Partitura (${CLEF_LABELS[clef]})`,
        showTab && `Tablatura (${strings.length} cordas)`,
      ]
        .filter(Boolean)
        .join(' e ');

  return (
    <section
      ref={sectionRef}
      className={`panel-card score-card${verdicts ? ' is-assessed' : ''}`}
      style={sheetStyle}
      aria-label={title}
    >
      <div className="score-toolbar">
        <p className="score-tip">
          {/* The chart already shows each tip inside its measure */}
          {!asChart && scaffolding.showChordsAndTips && (
            <ScoreTip document={document} playback={playback} />
          )}
        </p>
        {/* While reviewing, a click picks a note instead */}
        {isPartialLoop && loopStart === loopEnd && !review && (
          <span className="score-hint">Clique em outro para completar o trecho</span>
        )}
        {isPartialLoop ? (
          <button
            type="button"
            className="btn score-loop-chip"
            onClick={onResetLoop}
            title="Voltar a repetir a música toda"
          >
            {loopStart === loopEnd
              ? `Repetindo o compasso ${loopStart + 1}`
              : `Repetindo ${loopStart + 1} a ${loopEnd + 1}`}
            <Icon name="close" size={14} />
          </button>
        ) : (
          <span className="score-hint">
            {review
              ? 'Clique em uma nota para corrigir, ou em uma pausa para pôr uma nota · Arraste para mudar o tempo · Ctrl ou Shift + clique seleciona várias'
              : 'Clique em um compasso para repetir um trecho, ou no número para tocar dali'}
            {asChart && chartHint && ` · ${chartHint}`}
          </span>
        )}
      </div>

      <div className="score-viewport" ref={containerRef} onContextMenu={openMenu}>
        {asChart ? (
          <LiveChordChart
            document={document}
            scaffolding={scaffolding}
            theme={theme}
            showPositions={showPositions}
            playback={playback}
            inSelection={inSelection}
            onMeasureClick={onMeasureClick}
            onPlayFrom={onPlayFrom}
          />
        ) : (
          <div
            className={`score-measures-grid${review ? ' is-reviewing' : ''}${
              isDragging ? ' is-dragging' : ''
            }`}
            style={{ zoom: viewport.scale }}
            onPointerDown={grabNote}
            onClickCapture={(e) => {
              if (skipClickRef.current) e.stopPropagation();
              skipClickRef.current = false;
            }}
          >
            {rows.map((row, rowIdx) => (
              <div
                key={rowIdx}
                style={{
                  display: 'flex',
                  width: '100%',
                  alignItems: 'flex-start',
                  marginBottom: 8,
                  zoom: rowScale(row, viewportWidth),
                }}
              >
                {row.map(({ measure, width }, colIdx) => (
                  <LiveMeasure
                    key={measure.index}
                    document={document}
                    measure={measure}
                    isFirstInRow={colIdx === 0}
                    isLastInRow={colIdx === row.length - 1}
                    measureWidth={width}
                    scaffolding={scaffolding}
                    theme={theme}
                    playback={playback}
                    inLoop={inSelection(measure.index)}
                    onMeasureClick={clickMeasure}
                    onPlayFrom={onPlayFrom && playFrom}
                    onNoteClick={review && clickNote}
                    selectedSpans={selectedIn.get(measure.index)}
                    dropStarts={dropIn.get(measure.index)}
                    onDrawn={onDrawn}
                    verdicts={verdicts?.[measure.index]}
                  />
                ))}
              </div>
            ))}
          </div>
        )}
      </div>
    </section>
  );
};
