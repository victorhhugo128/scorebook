import React, { useState } from 'react';
import { setSongField, SONG_STATUSES, type EpartDocument, type SongStatus } from '@epart/core';
import type { UpdateStudyResponse } from '../hooks/useStudies';
import { songStatus, STATUS_LABELS, today } from '../repertoire';
import type { StudyEntry } from '../types/studies';

export interface SongInfoProps {
  song: StudyEntry;
  document: EpartDocument;
  onUpdate: (relativePath: string, yaml: string, expected: string) => Promise<UpdateStudyResponse>;
}

/** What the player notes down about the open song; each change is saved to its file. */
export const SongInfo: React.FC<SongInfoProps> = ({ song, document: doc, onUpdate }) => {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const save = async (yaml: string) => {
    if (yaml === song.rawYaml) return;
    setBusy(true);
    const saved = await onUpdate(song.relativePath, yaml, song.rawYaml);
    setBusy(false);
    setError(saved.ok ? null : (saved.error ?? 'Não foi possível salvar.'));
  };

  const changeStatus = (status: SongStatus) => {
    const next = setSongField(song.rawYaml, 'status', status);
    // The first time it is ready is the day it was learned
    const learnedNow = status === 'ready' && !doc.learned;
    void save(learnedNow ? setSongField(next, 'learned', today()) : next);
  };

  return (
    <div className="song-info">
      <label className="inline-control-label">
        Artista
        <input
          key={doc.artist ?? ''}
          className="field"
          defaultValue={doc.artist ?? ''}
          maxLength={200}
          disabled={busy}
          onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
          onBlur={(e) => {
            const artist = e.target.value.trim();
            if (artist !== (doc.artist ?? '')) {
              void save(setSongField(song.rawYaml, 'artist', artist || null));
            }
          }}
        />
      </label>
      <div className="segmented-control" role="group" aria-label="Situação da música">
        {SONG_STATUSES.map((status) => (
          <button
            key={status}
            type="button"
            aria-pressed={songStatus(doc) === status}
            className={`segmented-btn${songStatus(doc) === status ? ' active' : ''}`}
            disabled={busy}
            onClick={() => changeStatus(status)}
          >
            {STATUS_LABELS[status]}
          </button>
        ))}
      </div>
      <label className="inline-control-label">
        Aprendida em
        <input
          type="date"
          className="field"
          value={doc.learned ?? ''}
          max={today()}
          disabled={busy}
          onChange={(e) =>
            void save(setSongField(song.rawYaml, 'learned', e.target.value || null))
          }
        />
      </label>
      {error && (
        <span className="inline-error" role="alert">
          {error}
        </span>
      )}
    </div>
  );
};
