import { useCallback, useEffect, useRef, useState } from 'react';
import { analyzeProgression, validateEpartYaml } from '@epart/core';
import { initialStudiesPayload } from 'virtual:epart-studies';
import { reuseMeasures, reuseUnchanged } from '../library';
import type { StudiesPayload, StudyEntry } from '../types/studies';

/** One change of a file is told more than once, by the server and by the watcher of the folder. */
const RELOAD_DELAY_MS = 150;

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

export interface DeleteStudyResponse {
  ok: boolean;
  error?: string;
}

/** What is needed to bring a deleted study back. */
export interface DeletedStudy {
  id: string;
  relativePath: string;
  yaml: string;
}

export interface SaveStudyResponse {
  ok: boolean;
  filename?: string;
  error?: string;
}

export interface UpdateStudyResponse {
  ok: boolean;
  error?: string;
}

export interface UseStudiesReturn {
  studies: StudyEntry[];
  updatedAt: number;
  lastChangeLabel: string | null;
  loading: boolean;
  refresh: () => Promise<void>;
  deleteStudy: (
    entry: Pick<StudyEntry, 'id' | 'relativePath' | 'filename'>,
  ) => Promise<DeleteStudyResponse>;
  /** The study deleted last, until it is restored or dismissed. */
  deletedStudy: DeletedStudy | null;
  dismissDeleted: () => void;
  restoreStudy: (deleted: DeletedStudy) => Promise<UpdateStudyResponse>;
  saveStudy: (title: string, yaml: string) => Promise<SaveStudyResponse>;
  /** Rewrites a study, unless its file no longer matches `expectedYaml`. */
  updateStudy: (
    relativePath: string,
    yaml: string,
    expectedYaml: string,
  ) => Promise<UpdateStudyResponse>;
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

  const fetchStudies = useCallback(async (reason?: string) => {
    if (!import.meta.env.DEV) return;
    const requests = requestsRef.current;
    const request = ++requests.sent;
    setLoading(true);
    try {
      const res = await fetch('/api/studies', { cache: 'no-store' });
      if (!res.ok) return;
      const data = (await res.json()) as StudiesPayload;
      if (request < requests.applied) return;
      requests.applied = request;
      setStudies((prev) => reuseUnchanged(prev, data.studies, hydrateHarmonicFunctions));
      setUpdatedAt(data.updatedAt);
      if (reason) {
        setLastChangeLabel(reason);
      }
    } catch {
      // Keep last known studies on transient dev error
    } finally {
      setLoading(false);
    }
  }, []);

  const deleteStudy = useCallback(
    async (
      entry: Pick<StudyEntry, 'id' | 'relativePath' | 'filename'>,
    ): Promise<DeleteStudyResponse> => {
      if (!import.meta.env.DEV) {
        return {
          ok: false,
          error: 'Exclusão disponível apenas no servidor local (Vite dev).',
        };
      }
      try {
        const res = await fetch(
          `/api/studies?relativePath=${encodeURIComponent(entry.relativePath)}`,
          { method: 'DELETE' },
        );
        const data = (await res.json().catch(() => ({}))) as {
          ok?: boolean;
          yaml?: string;
          error?: string;
        };
        if (!res.ok || !data.ok) {
          return {
            ok: false,
            error: data.error ?? 'Não foi possível deletar o estudo.',
          };
        }
        const { id, relativePath } = entry;
        setStudies((prev) => prev.filter((item) => item.id !== id));
        if (data.yaml !== undefined) setDeletedStudy({ id, relativePath, yaml: data.yaml });
        void fetchStudies(`Removido: ${relativePath}`);
        return { ok: true };
      } catch {
        return {
          ok: false,
          error: 'Endpoint local indisponível (disponível no servidor Vite dev).',
        };
      }
    },
    [fetchStudies],
  );

  const restoreStudy = useCallback(
    async ({ relativePath, yaml }: DeletedStudy): Promise<UpdateStudyResponse> => {
      try {
        const res = await fetch('/api/studies', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          // Null: the file must not exist
          body: JSON.stringify({ relativePath, yaml, expectedYaml: null }),
        });
        const data = (await res.json()) as UpdateStudyResponse;
        if (!data.ok) return { ok: false, error: data.error ?? 'Não foi possível restaurar.' };
        setDeletedStudy(null);
        await fetchStudies(`Restaurado: ${relativePath}`);
        return { ok: true };
      } catch {
        return { ok: false, error: 'O servidor local não respondeu.' };
      }
    },
    [fetchStudies],
  );

  const saveStudy = useCallback(
    async (title: string, yaml: string): Promise<SaveStudyResponse> => {
      try {
        const res = await fetch('/api/studies', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ title, yaml }),
        });
        const data = (await res.json()) as SaveStudyResponse & {
          errors?: Array<{ message?: string }>;
        };
        if (!res.ok || !data.ok || !data.filename) {
          const detail = data.errors?.[0]?.message;
          return {
            ok: false,
            error: `${data.error ?? 'Não foi possível salvar em data/studies/.'}${detail ? ` (${detail})` : ''}`,
          };
        }
        // Wait, so callers can select the new study right away
        await fetchStudies(`Salvo: ${data.filename}`);
        return { ok: true, filename: data.filename };
      } catch {
        return {
          ok: false,
          error: 'Endpoint local indisponível (disponível no servidor Vite dev).',
        };
      }
    },
    [fetchStudies],
  );

  const updateStudy = useCallback(
    async (
      relativePath: string,
      yaml: string,
      expectedYaml: string,
    ): Promise<UpdateStudyResponse> => {
      try {
        const res = await fetch('/api/studies', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ relativePath, yaml, expectedYaml }),
        });
        const data = (await res.json()) as UpdateStudyResponse;
        if (!data.ok) return { ok: false, error: data.error ?? 'Não foi possível salvar.' };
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
        setLastChangeLabel(`Alterado: ${relativePath}`);
        return { ok: true };
      } catch {
        return { ok: false, error: 'O servidor local não respondeu.' };
      }
    },
    [],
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
      timer = window.setTimeout(() => void fetchStudies(label), RELOAD_DELAY_MS);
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
