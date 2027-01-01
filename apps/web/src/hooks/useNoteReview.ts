import { useCallback, useMemo, useState } from 'react';
import {
  addNote,
  editNotes,
  measureTicks,
  moveNotes,
  noteAt,
  NoteEditError,
  pasteNotes,
  readNoteLine,
  removeMeasures,
  restAt,
  reviewMarks,
  type EpartDocument,
  type LineNote,
  type NoteEdit,
  type NoteStep,
} from '@epart/core';
import { placesBefore, placesWithout, type MeasurePlaces, type PlacesChange } from '../measure-places';
import type { StudyResult } from '../studies-api';
import type { StudyEntry } from '../types/studies';

interface Change {
  before: string;
  after: string;
  /** What was selected before the change, to go back to when it is undone. */
  selected: readonly number[];
  /** Only when it took measures out. */
  places?: PlacesChange;
}

/** A stretch of the music, in ticks since the beginning. */
export type Span = Pick<LineNote, 'start' | 'length'>;

export interface NoteReview {
  /** The selected notes, in the order they were picked. */
  notes: readonly LineNote[];
  /** The selected rest, when there are no notes selected. */
  rest: Span | null;
  /** Whatever is selected, the notes or the rest. */
  spans: readonly Span[];
  /** Starts of the notes still to be checked. */
  marks: number[];
  /** The ones to go through now: all of them, or only those of the part under review. */
  pending: number[];
  busy: boolean;
  error: string | null;
  select: (tick: number) => void;
  /** Adds a note to the selected ones, or takes it out. */
  toggle: (tick: number) => void;
  /** Selects everything from the first note that was picked to this one. */
  selectTo: (tick: number) => void;
  /** Selects every note that starts in these measures, the last one included. */
  selectMeasures: (first: number, last: number) => void;
  /** Next note to be checked after the selected ones, going around at the end. */
  nextMark: number | null;
  apply: (edit: NoteEdit) => Promise<void>;
  /** Puts a note in place of the selected rest. */
  add: () => Promise<void>;
  /** How far the arrows take a note, and the places where a dragged one can be dropped. */
  step: NoteStep;
  setStep: (step: NoteStep) => void;
  /** Takes notes, selected or not, to another place of the music, and selects them. */
  move: (starts: readonly number[], ticks: number) => Promise<void>;
  /** The measures where what is selected starts, in order. */
  measures: readonly number[];
  /** Takes these measures out of the music. Undefined when there would be none left. */
  dropMeasures?: () => Promise<void>;
  /** Takes one measure out of the music, whatever is selected. Undefined when it is the only one. */
  dropMeasure?: (index: number) => Promise<void>;
  /** The notes that were copied, ready to be pasted. */
  copied: readonly LineNote[];
  copy: () => void;
  /** Puts the copied notes from the first selected note, or from the selected rest, onwards. */
  paste: () => Promise<void>;
  /**
   * Saves another change of the file, to be undone like the others, and keeps the selection. Says
   * whether it was saved.
   */
  change: (edit: (yaml: string, doc: EpartDocument) => string) => Promise<boolean>;
  /** Undefined when there is nothing to undo. */
  undo?: () => Promise<void>;
}

const sameText = (a: string, b: string) => a.replace(/\r\n/g, '\n') === b.replace(/\r\n/g, '\n');

/** Selection and changes of single notes in the open study, each one saved to its file. */
export function useNoteReview(
  entry: StudyEntry | null,
  doc: EpartDocument | null,
  onUpdate: (relativePath: string, yaml: string, expected: string) => Promise<StudyResult>,
  /** The measures to stay in when going from one doubt to the next. */
  scope: { start: number; end: number } | null = null,
  /** What else goes by the numbers of the measures, to follow them when some are taken out. */
  places: { now: MeasurePlaces; goTo: (places: MeasurePlaces) => void } | null = null,
): NoteReview {
  const [selected, setSelected] = useState<readonly number[]>([]);
  const [history, setHistory] = useState<Change[]>([]);
  const [copied, setCopied] = useState<readonly LineNote[]>([]);
  const [step, setStep] = useState<NoteStep>('sixteenth');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // While drawing and not in an effect: those of the first drawing of another study would already
  // take the music to what was selected in the last one
  const [openId, setOpenId] = useState(entry?.id);
  if (openId !== entry?.id) {
    setOpenId(entry?.id);
    setSelected([]);
    setHistory([]);
    setCopied([]);
    setError(null);
  }

  const line = useMemo(() => (doc ? readNoteLine(doc) : []), [doc]);
  const marks = useMemo(() => (doc ? reviewMarks(doc) : []), [doc]);
  const notes = useMemo(
    () => [...new Set(selected.flatMap((tick) => noteAt(line, tick) ?? []))],
    [line, selected],
  );

  const rest = useMemo(
    () => (doc && notes.length === 0 && selected.length > 0 && restAt(doc, selected[0])) || null,
    [doc, notes, selected],
  );
  const spans = useMemo(() => (rest ? [rest] : notes), [rest, notes]);

  const size = doc ? measureTicks(doc.time) : 1;
  const [scopeStart, scopeEnd] = scope ? [scope.start * size, (scope.end + 1) * size] : [0, Infinity];
  const pending = useMemo(
    () => marks.filter((mark) => mark >= scopeStart && mark < scopeEnd),
    [marks, scopeStart, scopeEnd],
  );

  const starts = spans.map((span) => span.start);
  const lastStart = Math.max(-1, ...starts);
  const nextMark =
    pending.find((m) => m > lastStart) ?? pending.find((m) => !starts.includes(m)) ?? null;

  const save = async (yaml: string, expected: string): Promise<boolean> => {
    if (!entry) return false;
    setBusy(true);
    const saved = await onUpdate(entry.relativePath, yaml, expected);
    setBusy(false);
    setError(saved.ok ? null : saved.error);
    return saved.ok;
  };

  /** Saves a change and selects what it says. */
  const commit = async (
    change: (yaml: string, doc: EpartDocument) => { yaml: string; starts: readonly number[] },
    moved?: PlacesChange | null,
  ): Promise<boolean> => {
    if (!entry || !doc || busy) return false;
    const before = entry.rawYaml;
    try {
      const { yaml: after, starts: settled } = change(before, doc);
      if (after !== before) {
        if (!(await save(after, before))) return false;
        setHistory((prev) => [...prev, { before, after, selected, places: moved ?? undefined }]);
        if (moved) places?.goTo(moved.after);
      }
      // What was picked while it was being saved stays picked
      setSelected((now) => (now === selected ? settled : now));
      return true;
    } catch (e) {
      if (!(e instanceof NoteEditError)) throw e;
      setError(e.message);
      return false;
    }
  };

  const apply = async (edit: NoteEdit) => {
    if (notes.length === 0) return;
    await commit((yaml, current) => {
      const changed = editNotes(yaml, current, starts, edit);
      return edit.type === 'confirm' && nextMark !== null
        ? { ...changed, starts: [nextMark] }
        : changed;
    });
  };

  const add = async () => {
    if (rest) await commit((yaml, current) => addNote(yaml, current, rest.start, step));
  };

  const move = async (from: readonly number[], ticks: number) => {
    await commit((yaml, current) => moveNotes(yaml, current, from, ticks, step));
  };

  const measures = [...new Set(starts.map((start) => Math.floor(start / size)))].sort(
    (a, b) => a - b,
  );
  const canDrop = doc !== null && measures.length > 0 && measures.length < doc.measures.length;
  const drop = async (removed: readonly number[]) => {
    const moved = doc && places && placesWithout(places.now, removed, doc.measures.length);
    await commit((yaml, current) => {
      const change = removeMeasures(yaml, current, removed);
      if (measures.some((index) => removed.includes(index))) return change;
      // What is selected elsewhere goes along with its measure
      const back = (tick: number) => removed.filter((index) => index * size < tick).length * size;
      return { ...change, starts: selected.map((tick) => tick - back(tick)) };
    }, moved);
  };
  const dropMeasures = () => drop(measures);
  const dropMeasure = (index: number) => drop([index]);

  const copy = () => {
    if (notes.length > 0) setCopied(notes);
  };

  const paste = async () => {
    if (copied.length === 0 || starts.length === 0) return;
    await commit((yaml, current) => pasteNotes(yaml, current, Math.min(...starts), copied));
  };

  const change = (edit: (yaml: string, doc: EpartDocument) => string) =>
    commit((yaml, current) => ({ yaml: edit(yaml, current), starts: selected }));

  const last = history[history.length - 1];
  const canUndo = last && entry && sameText(last.after, entry.rawYaml);
  const undo = async () => {
    if (busy) return;
    const back =
      doc && places && last.places && placesBefore(places.now, last.places, doc.measures.length);
    if (!(await save(last.before, last.after))) return;
    setHistory((prev) => prev.slice(0, -1));
    // As in the other changes, what was picked in the meantime stays picked
    setSelected((now) => (now === selected ? last.selected : now));
    if (back) places.goTo(back);
  };

  const select = useCallback((tick: number) => {
    setError(null);
    setSelected([tick]);
  }, []);

  const selectMeasures = useCallback(
    (first: number, last: number) => {
      const inside = line.filter(({ start }) => start >= first * size && start < (last + 1) * size);
      setError(null);
      setSelected(inside.map((note) => note.start));
    },
    [line, size],
  );

  const toggle = useCallback(
    (tick: number) => {
      const note = noteAt(line, tick);
      if (!note) return;
      setError(null);
      setSelected((prev) => {
        const others = prev.filter((other) => noteAt(line, other) !== note);
        return others.length < prev.length ? others : [...prev, tick];
      });
    },
    [line],
  );

  const selectTo = useCallback(
    (tick: number) => {
      const note = noteAt(line, tick);
      if (!note) return;
      setError(null);
      setSelected((prev) => {
        const anchor = (prev.length > 0 && noteAt(line, prev[0])) || note;
        const from = Math.min(anchor.start, note.start);
        const to = Math.max(anchor.start, note.start);
        const others = line.filter((n) => n !== anchor && n.start >= from && n.start <= to);
        // The anchor stays first, so another click makes the range longer or shorter
        return [anchor, ...others].map((n) => n.start);
      });
    },
    [line],
  );

  return {
    notes,
    rest,
    spans,
    marks,
    pending,
    busy,
    error,
    select,
    toggle,
    selectTo,
    selectMeasures,
    nextMark,
    apply,
    add,
    step,
    setStep,
    move,
    measures,
    dropMeasures: canDrop ? dropMeasures : undefined,
    dropMeasure: doc !== null && doc.measures.length > 1 ? dropMeasure : undefined,
    copied,
    copy,
    paste,
    change,
    undo: canUndo ? undo : undefined,
  };
}
