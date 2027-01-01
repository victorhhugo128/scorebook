import { useCallback, useEffect, useRef, useState } from 'react';
import { analyzeProgression, validateEpartYaml } from '@epart/core';
import { initialStudiesPayload } from 'virtual:epart-studies';
import { reuseMeasures, reuseUnchanged } from '../library';
import { clearChoices } from '../practice-data';
import { practiceStore } from '../practice-store';
import * as api from '../studies-api';
import type { StudyResult } from '../studies-api';
import type { StudyEntry } from '../types/studies';

/** One change of a file is told more than once, by the server and by the watcher of the folder. */
const RELOAD_DELAY_MS = 150;
/** For how long the watcher may still tell about a change made by the page itself. */
const OWN_CHANGE_MS = 2000;

function hydrateHarmonicFunctions(entry: StudyEntry): StudyEntry {
  const doc = entry.validation.document;
  if (!doc || !doc.key) return entry;
  const allSegments = doc.measures.flatMap((m) => m.chords);
  if (!allSegments.some((seg) => !seg.harmonicFunction)) return entry;

  const functions = analyzeProgression(
    allSegments.map((seg) => seg.symbol),
    doc.key,
  );
  allSegments.forEach((seg, idx) => {
    seg.harmonicFunction ??= functions[idx];
  });
  return entry;
}

/** What is needed to bring a deleted study back. */
export interface DeletedStudy {
  id: string;
  relativePath: string;
  yaml: string;
}

export interface UseStudiesReturn {
  studies: StudyEntry[];
  updatedAt: number;
  lastChangeLabel: string | null;
  loading: boolean;
  refresh: () => Promise<void>;
  deleteStudy: (entry: Pick<StudyEntry, 'id' | 'relativePath'>) => Promise<StudyResult>;
  /** The study deleted last, until it is restored or dismissed. */
  deletedStudy: DeletedStudy | null;
  dismissDeleted: () => void;
  restoreStudy: (deleted: DeletedStudy) => Promise<StudyResult>;
  saveStudy: (title: string, yaml: string) => Promise<StudyResult<{ filename: string }>>;
  /** Rewrites a study, unless its file no longer matches `expectedYaml`. */
  updateStudy: (relativePath: string, yaml: string, expectedYaml: string) => Promise<StudyResult>;
}

export function useStudies(): UseStudiesReturn {
  const [studies, setStudies] = useState<StudyEntry[]>(() =>
    initialStudiesPayload.studies.map(hydrateHarmonicFunctions),
  );
  const [updatedAt, setUpdatedAt] = useState<number>(initialStudiesPayload.updatedAt);
  const [lastChangeLabel, setLastChangeLabel] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [deletedStudy, setDeletedStudy] = useState<DeletedStudy | null>(null);
  const dismissDeleted = useCallback(() => setDeletedStudy(null), []);

  /** Order of the list requests, so a late answer cannot undo a newer one. */
  const requestsRef = useRef({ sent: 0, applied: 0 });

  /** The last file changed by the page, with its notice, which says more than the watcher's. */
  const ownChangeRef = useRef({ file: '', label: '', at: 0 });
  const ownChange = useCallback((action: string, file: string): string => {
    const label = `${action}: ${file}`;
    ownChangeRef.current = { file, label, at: Date.now() };
    return label;
  }, []);

  const fetchStudies = useCallback(async (reason?: string) => {
    if (!import.meta.env.DEV) return;
    const requests = requestsRef.current;
    const request = ++requests.sent;
    setLoading(true);
    try {
      const data = await api.listStudies();
      // Without an answer, the last known studies stay
      if (!data || request < requests.applied) return;
      requests.applied = request;
      setStudies((prev) => reuseUnchanged(prev, data.studies, hydrateHarmonicFunctions));
      setUpdatedAt(data.updatedAt);
      if (reason) {
        setLastChangeLabel(reason);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  const deleteStudy = useCallback(
    async ({ id, relativePath }: Pick<StudyEntry, 'id' | 'relativePath'>): Promise<StudyResult> => {
      if (!import.meta.env.DEV) {
        return {
          ok: false,
          error: 'Exclusão disponível apenas no servidor local (Vite dev).',
        };
      }
      const deleted = await api.deleteStudy(relativePath);
      if (!deleted.ok) return deleted;
      setStudies((prev) => prev.filter((item) => item.id !== id));
      setDeletedStudy({ id, relativePath, yaml: deleted.yaml });
      void fetchStudies(`Removido: ${relativePath}`);
      return deleted;
    },
    [fetchStudies],
  );

  const restoreStudy = useCallback(
    async ({ relativePath, yaml }: DeletedStudy): Promise<StudyResult> => {
      const restored = await api.restoreStudy(relativePath, yaml);
      if (!restored.ok) return restored;
      setDeletedStudy(null);
      await fetchStudies(ownChange('Restaurado', relativePath));
      return restored;
    },
    [fetchStudies, ownChange],
  );

  const saveStudy = useCallback(
    async (title: string, yaml: string) => {
      const saved = await api.createStudy(title, yaml);
      if (!saved.ok) return saved;
      // Before the page knows about it, as it may open right away
      const id = saved.filename.replace(/\.epart\.yaml$/i, '');
      practiceStore().change((data) => clearChoices(data, id, Date.now()));
      // Wait, so callers can select the new study right away
      await fetchStudies(ownChange('Salvo', saved.filename));
      return saved;
    },
    [fetchStudies, ownChange],
  );

  const updateStudy = useCallback(
    async (relativePath: string, yaml: string, expectedYaml: string): Promise<StudyResult> => {
      const saved = await api.updateStudy(relativePath, yaml, expectedYaml);
      if (!saved.ok) return saved;
      // Shown right away, without waiting for the whole list, which the server announces next.
      // An answer asked for before this change would bring the old text back
      const requests = requestsRef.current;
      requests.applied = ++requests.sent;
      const validation = validateEpartYaml(yaml);
      setStudies((prev) =>
        prev.map((entry) =>
          entry.relativePath === relativePath
            ? reuseMeasures(entry, hydrateHarmonicFunctions({ ...entry, rawYaml: yaml, validation }))
            : entry,
        ),
      );
      setUpdatedAt(Date.now());
      setLastChangeLabel(ownChange('Alterado', relativePath));
      return saved;
    },
    [ownChange],
  );

  useEffect(() => {
    void fetchStudies();
  }, [fetchStudies]);

  // Listen for Vite HMR custom events emitted by vite-plugin-studies.ts
  useEffect(() => {
    if (!import.meta.hot) return;

    let timer: number | undefined;
    const handler = (payload: { event?: string; file?: string }) => {
      const prefix = payload?.event === 'unlink' ? 'Removido' : 'Atualizado';
      const label = payload?.file ? `${prefix}: ${payload.file}` : 'Estudos atualizados';
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        const own = ownChangeRef.current;
        const isOwn =
          payload?.event !== 'unlink' &&
          payload?.file === own.file &&
          Date.now() - own.at < OWN_CHANGE_MS;
        void fetchStudies(isOwn ? own.label : label);
      }, RELOAD_DELAY_MS);
    };

    import.meta.hot.on('epart:studies-updated', handler);
    return () => {
      window.clearTimeout(timer);
      import.meta.hot?.off('epart:studies-updated', handler);
    };
  }, [fetchStudies]);

  return {
    studies,
    updatedAt,
    lastChangeLabel,
    loading,
    refresh: () => fetchStudies('Recarregado'),
    deleteStudy,
    deletedStudy,
    dismissDeleted,
    restoreStudy,
    saveStudy,
    updateStudy,
  };
}
