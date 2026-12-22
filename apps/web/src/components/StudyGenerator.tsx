import React, { useEffect, useRef, useState } from 'react';
import { INSTRUMENT_LIST, type InstrumentId } from '@epart/core';
import type { AiEffort } from '../../ai/effort';
import type { SaveStudyResponse } from '../hooks/useStudies';
import { EffortSelect } from './EffortSelect';

export interface StudyGeneratorProps {
  effort: AiEffort | null;
  onEffortChange: (effort: AiEffort | null) => void;
  onSave: (title: string, yaml: string) => Promise<SaveStudyResponse>;
  /** Called with the filename once the study is in data/studies/. */
  onCreated: (filename: string) => void;
}

interface GenerateResponse {
  ok: boolean;
  title?: string;
  yaml?: string;
  error?: string;
}

/** Form that asks the AI, through the local server, for a new study. */
export const StudyGenerator: React.FC<StudyGeneratorProps> = ({
  effort,
  onEffortChange,
  onSave,
  onCreated,
}) => {
  const [request, setRequest] = useState('');
  const [instrument, setInstrument] = useState<InstrumentId>('bass_5_beadg');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => () => abortRef.current?.abort(), []);

  const generate = async () => {
    if (busy || !request.trim()) return;
    const abort = new AbortController();
    abortRef.current = abort;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch('/api/generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ request, instrument, effort }),
        signal: abort.signal,
      });
      const data = (await res.json()) as GenerateResponse;
      if (!data.ok || !data.yaml || !data.title) {
        setError(data.error ?? 'Não foi possível gerar o estudo.');
        return;
      }
      const saved = await onSave(data.title, data.yaml);
      if (!saved.ok || !saved.filename) {
        setError(saved.error ?? 'Não foi possível salvar o estudo.');
        return;
      }
      setRequest('');
      onCreated(saved.filename);
    } catch {
      if (!abort.signal.aborted) setError('O servidor local não respondeu.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <form
      className="study-generator"
      onSubmit={(e) => {
        e.preventDefault();
        void generate();
      }}
    >
      <textarea
        className="field"
        rows={3}
        maxLength={2000}
        aria-label="Descreva o estudo"
        placeholder="Ex.: groove de samba em Ré menor, 8 compassos, nível iniciante"
        value={request}
        disabled={busy}
        onChange={(e) => setRequest(e.target.value)}
      />
      <div className="study-generator-actions">
        <select
          className="field"
          aria-label="Instrumento"
          value={instrument}
          disabled={busy}
          onChange={(e) => setInstrument(e.target.value as InstrumentId)}
        >
          {INSTRUMENT_LIST.map(({ id, label }) => (
            <option key={id} value={id}>
              {label}
            </option>
          ))}
        </select>
        <EffortSelect value={effort} disabled={busy} onChange={onEffortChange} />
        {busy ? (
          <button type="button" className="btn" onClick={() => abortRef.current?.abort()}>
            Gerando… Cancelar
          </button>
        ) : (
          <button type="submit" className="btn btn-primary" disabled={!request.trim()}>
            Gerar e abrir
          </button>
        )}
      </div>
      {error && (
        <div className="inline-error" role="alert">
          {error}
        </div>
      )}
    </form>
  );
};
