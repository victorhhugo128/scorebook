import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Accidental,
  Annotation,
  Articulation,
  Barline,
  Beam,
  Dot,
  Flow,
  Formatter,
  type Note,
  Renderer,
  Stave,
  StaveConnector,
  StaveNote,
  StaveTie,
  Stem,
  TabNote,
  TabStave,
  TabTie,
  Tuplet,
  Voice,
} from 'vexflow';
import {
  analyzeChordFunction,
  eventTones,
  linkInto,
  measureTicks,
  nearestPlace,
  noteAt,
  readNoteLine,
  toTicks,
  type DurationDenom,
  type EpartDocument,
  type HarmonicFunctionInfo,
  type InstrumentProfile,
  type NoteStep,
  type ResolvedMeasure,
  type ResolvedNoteEvent,
  type ResolvedTone,
} from '@epart/core';
import { useFollowPlayhead } from '../hooks/useFollowPlayhead';
import { usePlaybackValue } from '../hooks/usePlaybackValue';
import { activeChordIn, inMeasure, type PlaybackStore } from '../playback-store';
import { getHarmonicFunctionColor, getIntervalColor, useTheme, type ThemeTokens } from '../theme';
import {
  beatLabel,
  chordIndexAt,
  cursorX,
  findTriplets,
  layoutScoreRows,
  showsAsChart,
  tickAtX,
  xAtTick,
  type DrawnNotes,
  type PlacedTick,
} from '../score-layout';
import { arcOver, drawLink, linkLetter, type LinkEnds } from '../score-links';
import type { Span } from '../hooks/useNoteReview';
import type { ScaffoldingSettings } from '../types/studies';
import type { Verdict } from '../assessment/align';
import type { ScoreVerdicts } from '../hooks/useAssessment';
import { LiveChordChart } from './ChordChart';
import { Icon } from './Icon';

export interface ScoreViewProps {
  document: EpartDocument;
  scaffolding: ScaffoldingSettings;
  playback: PlaybackStore;
  loopEnabled: boolean;
  loopStart: number;
  loopEnd: number;
  onMeasureClick: (measureIndex: number, shiftKey: boolean) => void;
  /** The right button, or a long touch, on a measure. */
  onMenu?: (place: ScorePlace) => void;
  onResetLoop: () => void;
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

const KEY_SIGNATURE_ACCIDENTALS: Record<string, Record<string, '#' | 'b'>> = {
  C: {},
  Am: {},
  G: { F: '#' },
  Em: { F: '#' },
  D: { F: '#', C: '#' },
  Bm: { F: '#', C: '#' },
  A: { F: '#', C: '#', G: '#' },
  'F#m': { F: '#', C: '#', G: '#' },
  E: { F: '#', C: '#', G: '#', D: '#' },
  'C#m': { F: '#', C: '#', G: '#', D: '#' },
  B: { F: '#', C: '#', G: '#', D: '#', A: '#' },
  'G#m': { F: '#', C: '#', G: '#', D: '#', A: '#' },
  'F#': { F: '#', C: '#', G: '#', D: '#', A: '#', E: '#' },
  'C#': { F: '#', C: '#', G: '#', D: '#', A: '#', E: '#', B: '#' },
  F: { B: 'b' },
  Dm: { B: 'b' },
  Bb: { B: 'b', E: 'b' },
  Gm: { B: 'b', E: 'b' },
  Eb: { B: 'b', E: 'b', A: 'b' },
  Cm: { B: 'b', E: 'b', A: 'b' },
  Ab: { B: 'b', E: 'b', A: 'b', D: 'b' },
  Fm: { B: 'b', E: 'b', A: 'b', D: 'b' },
  Db: { B: 'b', E: 'b', A: 'b', D: 'b', G: 'b' },
  Bbm: { B: 'b', E: 'b', A: 'b', D: 'b', G: 'b' },
  Gb: { B: 'b', E: 'b', A: 'b', D: 'b', G: 'b', C: 'b' },
  Ebm: { B: 'b', E: 'b', A: 'b', D: 'b', G: 'b', C: 'b' },
};

const VALID_VEXFLOW_KEYS = new Set(Object.keys(KEY_SIGNATURE_ACCIDENTALS));

function normalizeKeyForVexFlow(key?: string): string | null {
  if (!key) return null;
  const trimmed = key.trim();
  if (VALID_VEXFLOW_KEYS.has(trimmed)) return trimmed;
  // Support forms like "G major" or "D minor"
  const m = /^([A-G][#b]?)\s*(maj|major|min|minor|m)?$/i.exec(trimmed);
  if (!m) return null;
  const root = m[1][0].toUpperCase() + m[1].slice(1);
  const qual = (m[2] ?? '').toLowerCase();
  const candidate = qual === 'm' || qual === 'min' || qual === 'minor' ? `${root}m` : root;
  return VALID_VEXFLOW_KEYS.has(candidate) ? candidate : null;
}

function durationToVex(denom: DurationDenom, dotted: boolean, isRest: boolean): string {
  const baseMap: Record<DurationDenom, string> = {
    1: 'w',
    2: 'h',
    4: 'q',
    8: '8',
    16: '16',
    32: '32',
  };
  let dur = baseMap[denom] ?? 'q';
  if (dotted) dur += 'd';
  if (isRest) dur += 'r';
  return dur;
}

function parsePitchParts(pitch: string): { letter: string; accidental: string; octave: number } | null {
  const match = /^([A-Ga-g])([#b]{0,2})(-?\d+)$/.exec(pitch.trim());
  if (!match) return null;
  return {
    letter: match[1].toUpperCase(),
    accidental: match[2] ?? '',
    octave: Number.parseInt(match[3], 10),
  };
}

function pitchClassLabel(pitch?: string): string {
  if (!pitch) return '';
  const parts = parsePitchParts(pitch);
  if (!parts) return pitch;
  return `${parts.letter}${parts.accidental}`;
}

function toVexKey(displayPitch: string): string {
  const parts = parsePitchParts(displayPitch);
  if (!parts) return 'd/3';
  return `${parts.letter.toLowerCase()}${parts.accidental}/${parts.octave}`;
}

/** What is written over a note; `isLinked` when an arc or a line already tells where it comes from. */
function formatTechniqueLabel(techniques: ResolvedNoteEvent['techniques'], isLinked: boolean): string {
  const labels: string[] = [];
  for (const t of techniques) {
    if (isLinked && t !== 'S' && t !== 'P') continue;
    if (t === 'h') labels.push('H');
    else if (t === 'p') labels.push('P');
    else if (t === '/') labels.push('/');
    else if (t === '\\') labels.push('\\');
    else if (t === 'S') labels.push('S');
    else if (t === 'P') labels.push('Pop');
  }
  return labels.join(' ');
}

const CLEF_LABELS: Record<InstrumentProfile['clef'], string> = {
  bass: 'Clave de Fá 8vb',
  treble: 'Clave de Sol 8vb',
  grand: 'Claves de Sol e Fá',
};

/** Middle line of each staff, where rests and ghost notes sit. */
const CLEF_CENTER = { bass: 'd/3', treble: 'b/4' };

/** Labels of all notes in an event, lowest first and without repeats. */
function joinToneLabels(labels: Array<string | number | undefined>): string {
  return [...new Set(labels.filter((label) => label !== undefined && label !== ''))].join(' ');
}

/** Tones of an event from the lowest to the highest, the order VexFlow needs. */
function tonesLowToHigh(event: ResolvedNoteEvent) {
  return eventTones(event).sort((a, b) => (a.midi ?? 0) - (b.midi ?? 0));
}

/** Brackets with a "3", also over groups that do not have three notes. */
function tripletBrackets(events: ResolvedNoteEvent[], notes: Note[]): Tuplet[] {
  return findTriplets(events).map(
    (group) => new Tuplet(group.map((idx) => notes[idx]), { num_notes: 3, notes_occupied: 2 }),
  );
}

interface MeasureRenderMeta extends DrawnNotes {
  measureIndex: number;
  width: number;
  height: number;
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

/** The figures of a measure and its last barline, by when they are played. */
function placesOf(
  measure: ResolvedMeasure,
  time: EpartDocument['time'],
  meta: Pick<MeasureRenderMeta, 'eventPositions' | 'noteEndX'>,
): PlacedTick[] {
  return [
    ...measure.events.map((ev) => ({ tick: toTicks(ev.startBeat), x: meta.eventPositions[ev.id] })),
    { tick: measureTicks(time), x: meta.noteEndX },
  ];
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

/** Whether a measure begins with the note the one before is still holding. */
function isHeldInto(document: EpartDocument, measureIndex: number): boolean {
  const last = document.measures[measureIndex - 1]?.events.at(-1);
  const first = document.measures[measureIndex]?.events[0];
  if (!last?.tie || !first) return false;
  const sound = (event: ResolvedNoteEvent) => eventTones(event).map((t) => t.midi).join();
  return sound(last) !== '' && sound(last) === sound(first);
}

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
    onNoteClick,
    selectedSpans = NOTHING,
    dropStarts = NOWHERE,
    onDrawn,
    verdicts,
  }) => {
    const isFirstOverall = measure.index === 0;
    const isLastOverall = measure.index === document.measures.length - 1;
    const containerRef = useRef<HTMLDivElement | null>(null);
    const [meta, setMeta] = useState<MeasureRenderMeta | null>(null);

    const showScore = scaffolding.showScore;
    const { clef, displayOctaveShift, strings } = document.instrumentProfile;
    const numStrings = strings.length;
    const showTab = scaffolding.showTab && numStrings > 0;
    const isGrand = clef === 'grand';
    // Treble parts carry chords and high notes, which need room above the staff
    const headroom = showScore && clef !== 'bass' ? 20 : 0;
    const vexKeySig = normalizeKeyForVexFlow(document.key);
    const heldFromBefore = isHeldInto(document, measure.index);
    const heldIntoNext = isHeldInto(document, measure.index + 1);
    // Notes of the neighbors, only when linked to the ones here: they are part of the drawing
    const lastBefore = document.measures[measure.index - 1]?.events.at(-1);
    const firstAfter = document.measures[measure.index + 1]?.events[0];
    const linkedBefore = linkInto(lastBefore, measure.events[0]) ? lastBefore : undefined;
    const linkedAfter = linkInto(measure.events.at(-1), firstAfter) ? firstAfter : undefined;

    const svgHeight = useMemo(() => {
      const topPadding = 6;
      const scoreHeight = showScore ? (isGrand ? 216 : 108) : 0;
      const tabHeight = showTab ? 28 + numStrings * 13 : 0;
      const overlayExtra =
        (scaffolding.showNoteNames ? 16 : 0) +
        (scaffolding.showDegrees ? 16 : 0) +
        (scaffolding.showFingering ? 14 : 0);
      return topPadding + headroom + scoreHeight + tabHeight + overlayExtra + 18;
    }, [
      showScore,
      isGrand,
      headroom,
      showTab,
      numStrings,
      scaffolding.showNoteNames,
      scaffolding.showDegrees,
      scaffolding.showFingering,
    ]);

    useEffect(() => {
      const host = containerRef.current;
      if (!host) return;
      host.innerHTML = '';

      if (!showScore && !showTab) {
        setMeta(null);
        return;
      }

      const renderer = new Renderer(host, Renderer.Backends.SVG);
      renderer.resize(measureWidth, svgHeight);
      const context = renderer.getContext();
      context.setFont('Inter', 11, '600');
      context.setStrokeStyle(theme.score.noteStroke);
      context.setFillStyle(theme.score.noteFill);
      context.setBackgroundFillStyle(theme.score.bg);

      const topY = 4 + headroom;
      const scoreY = topY;
      const tabY = showScore ? scoreY + 106 : topY + 14;

      // Neighbours share a barline: only the measure on its right draws it
      const setBarlines = (target: Stave) => {
        if (isFirstInRow) target.setBegBarType(Barline.type.NONE);
        target.setEndBarType(
          isLastOverall ? Barline.type.END : isLastInRow ? Barline.type.SINGLE : Barline.type.NONE,
        );
      };

      const createStave = (y: number, staveClef: 'bass' | 'treble'): Stave => {
        const created = new Stave(0, y, measureWidth);
        created.setStyle({
          strokeStyle: theme.score.staffLine,
          fillStyle: theme.score.noteFill,
        });
        if (isFirstInRow) {
          created.addClef(staveClef);
          if (vexKeySig) {
            created.addKeySignature(vexKeySig);
          }
        }
        if (isFirstOverall) {
          created.addTimeSignature(document.time.raw);
        }
        setBarlines(created);
        created.setContext(context).draw();
        return created;
      };

      const mainClef = isGrand ? 'treble' : clef;
      const stave = showScore ? createStave(scoreY, mainClef) : null;
      const leftStave = showScore && isGrand ? createStave(scoreY + 106, 'bass') : null;
      let tabStave: TabStave | null = null;

      if (showTab) {
        tabStave = new TabStave(0, tabY, measureWidth, {
          num_lines: numStrings,
          spacing_between_lines_px: 13,
        });
        tabStave.setStyle({
          strokeStyle: theme.score.tabString,
          fillStyle: theme.score.tabText,
        });
        if (isFirstInRow) {
          tabStave.addClef('tab');
        }
        if (isFirstOverall && !showScore) {
          tabStave.addTimeSignature(document.time.raw);
        }
        setBarlines(tabStave);
        tabStave.setContext(context).draw();
      }

      if (stave && tabStave) {
        const alignedStartX = Math.max(stave.getNoteStartX(), tabStave.getNoteStartX());
        stave.setNoteStartX(alignedStartX);
        tabStave.setNoteStartX(alignedStartX);
      }

      if (stave && leftStave) {
        const startX = Math.max(stave.getNoteStartX(), leftStave.getNoteStartX());
        stave.setNoteStartX(startX);
        leftStave.setNoteStartX(startX);
        if (isFirstInRow) {
          const connector = new StaveConnector(stave, leftStave);
          connector.setType('singleLeft');
          connector.setStyle({ strokeStyle: theme.score.staffLine, fillStyle: theme.score.staffLine });
          connector.setContext(context).draw();
        }
      }

      if (stave && tabStave && isFirstInRow) {
        const connector = new StaveConnector(stave, tabStave);
        connector.setType('singleLeft');
        connector.setStyle({ strokeStyle: theme.score.staffLine, fillStyle: theme.score.staffLine });
        connector.setContext(context).draw();
      }

      // Build notes for both staves
      const events = measure.events;
      const staveNotes: StaveNote[] = [];
      const tabNotes: TabNote[] = [];
      const eventIndexToStaveNote = new Map<number, StaveNote>();
      const eventIndexToTabNote = new Map<number, TabNote>();

      // Track accidentals per letter+octave within measure starting from key signature
      const keyAccMap = vexKeySig ? KEY_SIGNATURE_ACCIDENTALS[vexKeySig] ?? {} : {};
      const activeAccidentalState = new Map<string, string>();

      // Accidentals apply per staff
      const getRequiredAccidental = (displayPitch: string, staff: string): string | null => {
        const parts = parsePitchParts(displayPitch);
        if (!parts) return null;
        const slot = `${staff}:${parts.letter}${parts.octave}`;
        const current = activeAccidentalState.has(slot)
          ? activeAccidentalState.get(slot)!
          : keyAccMap[parts.letter] ?? '';
        if (parts.accidental !== current) {
          activeAccidentalState.set(slot, parts.accidental);
          return parts.accidental === '' ? 'n' : parts.accidental;
        }
        return null;
      };

      const stringIndexMap = new Map<string, number>();
      document.instrumentProfile.strings.forEach((s, idx) => {
        // VexFlow TabStave: string 1 = top line (G), string N = bottom line (B or E)
        stringIndexMap.set(s.name, numStrings - idx);
      });

      const attachAnnotation = (
        note: StaveNote | TabNote,
        text: string,
        color: string,
        verticalPos: number,
        fontSize = 10,
        weight = '600',
      ) => {
        const ann = new Annotation(text)
          .setFont('JetBrains Mono', fontSize, weight)
          .setVerticalJustification(verticalPos);
        ann.setStyle({ fillStyle: color, strokeStyle: color });
        note.addModifier(ann, 0);
      };

      const getRoleColor = (role: ResolvedNoteEvent['role']): string =>
        scaffolding.showDegrees && role ? getIntervalColor(theme, role) : theme.score.noteFill;

      /** Degree, note name and finger; chords list theirs from the lowest note up. */
      const attachScaffolding = (note: StaveNote | TabNote, ev: ResolvedNoteEvent) => {
        const tones = tonesLowToHigh(ev);
        const isChord = tones.length > 1;
        const degree = joinToneLabels(tones.map((t) => t.degree));
        const names = joinToneLabels(tones.map((t) => pitchClassLabel(t.pitch)));
        const fingers = isChord
          ? tones.flatMap((t) => (t.finger === undefined ? [] : [t.finger])).join(' ')
          : String(ev.finger ?? '');
        const { BOTTOM, TOP } = Annotation.VerticalJustify;
        if (scaffolding.showDegrees && degree) {
          const color = isChord ? theme.score.text : getIntervalColor(theme, ev.role);
          attachAnnotation(note, degree, color, BOTTOM, isChord ? 9 : 10, '700');
        }
        if (scaffolding.showNoteNames && names) {
          attachAnnotation(note, names, theme.score.text, BOTTOM, isChord ? 9 : 9.5, '600');
        }
        if (scaffolding.showFingering && fingers) {
          attachAnnotation(note, fingers, theme.score.fingerText, TOP, 9.5, '700');
        }
      };

      const createStaveNote = (
        ev: ResolvedNoteEvent,
        staveClef: 'bass' | 'treble',
        isLinked = false,
      ): StaveNote => {
        const isRest = ev.kind === 'rest';
        const tones = tonesLowToHigh(ev).filter((t) => t.displayPitch);
        let keys = tones.map((t) => toVexKey(t.displayPitch!));
        if (keys.length === 0) {
          keys = [ev.kind === 'ghost' ? `${CLEF_CENTER[staveClef]}/x2` : CLEF_CENTER[staveClef]];
        }

        const sn = new StaveNote({
          clef: staveClef,
          keys,
          duration: durationToVex(ev.duration.denom, ev.duration.dotted, isRest),
          auto_stem: !isRest,
        });
        sn.setAttribute('id', `vf-score-${ev.id}`);

        if (isRest) {
          sn.setStyle({ fillStyle: theme.score.restFill, strokeStyle: theme.score.restFill });
        } else {
          sn.setStyle({ fillStyle: getRoleColor(ev.role), strokeStyle: theme.score.noteStroke });
          keys.forEach((_, keyIdx) => {
            const color = getRoleColor(tones[keyIdx]?.role);
            sn.setKeyStyle(keyIdx, { fillStyle: color, strokeStyle: color });
          });
        }

        if (ev.duration.dotted) {
          Dot.buildAndAttach([sn], { all: true });
        }

        tones.forEach((tone, keyIdx) => {
          const neededAcc = getRequiredAccidental(tone.displayPitch!, staveClef);
          if (!neededAcc) return;
          const acc = new Accidental(neededAcc);
          const color = getRoleColor(tone.role);
          acc.setStyle({ fillStyle: color, strokeStyle: color });
          sn.addModifier(acc, keyIdx);
        });

        if (ev.techniques.includes('.')) {
          const art = new Articulation('a.').setPosition(3);
          art.setStyle({ fillStyle: theme.score.noteFill, strokeStyle: theme.score.noteFill });
          sn.addModifier(art, 0);
        }

        const techLabel = formatTechniqueLabel(ev.techniques, isLinked);
        if (techLabel) {
          attachAnnotation(sn, techLabel, theme.score.chordText, Annotation.VerticalJustify.TOP, 9, '700');
        }
        attachScaffolding(sn, ev);
        return sn;
      };

      const leftEvents = leftStave ? (measure.leftEvents ?? []) : [];
      const leftNotes = leftEvents.map((ev) => createStaveNote(ev, 'bass'));

      const links = events.map((ev, idx) => linkInto(idx > 0 ? events[idx - 1] : linkedBefore, ev));
      const linkAfter = linkInto(events.at(-1), linkedAfter);

      events.forEach((ev, idx) => {
        const isRest = ev.kind === 'rest';
        const isGhost = ev.kind === 'ghost';

        if (showScore) {
          const sn = createStaveNote(ev, mainClef, links[idx] !== null);
          staveNotes.push(sn);
          eventIndexToStaveNote.set(idx, sn);
        }

        if (showTab) {
          const tabDur = durationToVex(ev.duration.denom, ev.duration.dotted, false);
          let positions: Array<{ str: number; fret: string | number }>;
          if (isRest) {
            positions = [{ str: Math.ceil(numStrings / 2), fret: '' }];
          } else if (isGhost) {
            const strNum = ev.position ? (stringIndexMap.get(ev.position.string) ?? 2) : 2;
            positions = [{ str: strNum, fret: 'X' }];
          } else {
            positions = eventTones(ev).flatMap(({ position }) =>
              position
                ? [{ str: stringIndexMap.get(position.string) ?? 1, fret: position.fret }]
                : [],
            );
            if (positions.length === 0) positions = [{ str: 1, fret: '?' }];
          }
          const tabColor = isRest
            ? 'transparent'
            : ev.chordNotes
              ? theme.score.noteFill
              : getRoleColor(ev.role);

          const tn = new TabNote({
            positions,
            duration: tabDur,
          });
          tn.setAttribute('id', `vf-tab-${ev.id}`);
          tn.setStyle({
            fillStyle: tabColor,
            strokeStyle: tabColor,
          });

          if (!showScore) attachScaffolding(tn, ev);

          tabNotes.push(tn);
          eventIndexToTabNote.set(idx, tn);
        }
      });

      // Group triplets
      const scoreTuplets = showScore ? tripletBrackets(events, staveNotes) : [];
      const tabTuplets = showTab ? tripletBrackets(events, tabNotes) : [];
      const leftTuplets = tripletBrackets(leftEvents, leftNotes);

      // Format voices together so Score and Tab align vertically
      const voicesToFormat: Voice[] = [];
      let scoreVoice: Voice | null = null;
      let tabVoice: Voice | null = null;

      if (showScore && stave && staveNotes.length > 0) {
        staveNotes.forEach((sn) => sn.setStave(stave));
        scoreVoice = new Voice({
          num_beats: document.time.numerator,
          beat_value: document.time.denominator,
        }).setStrict(false);
        scoreVoice.addTickables(staveNotes);
        scoreVoice.setStave(stave);
        voicesToFormat.push(scoreVoice);
      }

      if (showTab && tabStave && tabNotes.length > 0) {
        tabNotes.forEach((tn) => tn.setStave(tabStave));
        tabVoice = new Voice({
          num_beats: document.time.numerator,
          beat_value: document.time.denominator,
        }).setStrict(false);
        tabVoice.addTickables(tabNotes);
        tabVoice.setStave(tabStave);
        voicesToFormat.push(tabVoice);
      }

      let leftVoice: Voice | null = null;
      if (leftStave && leftNotes.length > 0) {
        leftNotes.forEach((sn) => sn.setStave(leftStave));
        leftVoice = new Voice({
          num_beats: document.time.numerator,
          beat_value: document.time.denominator,
        }).setStrict(false);
        leftVoice.addTickables(leftNotes);
        leftVoice.setStave(leftStave);
      }

      const noteStartX =
        stave && tabStave
          ? Math.max(stave.getNoteStartX(), tabStave.getNoteStartX())
          : (stave ?? tabStave)?.getNoteStartX() ?? 16;
      const noteEndX =
        stave && tabStave
          ? Math.min(stave.getNoteEndX(), tabStave.getNoteEndX())
          : (stave ?? tabStave)?.getNoteEndX() ?? measureWidth - 10;
      const formatWidth = Math.max(60, noteEndX - noteStartX - 18);

      if (voicesToFormat.length > 0 || leftVoice) {
        const formatter = new Formatter();
        if (voicesToFormat.length > 0) formatter.joinVoices(voicesToFormat);
        // Aligned in time with the other staff, but with its own accidentals and dots
        if (leftVoice) formatter.joinVoices([leftVoice]);
        formatter.format(leftVoice ? [...voicesToFormat, leftVoice] : voicesToFormat, formatWidth);

        // Guarantee pixel-exact horizontal pairing between each StaveNote and its TabNote
        // (even when accidentals, dots, or multi-digit fret widths introduce small shifts)
        if (stave && tabStave && scoreVoice && tabVoice) {
          events.forEach((_, idx) => {
            const sn = eventIndexToStaveNote.get(idx);
            const tn = eventIndexToTabNote.get(idx);
            if (!sn || !tn) return;
            const scoreCenter = sn.getAbsoluteX() + sn.getGlyphWidth() / 2;
            const tabCenter = tn.getAbsoluteX() + tn.getWidth() / 2;
            const delta = scoreCenter - tabCenter;
            if (Math.abs(delta) > 0.25) {
              tn.setXShift(tn.getXShift() + delta);
            }
          });
        }
      }

      const tieIndices = (from: ResolvedNoteEvent, to: ResolvedNoteEvent): number[] =>
        Array.from(
          { length: Math.max(1, Math.min(eventTones(from).length, eventTones(to).length)) },
          (_, toneIdx) => toneIdx,
        );

      const drawStaveVoice = (
        voice: Voice,
        target: Stave,
        notes: StaveNote[],
        voiceEvents: ResolvedNoteEvent[],
        tuplets: Tuplet[],
      ) => {
        const beams = Beam.generateBeams(notes, {
          maintain_stem_directions: false,
        });
        beams.forEach((b) =>
          b.setStyle({ fillStyle: theme.score.noteStroke, strokeStyle: theme.score.noteStroke }),
        );
        voice.draw(context, target);
        beams.forEach((b) => b.setContext(context).draw());
        tuplets.forEach((t) => {
          // Beaming sends the brackets of stems that go down below the staff, over the note names
          t.setTupletLocation(Tuplet.LOCATION_TOP);
          if (t.getNotes().some((n) => !n.isRest() && n.getStemDirection() === Stem.DOWN)) {
            t.setBracketed(true);
          }
          t.setContext(context).draw();
        });

        for (let idx = 0; idx < voiceEvents.length - 1; idx++) {
          if (!voiceEvents[idx].tie) continue;
          const indices = tieIndices(voiceEvents[idx], voiceEvents[idx + 1]);
          const tie = new StaveTie({
            first_note: notes[idx],
            last_note: notes[idx + 1],
            first_indices: indices,
            last_indices: indices,
          });
          tie.setStyle({ strokeStyle: theme.score.noteStroke, fillStyle: theme.score.noteStroke });
          tie.setContext(context).draw();
        }
        if (voiceEvents === events) drawBarlineTies(notes, StaveTie, theme.score.noteStroke);
      };

      /** Half ties at the edges, for the notes held across a barline. */
      const drawBarlineTies = (
        notes: Array<StaveNote | TabNote>,
        Tie: typeof StaveTie | typeof TabTie,
        color: string,
      ) => {
        const draw = (event: ResolvedNoteEvent, ends: { first_note?: Note; last_note?: Note }) => {
          const indices = tieIndices(event, event);
          const tie = new Tie({ ...ends, first_indices: indices, last_indices: indices });
          tie.setStyle({ strokeStyle: color, fillStyle: color });
          tie.setContext(context).draw();
        };
        if (heldFromBefore) draw(events[0], { last_note: notes[0] });
        if (heldIntoNext) draw(events[events.length - 1], { first_note: notes[notes.length - 1] });
      };

      /** Arcs and lines from note to note, with the letters in a row above the staff. */
      const drawLinks = (
        target: Stave,
        notes: Array<StaveNote | TabNote>,
        heightOf: (tone: ResolvedTone) => number,
        color: string,
      ) => {
        const startOf = (note: StaveNote | TabNote) => note.getTieRightX() + 1;
        // Before the accidental, which comes between the two notes
        const endOf = (note: StaveNote | TabNote) => note.getTieLeftX() - note.getMetrics().modLeftPx - 1;
        const letterY = target.getYForLine(0) - 6;
        [...links, linkAfter].forEach((link, idx) => {
          if (!link) return;
          const cut = idx === 0 ? 'from' : idx === notes.length ? 'to' : undefined;
          const from = cut === 'from' ? target.getTieStartX() : startOf(notes[idx - 1]);
          const to = cut === 'to' ? measureWidth : endOf(notes[idx]);
          const tones = link.moves.map(
            (move): LinkEnds => ({
              from: { x: from, y: heightOf(move.from) },
              to: { x: Math.max(to, from + 6), y: heightOf(move.to) },
              cut,
            }),
          );
          drawLink(context, link, tones, color);
          const letter = linkLetter(link);
          // Written once, by the note it belongs to
          if (!letter || cut === 'to') return;
          const top = Math.min(...tones.map((ends) => arcOver(ends).bend.y));
          context.save();
          context.setFont('JetBrains Mono', 9, '700');
          context.setFillStyle(theme.score.chordText);
          const { width } = context.measureText(letter);
          context.fillText(letter, (from + to - width) / 2, Math.min(letterY, top));
          context.restore();
        });
      };

      if (stave && scoreVoice) {
        drawStaveVoice(scoreVoice, stave, staveNotes, events, scoreTuplets);
        const lineOf = (tone: ResolvedTone) =>
          tone.displayPitch ? Flow.keyProperties(toVexKey(tone.displayPitch), mainClef).line : 3;
        drawLinks(stave, staveNotes, (tone) => stave.getYForNote(lineOf(tone)), theme.score.noteStroke);
      }
      if (leftStave && leftVoice) {
        drawStaveVoice(leftVoice, leftStave, leftNotes, leftEvents, leftTuplets);
      }

      if (tabStave && tabVoice) {
        tabVoice.draw(context, tabStave);
        tabTuplets.forEach((t) => t.setContext(context).draw());

        for (let idx = 0; idx < events.length - 1; idx++) {
          if (events[idx].tie) {
            const firstNote = eventIndexToTabNote.get(idx);
            const nextNote = eventIndexToTabNote.get(idx + 1);
            if (firstNote && nextNote) {
              const indices = tieIndices(events[idx], events[idx + 1]);
              const tie = new TabTie({
                first_note: firstNote,
                last_note: nextNote,
                first_indices: indices,
                last_indices: indices,
              });
              tie.setStyle({ strokeStyle: theme.score.tabText, fillStyle: theme.score.tabText });
              tie.setContext(context).draw();
            }
          }
        }
        drawBarlineTies(tabNotes, TabTie, theme.score.tabText);
        const heightOf = ({ position }: ResolvedTone) =>
          tabStave.getYForLine((stringIndexMap.get(position?.string ?? '') ?? 1) - 1);
        drawLinks(tabStave, tabNotes, heightOf, theme.score.tabText);
      }

      // Draw SVG overlays inside the VexFlow SVG (measure number, 8vb label, chord symbols)
      const svgEl = host.querySelector('svg');
      const eventPositions: Record<string, number> = {};

      if (svgEl) {
        // Style tab fret masks & numbers so VexFlow's clearRect matches the active theme background
        const tabNoteGroups = svgEl.querySelectorAll('.vf-tabnote');
        tabNoteGroups.forEach((group) => {
          const texts = group.querySelectorAll('text');
          const hasVisibleFret = Array.from(texts).some(
            (t) => (t.textContent ?? '').trim().length > 0,
          );
          const rects = group.querySelectorAll('rect');
          rects.forEach((rect) => {
            if (!hasVisibleFret) {
              rect.setAttribute('fill', 'none');
              return;
            }
            const curY = Number.parseFloat(rect.getAttribute('y') ?? '0');
            const curH = Number.parseFloat(rect.getAttribute('height') ?? '6');
            const targetH = Math.max(curH, 12);
            rect.setAttribute('y', String(curY - (targetH - curH) / 2));
            rect.setAttribute('height', String(targetH));
            rect.setAttribute('rx', '3');
            rect.setAttribute('fill', theme.score.bg);
          });
          texts.forEach((el) => {
            el.setAttribute('fill', theme.score.tabText);
            el.setAttribute('font-family', 'JetBrains Mono, monospace');
            el.setAttribute('font-weight', '700');
            el.setAttribute('font-size', '11.5');
          });
        });

        // Tag each note group with data-event-id and capture center X positions
        events.forEach((ev, idx) => {
          const sn = eventIndexToStaveNote.get(idx);
          const tn = eventIndexToTabNote.get(idx);
          const centerX = sn
            ? sn.getAbsoluteX() + sn.getGlyphWidth() / 2
            : tn
              ? tn.getAbsoluteX() + tn.getWidth() / 2
              : noteStartX;
          eventPositions[ev.id] = centerX;

          const scoreNode = svgEl.querySelector(`#vf-vf-score-${ev.id}, #vf-score-${ev.id}`);
          if (scoreNode) scoreNode.setAttribute('data-event-id', ev.id);
          const tabNode = svgEl.querySelector(`#vf-vf-tab-${ev.id}, #vf-tab-${ev.id}`);
          if (tabNode) tabNode.setAttribute('data-event-id', ev.id);
        });

        leftEvents.forEach((ev, idx) => {
          const sn = leftNotes[idx];
          eventPositions[ev.id] = sn.getAbsoluteX() + sn.getGlyphWidth() / 2;
          svgEl
            .querySelector(`#vf-vf-score-${ev.id}, #vf-score-${ev.id}`)
            ?.setAttribute('data-event-id', ev.id);
        });

        const svgNs = 'http://www.w3.org/2000/svg';

        // 8vb indicator under the clef on first measure of row
        if (showScore && isFirstInRow && displayOctaveShift === 1) {
          const octText = window.document.createElementNS(svgNs, 'text');
          octText.setAttribute('x', '14');
          octText.setAttribute('y', String(scoreY + (clef === 'bass' ? 95 : 106)));
          octText.setAttribute('fill', theme.score.measureNumber);
          octText.setAttribute('font-family', 'JetBrains Mono, monospace');
          octText.setAttribute('font-size', '9');
          octText.setAttribute('font-style', 'italic');
          octText.setAttribute('font-weight', '700');
          octText.textContent = '8vb';
          svgEl.appendChild(octText);
        }
      }

      setMeta({
        measureIndex: measure.index,
        width: measureWidth,
        height: svgHeight,
        noteStartX,
        noteEndX,
        eventPositions,
      });
    }, [
      document.time,
      document.instrumentProfile,
      measure,
      isFirstInRow,
      isLastInRow,
      isFirstOverall,
      isLastOverall,
      measureWidth,
      svgHeight,
      showScore,
      showTab,
      numStrings,
      clef,
      isGrand,
      headroom,
      displayOctaveShift,
      vexKeySig,
      heldFromBefore,
      heldIntoNext,
      linkedBefore,
      linkedAfter,
      scaffolding.showNoteNames,
      scaffolding.showDegrees,
      scaffolding.showFingering,
      theme,
    ]);

    const places = useMemo(
      () => (meta ? placesOf(measure, document.time, meta) : []),
      [meta, measure, document.time],
    );
    useEffect(() => onDrawn?.(measure.index, places), [onDrawn, measure.index, places]);

    // Lightweight active-note highlight directly on SVG elements (no VexFlow re-render)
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
    }, [activeEventId, activeLeftEventId, isCurrentMeasure, theme.score.activeNote]);

    // `meta` changes whenever the notes are drawn again, and the verdicts go with the old ones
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
        ? measure.events.flatMap((ev) => {
            const tick = tickOf(ev);
            const selected =
              selectedSpans.some((s) => tick >= s.start && tick < s.start + s.length);
            const doubtful = measure.review?.some((beat) => toTicks(beat) === tick - firstTick);
            if (!selected && !doubtful) return [];
            const kind = `${selected ? ' is-selected' : ''}${doubtful ? ' is-doubtful' : ''}`;
            return [
              <span
                key={ev.id}
                className={`note-mark${kind}`}
                style={{ left: meta.eventPositions[ev.id] }}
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
            ? `Compasso ${measure.number} — Clique em uma nota para revisar e ouvir a partir dela, ou arraste para outro tempo`
            : measure.tip
            ? `Compasso ${measure.number}: ${measure.tip}`
            : `Compasso ${measure.number} — Clique para definir loop`
        }
      >
        <div className="score-measure-header">
          <span className="score-measure-num" title={`Compasso ${measure.number}`}>
            {measure.number}
          </span>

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
  onMenu,
  onResetLoop,
  review,
  verdicts,
}) => {
  const { theme } = useTheme();
  // The same function for the whole life of the score, or every render would redraw all measures
  const onMeasureClickRef = useRef(onMeasureClick);
  onMeasureClickRef.current = onMeasureClick;
  const clickMeasure = useCallback(
    (index: number, shiftKey: boolean) => onMeasureClickRef.current(index, shiftKey),
    [],
  );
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
      setViewport({ width: Math.max(480, Math.floor(available / scale)), scale });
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

  const rows = useMemo(
    () => layoutScoreRows(document, viewportWidth),
    [document, viewportWidth],
  );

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
    const place = placeUnder(e.target as Element, e.clientX);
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
    <section ref={sectionRef} className={`panel-card score-card${verdicts ? ' is-assessed' : ''}`} aria-label={title}>
      <div className="score-toolbar">
        <p className="score-tip">
          {/* The chart already shows each tip inside its measure */}
          {!asChart && scaffolding.showChordsAndTips && (
            <ScoreTip document={document} playback={playback} />
          )}
        </p>
        {isPartialLoop && loopStart === loopEnd && (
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
            {loopEnabled && 'Repetindo a música toda · '}
            {review
              ? 'Clique em uma nota para revisar, ou em uma pausa para pôr uma nota · Arraste para mudar o tempo · Ctrl ou Shift + clique seleciona várias'
              : 'Clique em um compasso para repetir um trecho'}
          </span>
        )}
      </div>

      <div className="score-viewport" ref={containerRef} onContextMenu={openMenu}>
        {asChart ? (
          <LiveChordChart
            document={document}
            scaffolding={scaffolding}
            theme={theme}
            playback={playback}
            inSelection={inSelection}
            onMeasureClick={onMeasureClick}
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
