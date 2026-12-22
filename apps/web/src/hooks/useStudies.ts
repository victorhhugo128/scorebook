import { useCallback, useEffect, useState } from 'react';
import { analyzeChordFunction } from '@epart/core';
import { initialStudiesPayload } from 'virtual:epart-studies';
import type { StudiesPayload, StudyEntry } from '../types/studies';

function hydrateStudyHarmonicFunctions(studies: StudyEntry[]): StudyEntry[] {
  return studies.map((entry) => {
    const doc = entry.validation.document;
    if (!doc || !doc.key) return entry;
    const allSegments = doc.measures.flatMap((m) => m.chords);
    if (!allSegments.some((seg) => !seg.harmonicFunction)) return entry;

    for (let i = 0; i < allSegments.length; i++) {
      const curr = allSegments[i];
      if (!curr.harmonicFunction) {
        const next =
          allSegments.length > 1 ? allSegments[(i + 1) % allSegments.length] : undefined;
        curr.harmonicFunction = analyzeChordFunction(curr.symbol, doc.key, next?.symbol);
      }
    }
    return entry;
  });
}

export interface DeleteStudyResponse {
  ok: boolean;
  error?: string;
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
    hydrateStudyHarmonicFunctions(initialStudiesPayload.studies),
  );
  const [updatedAt, setUpdatedAt] = useState<number>(initialStudiesPayload.updatedAt);
  const [lastChangeLabel, setLastChangeLabel] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const fetchStudies = useCallback(async (reason?: string) => {
    if (!import.meta.env.DEV) return;
    setLoading(true);
    try {
      const res = await fetch('/api/studies', { cache: 'no-store' });
      if (!res.ok) return;
      const data = (await res.json()) as StudiesPayload;
      setStudies(hydrateStudyHarmonicFunctions(data.studies));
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
          filename?: string;
          error?: string;
        };
        if (!res.ok || !data.ok) {
          return {
            ok: false,
            error: data.error ?? 'Não foi possível deletar o estudo.',
          };
        }
        const label = `Removido: ${data.filename ?? entry.filename}`;
        setStudies((prev) => prev.filter((item) => item.id !== entry.id));
        setLastChangeLabel(label);
        void fetchStudies(label);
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
            error: `${data.error ?? 'Não foi possível salvar em studies/.'}${detail ? ` (${detail})` : ''}`,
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
        await fetchStudies(`Alterado: ${relativePath}`);
        return { ok: true };
      } catch {
        return { ok: false, error: 'O servidor local não respondeu.' };
      }
    },
    [fetchStudies],
  );

  useEffect(() => {
    void fetchStudies();
  }, [fetchStudies]);

  // Listen for Vite HMR custom events emitted by vite-plugin-studies.ts
  useEffect(() => {
    if (!import.meta.hot) return;

    const handler = (payload: { event?: string; file?: string }) => {
      const prefix = payload?.event === 'unlink' ? 'Removido' : 'Atualizado';
      const label = payload?.file ? `${prefix}: ${payload.file}` : 'Estudos atualizados';
      void fetchStudies(label);
    };

    import.meta.hot.on('epart:studies-updated', handler);
    return () => {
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
    saveStudy,
    updateStudy,
  };
}
