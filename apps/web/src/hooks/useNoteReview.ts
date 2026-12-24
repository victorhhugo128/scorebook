import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  editNotes,
  noteAt,
  NoteEditError,
  readNoteLine,
  reviewMarks,
  type EpartDocument,
  type LineNote,
  type NoteEdit,
} from '@epart/core';
import type { StudyEntry } from '../types/studies';
import type { UpdateStudyResponse } from './useStudies';

interface Change {
  before: string;
  after: string;
  /** Notes selected before the change, to go back to when it is undone. */
  starts: number[];
}

export interface NoteReview {
  /** The selected notes, in the order they were picked. */
  notes: readonly LineNote[];
  /** Starts of the notes still to be checked. */
  marks: number[];
  busy: boolean;
  error: string | null;
  select: (tick: number) => void;
  /** Adds a note to the selected ones, or takes it out. */
  toggle: (tick: number) => void;
  /** Selects everything from the first note that was picked to this one. */
  selectTo: (tick: number) => void;
  /** Next note to be checked after the selected ones, going around at the end. */
  nextMark: number | null;
  apply: (edit: NoteEdit) => Promise<void>;
  /** Undefined when there is nothing to undo. */
  undo?: () => Promise<void>;
}

const sameText = (a: string, b: string) => a.replace(/\r\n/g, '\n') === b.replace(/\r\n/g, '\n');

/** Selection and changes of single notes in the open study, each one saved to its file. */
export function useNoteReview(
  entry: StudyEntry | null,
  doc: EpartDocument | null,
  onUpdate: (relativePath: string, yaml: string, expected: string) => Promise<UpdateStudyResponse>,
): NoteReview {
  const [selected, setSelected] = useState<readonly number[]>([]);
  const [history, setHistory] = useState<Change[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const id = entry?.id;
  useEffect(() => {
    setSelected([]);
    setHistory([]);
    setError(null);
  }, [id]);

  const line = useMemo(() => (doc ? readNoteLine(doc) : []), [doc]);
  const marks = useMemo(() => (doc ? reviewMarks(doc) : []), [doc]);
  const notes = useMemo(
    () => [...new Set(selected.flatMap((tick) => noteAt(line, tick) ?? []))],
    [line, selected],
  );

  const starts = notes.map((note) => note.start);
  const lastStart = Math.max(-1, ...starts);
  const nextMark =
    marks.find((m) => m > lastStart) ?? marks.find((m) => !starts.includes(m)) ?? null;

  const save = async (yaml: string, expected: string): Promise<boolean> => {
    if (!entry) return false;
    setBusy(true);
    const saved = await onUpdate(entry.relativePath, yaml, expected);
    setBusy(false);
    setError(saved.ok ? null : (saved.error ?? 'Não foi possível salvar.'));
    return saved.ok;
  };

  const apply = async (edit: NoteEdit) => {
    if (!entry || !doc || notes.length === 0 || busy) return;
    const before = entry.rawYaml;
    try {
      const changed = editNotes(before, doc, starts, edit);
      const settled =
        edit.type === 'confirm' && nextMark !== null ? [nextMark] : changed.starts;
      if (changed.yaml === before) {
        setSelected(settled);
        return;
      }
      if (!(await save(changed.yaml, before))) return;
      setHistory((prev) => [...prev, { before, after: changed.yaml, starts }]);
      setSelected(settled);
    } catch (e) {
      if (!(e instanceof NoteEditError)) throw e;
      setError(e.message);
    }
  };

  const last = history[history.length - 1];
  const canUndo = last && entry && sameText(last.after, entry.rawYaml);
  const undo = async () => {
    if (busy || !(await save(last.before, last.after))) return;
    setHistory((prev) => prev.slice(0, -1));
    setSelected(last.starts);
  };

  const select = useCallback((tick: number) => {
    setError(null);
    setSelected([tick]);
  }, []);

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
    marks,
    busy,
    error,
    select,
    toggle,
    selectTo,
    nextMark,
    apply,
    undo: canUndo ? undo : undefined,
  };
}
