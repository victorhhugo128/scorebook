import {
  Accidental,
  Annotation,
  Articulation,
  Barline,
  Beam,
  Dot,
  Flow,
  Formatter,
  Fraction,
  type RenderContext,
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
  eventTones,
  linkInto,
  type DurationDenom,
  type EpartDocument,
  type EventLink,
  type InstrumentProfile,
  type ResolvedMeasure,
  type ResolvedNoteEvent,
  type ResolvedTone,
} from '@epart/core';
import { findTriplets, type DrawnNotes } from './score-layout';
import { arcOver, drawLink, linkLetter, type LinkEnds } from './score-links';
import { getIntervalColor, PRINT_THEME, type ThemeTokens } from './theme';
import type { ScaffoldingSettings } from './types/studies';

/** What a drawing takes from the measures beside it. */
export interface MeasureNeighbors {
  /** Whether the first note is still the last one of the measure before, and the same at the end. */
  heldFromBefore: boolean;
  heldIntoNext: boolean;
  /** The same, for the left hand. */
  leftHeldFromBefore: boolean;
  leftHeldIntoNext: boolean;
  /** The notes beside this measure, only when linked to the ones here. */
  linkedBefore?: ResolvedNoteEvent;
  linkedAfter?: ResolvedNoteEvent;
}

/** Everything a measure is drawn from. When none of it changes, neither does the drawing. */
export interface MeasureDrawing {
  measure: ResolvedMeasure;
  neighbors: MeasureNeighbors;
  time: EpartDocument['time'];
  songKey: EpartDocument['key'];
  instrument: InstrumentProfile;
  width: number;
  isFirstInRow: boolean;
  isLastInRow: boolean;
  isLastOverall: boolean;
  layers: Pick<
    ScaffoldingSettings,
    'showScore' | 'showTab' | 'showNoteNames' | 'showDegrees' | 'showFingering'
  >;
  theme: ThemeTokens;
}

type Clef = 'bass' | 'treble';
type DrawnNote = StaveNote | TabNote;

/** What the staves and the notes are made from, before anything is drawn. */
interface Plan extends MeasureDrawing {
  /** The clef of the upper staff, or of the only one. */
  mainClef: Clef;
  keySignature: string | null;
  /** Where the staff and the tab begin, from the top. */
  scoreY: number;
  tabY: number;
}

/** What each step of a drawing needs. */
interface Sheet extends Plan {
  context: RenderContext;
}

interface Staves {
  main: Stave | null;
  /** The left hand, on two-staff instruments. */
  left: Stave | null;
  tab: TabStave | null;
}

/** The music of a measure: what is on each of its staves. */
interface Parts {
  main: Part<Stave, StaveNote> | null;
  left: Part<Stave, StaveNote> | null;
  tab: Part<TabStave, TabNote> | null;
}

/** A line of music on one of the staves; its notes are in the order of its events. */
interface Part<S extends Stave = Stave, N extends DrawnNote = DrawnNote> {
  stave: S;
  events: readonly ResolvedNoteEvent[];
  notes: N[];
  tuplets: Tuplet[];
  beams: Beam[];
  voice: Voice;
}

const STAFF_HEIGHT = 106;
/** Between the last note and the barline. */
const ROOM_AFTER_NOTES = 18;
/** Added to each column of notes, which would touch the next one if they only just fitted. */
const ROOM_BETWEEN_NOTES = 3;
const TAB_LINE_GAP = 13;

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

/** In numbers: written as "q", a quarter would take the beam from the eighths beside it. */
const durationToVex = (denom: DurationDenom, dotted: boolean, isRest: boolean): string =>
  `${denom}${dotted ? 'd' : ''}${isRest ? 'r' : ''}`;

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

/** Whether a tie leads to the same sound; to any other, the note is not held. */
function isHeld(from: ResolvedNoteEvent | undefined, to: ResolvedNoteEvent | undefined): boolean {
  if (!from?.tie || !to) return false;
  const sound = (event: ResolvedNoteEvent) => eventTones(event).map((t) => t.midi).join();
  return sound(from) !== '' && sound(from) === sound(to);
}

/** Whether a measure begins with the note the one before is still holding. */
function isHeldInto(
  document: EpartDocument,
  measureIndex: number,
  hand: 'events' | 'leftEvents' = 'events',
): boolean {
  const last = document.measures[measureIndex - 1]?.[hand]?.at(-1);
  const first = document.measures[measureIndex]?.[hand]?.[0];
  return isHeld(last, first);
}

/** What the drawing of a measure needs from the ones beside it. */
export function neighborsOf(document: EpartDocument, measureIndex: number): MeasureNeighbors {
  const { events } = document.measures[measureIndex];
  const lastBefore = document.measures[measureIndex - 1]?.events.at(-1);
  const firstAfter = document.measures[measureIndex + 1]?.events[0];
  return {
    heldFromBefore: isHeldInto(document, measureIndex),
    heldIntoNext: isHeldInto(document, measureIndex + 1),
    leftHeldFromBefore: isHeldInto(document, measureIndex, 'leftEvents'),
    leftHeldIntoNext: isHeldInto(document, measureIndex + 1, 'leftEvents'),
    linkedBefore: linkInto(lastBefore, events[0]) ? lastBefore : undefined,
    linkedAfter: linkInto(events.at(-1), firstAfter) ? firstAfter : undefined,
  };
}

/**
 * Draws the staff and the tab of a measure inside `host`, in the place of what was there. Returns
 * where the notes are, or null when there is nothing to show.
 */
export function drawMeasure(host: HTMLDivElement, drawing: MeasureDrawing): DrawnNotes | null {
  host.innerHTML = '';
  const plan = planOf(drawing);
  const { measure, neighbors, instrument, width, layers, theme } = plan;
  if (!layers.showScore && !layers.showTab) return null;

  const renderer = new Renderer(host, Renderer.Backends.SVG);
  renderer.resize(width, heightOfDrawing(plan));
  const context = renderer.getContext();
  context.setFont('Inter', 11, '600');
  context.setStrokeStyle(theme.score.noteStroke);
  context.setFillStyle(theme.score.noteFill);
  context.setBackgroundFillStyle(theme.score.bg);

  const sheet: Sheet = { ...plan, context };
  const staves = createStaves(plan);
  drawStaves(sheet, staves);
  const { noteStartX, noteEndX } = noteArea(staves);

  const links = linksOf(measure.events, neighbors);
  const parts = createParts(plan, staves, links);
  const { main, left, tab } = parts;
  placeNotes(parts, Math.max(60, noteEndX - noteStartX - ROOM_AFTER_NOTES));

  const held = { before: neighbors.heldFromBefore, after: neighbors.heldIntoNext };
  if (main) {
    drawStaffPart(sheet, main);
    drawBarlineTies(sheet, main, held, StaveTie, theme.score.noteStroke);
    const heightOf = ({ displayPitch }: ResolvedTone) =>
      main.stave.getYForNote(
        displayPitch ? Flow.keyProperties(toVexKey(displayPitch), sheet.mainClef).line : 3,
      );
    drawLinks(sheet, main, links, heightOf, theme.score.noteStroke);
  }
  if (left) {
    drawStaffPart(sheet, left);
    const leftHeld = { before: neighbors.leftHeldFromBefore, after: neighbors.leftHeldIntoNext };
    drawBarlineTies(sheet, left, leftHeld, StaveTie, theme.score.noteStroke);
  }
  if (tab) {
    drawTabPart(sheet, tab);
    drawBarlineTies(sheet, tab, held, TabTie, theme.score.tabText);
    const heightOf = ({ position }: ResolvedTone) =>
      tab.stave.getYForLine((lineOfString(instrument, position?.string) ?? 1) - 1);
    drawLinks(sheet, tab, links, heightOf, theme.score.tabText);
  }

  const svg = host.querySelector('svg')!;
  styleTabNumbers(svg, theme);
  for (const ev of [...measure.events, ...(measure.leftEvents ?? [])]) tagEvent(svg, ev);
  if (layers.showScore) writeOctaveMark(svg, sheet);

  // Without a staff, the tab tells where the notes are
  return {
    noteStartX,
    noteEndX,
    eventPositions: { ...centersOf(main ?? tab), ...centersOf(left) },
  };
}

/** Notes measured before, as most measures are the same when one of them changes. */
const measuredNotes = new WeakMap<ResolvedMeasure, { of: string; width: number }>();

/**
 * Tells how wide each measure of the music has to be for everything in it to fit, with the clef and
 * the signatures when they are there.
 */
export function measureWidths(
  document: EpartDocument,
  layers: MeasureDrawing['layers'],
): (measure: ResolvedMeasure, isFirstInRow: boolean) => number {
  const { time, key: songKey, instrumentProfile: instrument, measures } = document;
  const planFor = (measure: ResolvedMeasure, isFirstInRow: boolean): Plan =>
    planOf({
      measure,
      // What crosses the barlines takes no room
      neighbors: {
        heldFromBefore: false,
        heldIntoNext: false,
        leftHeldFromBefore: false,
        leftHeldIntoNext: false,
      },
      time,
      songKey,
      instrument,
      width: 0,
      isFirstInRow,
      isLastInRow: true,
      isLastOverall: measure.index === measures.length - 1,
      layers,
      // The colors take no room
      theme: PRINT_THEME,
    });
  const { showScore, showTab, showNoteNames, showDegrees, showFingering } = layers;
  const shown = [showScore, showTab, showNoteNames, showDegrees, showFingering];
  const of = [songKey, time.raw, instrument.label, ...shown].join();

  const widthOfNotes = (measure: ResolvedMeasure): number => {
    const known = measuredNotes.get(measure);
    if (known?.of === of) return known.width;
    const plan = planFor(measure, false);
    const joined = joinParts(createParts(plan, createStaves(plan)));
    let width = 0;
    if (joined) {
      joined.formatter.preCalculateMinTotalWidth(joined.voices);
      const columns = joined.formatter.getTickContexts()!.list.length;
      width = joined.formatter.getMinTotalWidth() + columns * ROOM_BETWEEN_NOTES;
    }
    measuredNotes.set(measure, { of, width });
    return width;
  };

  // The clef and the signatures are the same in most of the measures
  const marginsKnown = new Map<string, number>();
  const marginsOf = (measure: ResolvedMeasure, isFirstInRow: boolean): number => {
    const kind = [isFirstInRow, measure.index === 0, measure.index === measures.length - 1].join();
    const known = marginsKnown.get(kind);
    if (known !== undefined) return known;
    const { noteStartX, noteEndX } = noteArea(createStaves(planFor(measure, isFirstInRow)));
    const beforeNotes = Stave.defaultPadding - Stave.rightPadding;
    const margins = noteStartX - noteEndX + beforeNotes + ROOM_AFTER_NOTES;
    marginsKnown.set(kind, margins);
    return margins;
  };

  return (measure, isFirstInRow) =>
    Math.ceil(marginsOf(measure, isFirstInRow) + widthOfNotes(measure));
}

/** Where things go in a drawing. */
function planOf(drawing: MeasureDrawing): Plan {
  const { instrument, songKey } = drawing;
  const showTab = drawing.layers.showTab && instrument.strings.length > 0;
  const layers = { ...drawing.layers, showTab };
  // Treble parts carry chords and high notes, which need room above the staff
  const headroom = layers.showScore && instrument.clef !== 'bass' ? 20 : 0;
  const scoreY = 4 + headroom;
  return {
    ...drawing,
    layers,
    mainClef: instrument.clef === 'grand' ? 'treble' : instrument.clef,
    keySignature: normalizeKeyForVexFlow(songKey),
    scoreY,
    tabY: scoreY + (layers.showScore ? STAFF_HEIGHT : 14),
  };
}

function heightOfDrawing({ instrument, layers, scoreY }: Plan): number {
  const { showScore, showTab, showNoteNames, showDegrees, showFingering } = layers;
  const bottomPadding = 20;
  const scoreHeight = showScore ? (instrument.clef === 'grand' ? 216 : 108) : 0;
  const tabHeight = showTab ? 28 + instrument.strings.length * TAB_LINE_GAP : 0;
  const overlayExtra = (showNoteNames ? 16 : 0) + (showDegrees ? 16 : 0) + (showFingering ? 14 : 0);
  return scoreY + scoreHeight + tabHeight + overlayExtra + bottomPadding;
}

/** The empty staves, with their notes starting at the same place. */
function createStaves(plan: Plan): Staves {
  const { measure, time, instrument, width, isFirstInRow, layers, theme } = plan;
  const isFirstOverall = measure.index === 0;

  // Neighbours share a barline: only the measure on its right draws it
  const setBarlines = (target: Stave) => {
    if (isFirstInRow) target.setBegBarType(Barline.type.NONE);
    target.setEndBarType(
      plan.isLastOverall
        ? Barline.type.END
        : plan.isLastInRow
          ? Barline.type.SINGLE
          : Barline.type.NONE,
    );
  };

  const createStaff = (y: number, clef: Clef): Stave => {
    const stave = new Stave(0, y, width);
    stave.setStyle({ strokeStyle: theme.score.staffLine, fillStyle: theme.score.noteFill });
    if (isFirstInRow) {
      stave.addClef(clef);
      if (plan.keySignature) stave.addKeySignature(plan.keySignature);
    }
    if (isFirstOverall) stave.addTimeSignature(time.raw);
    setBarlines(stave);
    return stave;
  };

  const createTab = (): TabStave => {
    const stave = new TabStave(0, plan.tabY, width, {
      num_lines: instrument.strings.length,
      spacing_between_lines_px: TAB_LINE_GAP,
    });
    stave.setStyle({ strokeStyle: theme.score.tabString, fillStyle: theme.score.tabText });
    if (isFirstInRow) stave.addClef('tab');
    if (isFirstOverall && !layers.showScore) stave.addTimeSignature(time.raw);
    setBarlines(stave);
    return stave;
  };

  const main = layers.showScore ? createStaff(plan.scoreY, plan.mainClef) : null;
  const hasLeftHand = layers.showScore && instrument.clef === 'grand';
  const left = hasLeftHand ? createStaff(plan.scoreY + STAFF_HEIGHT, 'bass') : null;
  const tab = layers.showTab ? createTab() : null;
  const staves = [main, left, tab].flatMap((stave) => (stave ? [stave] : []));
  const startX = Math.max(...staves.map((stave) => stave.getNoteStartX()));
  staves.forEach((stave) => stave.setNoteStartX(startX));
  return { main, left, tab };
}

function drawStaves(sheet: Sheet, { main, left, tab }: Staves): void {
  const { isFirstInRow, theme, context } = sheet;
  for (const stave of [main, left, tab]) stave?.setContext(context).draw();

  /** At the start of a row, a line joins the staves that sound together. */
  const join = (upper: Stave, lower: Stave) => {
    if (!isFirstInRow) return;
    const connector = new StaveConnector(upper, lower);
    connector.setType('singleLeft');
    connector.setStyle({ strokeStyle: theme.score.staffLine, fillStyle: theme.score.staffLine });
    connector.setContext(context).draw();
  };

  if (main && left) join(main, left);
  if (main && tab) join(main, tab);
}

/** Where the notes may go, clear of clefs and barlines. */
function noteArea({ main, tab }: Staves): Pick<DrawnNotes, 'noteStartX' | 'noteEndX'> {
  const staves = [main, tab].flatMap((stave) => (stave ? [stave] : []));
  return {
    noteStartX: Math.max(...staves.map((stave) => stave.getNoteStartX())),
    noteEndX: Math.min(...staves.map((stave) => stave.getNoteEndX())),
  };
}

/** How each note is reached, and last how the first one of the next measure is. */
function linksOf(
  events: readonly ResolvedNoteEvent[],
  { linkedBefore, linkedAfter }: MeasureNeighbors,
): Array<EventLink | null> {
  return [
    ...events.map((ev, idx) => linkInto(idx > 0 ? events[idx - 1] : linkedBefore, ev)),
    linkInto(events.at(-1), linkedAfter),
  ];
}

/** How the notes are beamed: by the beat, which in 6/8, 9/8 and 12/8 is a dotted quarter. */
function beaming({ numerator, denominator }: EpartDocument['time']) {
  if (denominator >= 8 && numerator % 3 === 0) return { groups: [new Fraction(3, denominator)] };
  // Four eighths together, but of the sixteenths only the first beam goes on
  if (denominator === 2) return { groups: [new Fraction(1, 2)], secondary_breaks: '4' };
  return { groups: [new Fraction(1, 4)] };
}

/** The notes of every staff, which share the accidentals already written in the measure. */
function createParts(
  plan: Plan,
  staves: Staves,
  links: ReadonlyArray<EventLink | null> = [],
): Parts {
  const { measure, time } = plan;
  const createStaveNote = staveNoteMaker(plan);
  return {
    left: createPart(staves.left, measure.leftEvents ?? [], time, (ev) =>
      createStaveNote(ev, 'bass'),
    ),
    main: createPart(staves.main, measure.events, time, (ev, idx) =>
      createStaveNote(ev, plan.mainClef, Boolean(links[idx])),
    ),
    tab: createPart(staves.tab, measure.events, time, (ev, idx) =>
      createTabNote(plan, ev, Boolean(links[idx])),
    ),
  };
}

/** Puts the notes of some events on a staff, if there are both. */
function createPart<S extends Stave, N extends DrawnNote>(
  stave: S | null,
  events: readonly ResolvedNoteEvent[],
  time: EpartDocument['time'],
  createNote: (event: ResolvedNoteEvent, index: number) => N,
): Part<S, N> | null {
  if (!stave || events.length === 0) return null;
  const notes = events.map(createNote);
  // Brackets with a "3", also over groups that do not have three notes
  const tuplets = findTriplets(events).map(
    (group) => new Tuplet(group.map((idx) => notes[idx]), { num_notes: 3, notes_occupied: 2 }),
  );
  // Before the notes are spaced, or each one would get room for a flag that is not drawn
  const beams = stave instanceof TabStave ? [] : Beam.generateBeams(notes, beaming(time));
  notes.forEach((note) => note.setStave(stave));
  const voice = new Voice({ num_beats: time.numerator, beat_value: time.denominator });
  voice.setStrict(false).addTickables(notes);
  voice.setStave(stave);
  return { stave, events, notes, tuplets, beams, voice };
}

/**
 * Tells which accidental to write before a note: none when the key, or a note before it on the same
 * staff, already gives it.
 */
function accidentalReader(keySignature: string | null) {
  const inKey = keySignature ? KEY_SIGNATURE_ACCIDENTALS[keySignature] : {};
  const inMeasure = new Map<string, string>();
  return (displayPitch: string, staff: Clef): string | null => {
    const parts = parsePitchParts(displayPitch);
    if (!parts) return null;
    const slot = `${staff}:${parts.letter}${parts.octave}`;
    const current = inMeasure.get(slot) ?? inKey[parts.letter] ?? '';
    if (parts.accidental === current) return null;
    inMeasure.set(slot, parts.accidental);
    return parts.accidental === '' ? 'n' : parts.accidental;
  };
}

function roleColor({ layers, theme }: Plan, role: ResolvedNoteEvent['role']): string {
  return layers.showDegrees && role ? getIntervalColor(theme, role) : theme.score.noteFill;
}

function annotate(
  note: DrawnNote,
  text: string,
  color: string,
  verticalPos: number,
  fontSize: number,
  weight: string,
): void {
  const annotation = new Annotation(text)
    .setFont('JetBrains Mono', fontSize, weight)
    .setVerticalJustification(verticalPos);
  annotation.setStyle({ fillStyle: color, strokeStyle: color });
  note.addModifier(annotation, 0);
}

/** How the note is struck. */
function annotateAttack(
  { theme }: Plan,
  note: DrawnNote,
  ev: ResolvedNoteEvent,
  isLinked: boolean,
): void {
  if (ev.techniques.includes('.')) {
    const staccato = new Articulation('a.').setPosition(3);
    staccato.setStyle({ fillStyle: theme.score.noteFill, strokeStyle: theme.score.noteFill });
    note.addModifier(staccato, 0);
  }
  const technique = formatTechniqueLabel(ev.techniques, isLinked);
  if (technique) {
    annotate(note, technique, theme.score.chordText, Annotation.VerticalJustify.TOP, 9, '700');
  }
}

/** Degree, note name and finger; chords list theirs from the lowest note up. */
function annotateLayers({ layers, theme }: Plan, note: DrawnNote, ev: ResolvedNoteEvent): void {
  const tones = tonesLowToHigh(ev);
  const isChord = tones.length > 1;
  const degree = joinToneLabels(tones.map((t) => t.degree));
  const names = joinToneLabels(tones.map((t) => pitchClassLabel(t.pitch)));
  const fingers = isChord
    ? tones.flatMap((t) => (t.finger === undefined ? [] : [t.finger])).join(' ')
    : String(ev.finger ?? '');
  const { BOTTOM, TOP } = Annotation.VerticalJustify;
  if (layers.showDegrees && degree) {
    const color = isChord ? theme.score.text : getIntervalColor(theme, ev.role);
    annotate(note, degree, color, BOTTOM, isChord ? 9 : 10, '700');
  }
  if (layers.showNoteNames && names) {
    annotate(note, names, theme.score.text, BOTTOM, isChord ? 9 : 9.5, '600');
  }
  if (layers.showFingering && fingers) {
    annotate(note, fingers, theme.score.fingerText, TOP, 9.5, '700');
  }
}

/** Creates the notes of the staves, which share what was already altered in the measure. */
function staveNoteMaker(plan: Plan) {
  const { theme } = plan;
  const accidentalFor = accidentalReader(plan.keySignature);

  return (ev: ResolvedNoteEvent, clef: Clef, isLinked = false): StaveNote => {
    const isRest = ev.kind === 'rest';
    const tones = tonesLowToHigh(ev).filter((t) => t.displayPitch);
    let keys = tones.map((t) => toVexKey(t.displayPitch!));
    if (keys.length === 0) {
      keys = [ev.kind === 'ghost' ? `${CLEF_CENTER[clef]}/x2` : CLEF_CENTER[clef]];
    }

    const note = new StaveNote({
      clef,
      keys,
      duration: durationToVex(ev.duration.denom, ev.duration.dotted, isRest),
      auto_stem: !isRest,
    });
    note.setAttribute('id', `vf-score-${ev.id}`);

    if (isRest) {
      note.setStyle({ fillStyle: theme.score.restFill, strokeStyle: theme.score.restFill });
    } else {
      note.setStyle({ fillStyle: roleColor(plan, ev.role), strokeStyle: theme.score.noteStroke });
      keys.forEach((_, keyIdx) => {
        const color = roleColor(plan, tones[keyIdx]?.role);
        note.setKeyStyle(keyIdx, { fillStyle: color, strokeStyle: color });
      });
    }

    if (ev.duration.dotted) Dot.buildAndAttach([note], { all: true });

    tones.forEach((tone, keyIdx) => {
      const needed = accidentalFor(tone.displayPitch!, clef);
      if (!needed) return;
      const accidental = new Accidental(needed);
      const color = roleColor(plan, tone.role);
      accidental.setStyle({ fillStyle: color, strokeStyle: color });
      note.addModifier(accidental, keyIdx);
    });

    annotateAttack(plan, note, ev, isLinked);
    annotateLayers(plan, note, ev);
    return note;
  };
}

/** The line of a string on the tab: 1 is the top one, of the highest string. */
function lineOfString({ strings }: InstrumentProfile, name: string | undefined): number | undefined {
  const index = strings.findIndex((s) => s.name === name);
  return index < 0 ? undefined : strings.length - index;
}

function createTabNote(plan: Plan, ev: ResolvedNoteEvent, isLinked: boolean): TabNote {
  const { instrument, theme } = plan;
  const isRest = ev.kind === 'rest';

  let positions: Array<{ str: number; fret: string | number }>;
  if (isRest) {
    positions = [{ str: Math.ceil(instrument.strings.length / 2), fret: '' }];
  } else if (ev.kind === 'ghost') {
    positions = [{ str: lineOfString(instrument, ev.position?.string) ?? 2, fret: 'X' }];
  } else {
    positions = eventTones(ev).flatMap(({ position }) =>
      position ? [{ str: lineOfString(instrument, position.string) ?? 1, fret: position.fret }] : [],
    );
    if (positions.length === 0) positions = [{ str: 1, fret: '?' }];
  }

  const note = new TabNote({
    positions,
    duration: durationToVex(ev.duration.denom, ev.duration.dotted, false),
  });
  note.setAttribute('id', `vf-tab-${ev.id}`);
  const color = isRest
    ? 'transparent'
    : ev.chordNotes
      ? theme.score.noteFill
      : roleColor(plan, ev.role);
  note.setStyle({ fillStyle: color, strokeStyle: color });
  // With the staff, all of this is written there
  if (!plan.layers.showScore) {
    annotateAttack(plan, note, ev, isLinked);
    annotateLayers(plan, note, ev);
  }
  return note;
}

const centerOfStaveNote = (note: StaveNote) => note.getAbsoluteX() + note.getGlyphWidth() / 2;
const centerOfTabNote = (note: TabNote) => note.getAbsoluteX() + note.getWidth() / 2;

/** The middle of each note of a part, by event id. */
function centersOf(part: Part | null): Record<string, number> {
  if (!part) return {};
  return Object.fromEntries(
    part.events.map((ev, idx) => {
      const note = part.notes[idx];
      return [ev.id, note instanceof TabNote ? centerOfTabNote(note) : centerOfStaveNote(note)];
    }),
  );
}

/** Puts together what is in the same column; null when there is nothing to space. */
function joinParts({ main, left, tab }: Parts): { formatter: Formatter; voices: Voice[] } | null {
  const voices = [main, tab].flatMap((part) => (part ? [part.voice] : []));
  if (voices.length === 0 && !left) return null;
  const formatter = new Formatter();
  if (voices.length > 0) formatter.joinVoices(voices);
  // Aligned in time with the other staff, but with its own accidentals and dots
  if (left) formatter.joinVoices([left.voice]);
  return { formatter, voices: left ? [...voices, left.voice] : voices };
}

/**
 * VexFlow looks for the spacing by trial, and with many short notes it may stop far beyond the
 * width. They come back in proportion to the room between them.
 */
function keepInside(formatter: Formatter, width: number): void {
  const { list, map } = formatter.getTickContexts()!;
  const columns = list.map((tick) => map[tick]);
  let closest = 0;
  const closestX = columns.map((column) => {
    const x = closest + column.getMetrics().totalLeftPx;
    closest += column.getWidth();
    return x;
  });
  const last = columns.length - 1;
  const end = closest + columns[last].getX() - closestX[last];
  if (end <= width) return;
  const kept = Math.max(0, (width - closest) / (end - closest));
  columns.forEach((column, idx) => {
    column.setX(closestX[idx] + (column.getX() - closestX[idx]) * kept);
  });
}

/** Spaces the notes of all staves together, so that what sounds together is in one column. */
function placeNotes(parts: Parts, width: number): void {
  const joined = joinParts(parts);
  if (!joined) return;
  joined.formatter.format(joined.voices, width);
  keepInside(joined.formatter, width);

  // Guarantee pixel-exact horizontal pairing between each StaveNote and its TabNote
  // (even when accidentals, dots, or multi-digit fret widths introduce small shifts)
  const { main, tab } = parts;
  if (!main || !tab) return;
  tab.notes.forEach((note, idx) => {
    const delta = centerOfStaveNote(main.notes[idx]) - centerOfTabNote(note);
    if (Math.abs(delta) > 0.25) note.setXShift(note.getXShift() + delta);
  });
}

const tieIndices = (from: ResolvedNoteEvent, to: ResolvedNoteEvent): number[] =>
  Array.from(
    { length: Math.max(1, Math.min(eventTones(from).length, eventTones(to).length)) },
    (_, toneIdx) => toneIdx,
  );

/** The arc of a held note; half of it when one of the ends is in another measure. */
function drawTie(
  { context }: Sheet,
  Tie: typeof StaveTie | typeof TabTie,
  ends: { first_note?: DrawnNote; last_note?: DrawnNote },
  indices: number[],
  color: string,
): void {
  const tie = new Tie({ ...ends, first_indices: indices, last_indices: indices });
  tie.setStyle({ strokeStyle: color, fillStyle: color });
  tie.setContext(context).draw();
}

function drawTies(
  sheet: Sheet,
  { events, notes }: Part,
  Tie: typeof StaveTie | typeof TabTie,
  color: string,
): void {
  for (let idx = 0; idx < events.length - 1; idx++) {
    if (!isHeld(events[idx], events[idx + 1])) continue;
    const ends = { first_note: notes[idx], last_note: notes[idx + 1] };
    drawTie(sheet, Tie, ends, tieIndices(events[idx], events[idx + 1]), color);
  }
}

/** Half ties at the edges, for the notes held across a barline. */
function drawBarlineTies(
  sheet: Sheet,
  { events, notes }: Part,
  held: { before: boolean; after: boolean },
  Tie: typeof StaveTie | typeof TabTie,
  color: string,
): void {
  const [first, last] = [events[0], events[events.length - 1]];
  if (held.before) {
    drawTie(sheet, Tie, { last_note: notes[0] }, tieIndices(first, first), color);
  }
  if (held.after) {
    drawTie(sheet, Tie, { first_note: notes[notes.length - 1] }, tieIndices(last, last), color);
  }
}

/** The notes of a staff, with their beams, triplets and ties. */
function drawStaffPart(sheet: Sheet, part: Part<Stave, StaveNote>): void {
  const { context, theme } = sheet;
  part.beams.forEach((b) => {
    b.setStyle({ fillStyle: theme.score.noteStroke, strokeStyle: theme.score.noteStroke });
    // Before the notes are drawn, for what is written under them to clear the whole stem
    b.postFormat();
  });
  part.voice.draw(context, part.stave);
  part.beams.forEach((b) => b.setContext(context).draw());
  part.tuplets.forEach((t) => {
    // Beaming sends the brackets of stems that go down below the staff, over the note names
    t.setTupletLocation(Tuplet.LOCATION_TOP);
    if (t.getNotes().some((n) => !n.isRest() && n.getStemDirection() === Stem.DOWN)) {
      t.setBracketed(true);
    }
    t.setContext(context).draw();
  });
  drawTies(sheet, part, StaveTie, theme.score.noteStroke);
}

/** The fret numbers, with their triplets and ties. */
function drawTabPart(sheet: Sheet, part: Part<TabStave, TabNote>): void {
  part.voice.draw(sheet.context, part.stave);
  part.tuplets.forEach((t) => t.setContext(sheet.context).draw());
  drawTies(sheet, part, TabTie, sheet.theme.score.tabText);
}

/** Arcs and lines from note to note, with the letters in a row above the staff. */
function drawLinks(
  { context, width, theme }: Sheet,
  { stave, notes }: Part,
  links: ReadonlyArray<EventLink | null>,
  heightOf: (tone: ResolvedTone) => number,
  color: string,
): void {
  const startOf = (note: DrawnNote) => note.getTieRightX() + 1;
  // Before the accidental, which comes between the two notes
  const endOf = (note: DrawnNote) => note.getTieLeftX() - note.getMetrics().modLeftPx - 1;
  const letterY = stave.getYForLine(0) - 6;
  links.forEach((link, idx) => {
    if (!link) return;
    const cut = idx === 0 ? 'from' : idx === notes.length ? 'to' : undefined;
    const from = cut === 'from' ? stave.getTieStartX() : startOf(notes[idx - 1]);
    const to = cut === 'to' ? width : endOf(notes[idx]);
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
    const { width: letterWidth } = context.measureText(letter);
    context.fillText(letter, (from + to - letterWidth) / 2, Math.min(letterY, top));
    context.restore();
  });
}

/** Gives the fret numbers our font, and what is behind them the background of the theme. */
function styleTabNumbers(svg: SVGSVGElement, theme: ThemeTokens): void {
  svg.querySelectorAll('.vf-tabnote').forEach((group) => {
    const texts = group.querySelectorAll('text');
    const hasVisibleFret = Array.from(texts).some((t) => (t.textContent ?? '').trim().length > 0);
    group.querySelectorAll('rect').forEach((rect) => {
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
}

/** Marks the drawing of an event with its id, for it to be found while the music plays. */
function tagEvent(svg: SVGSVGElement, { id }: ResolvedNoteEvent): void {
  for (const staff of ['score', 'tab']) {
    svg
      .querySelector(`#vf-vf-${staff}-${id}, #vf-${staff}-${id}`)
      ?.setAttribute('data-event-id', id);
  }
}

/** The "8vb" under the first clef of a row, for instruments that sound an octave below. */
function writeOctaveMark(svg: SVGSVGElement, { instrument, isFirstInRow, scoreY, theme }: Sheet): void {
  if (!isFirstInRow || instrument.displayOctaveShift !== 1) return;
  const text = document.createElementNS('http://www.w3.org/2000/svg', 'text');
  text.setAttribute('x', '14');
  text.setAttribute('y', String(scoreY + (instrument.clef === 'bass' ? 95 : 106)));
  text.setAttribute('fill', theme.score.measureNumber);
  text.setAttribute('font-family', 'JetBrains Mono, monospace');
  text.setAttribute('font-size', '9');
  text.setAttribute('font-style', 'italic');
  text.setAttribute('font-weight', '700');
  text.textContent = '8vb';
  svg.appendChild(text);
}
