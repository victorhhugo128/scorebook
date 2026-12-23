import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  editNote,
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
  /** Note selected before the change, to go back to when it is undone. */
  start: number | null;
}

export interface NoteReview {
  note: LineNote | null;
  /** Starts of the notes still to be checked. */
  marks: number[];
  busy: boolean;
  error: string | null;
  select: (tick: number) => void;
  /** Next note to be checked after the selected one, going around at the end. */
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
  const [selected, setSelected] = useState<number | null>(null);
  const [history, setHistory] = useState<Change[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const id = entry?.id;
  useEffect(() => {
    setSelected(null);
    setHistory([]);
    setError(null);
  }, [id]);

  const line = useMemo(() => (doc ? readNoteLine(doc) : []), [doc]);
  const marks = useMemo(() => (doc ? reviewMarks(doc) : []), [doc]);
  const note = (selected !== null && noteAt(line, selected)) || null;

  const after = (tick: number) => marks.find((m) => m > tick) ?? marks.find((m) => m !== tick);
  const nextMark = after(note?.start ?? -1) ?? null;

  const save = async (yaml: string, expected: string): Promise<boolean> => {
    if (!entry) return false;
    setBusy(true);
    const saved = await onUpdate(entry.relativePath, yaml, expected);
    setBusy(false);
    setError(saved.ok ? null : (saved.error ?? 'Não foi possível salvar.'));
    return saved.ok;
  };

  const apply = async (edit: NoteEdit) => {
    if (!entry || !doc || !note || busy) return;
    const before = entry.rawYaml;
    try {
      const changed = editNote(before, doc, note.start, edit);
      const settled = edit.type === 'confirm' ? (nextMark ?? changed.start) : changed.start;
      if (changed.yaml === before) {
        setSelected(settled);
        return;
      }
      if (!(await save(changed.yaml, before))) return;
      setHistory((prev) => [...prev, { before, after: changed.yaml, start: note.start }]);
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
    setSelected(last.start);
  };

  const select = useCallback((tick: number) => {
    setError(null);
    setSelected(tick);
  }, []);

  return {
    note,
    marks,
    busy,
    error,
    select,
    nextMark,
    apply,
    undo: canUndo ? undo : undefined,
  };
}
