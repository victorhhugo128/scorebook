import React, { useState } from 'react';
import { setSongField, SONG_STATUSES, type EpartDocument, type SongStatus } from '@epart/core';
import { songStatus, STATUS_LABELS, today } from '../repertoire';
import type { StudyResult } from '../studies-api';
import type { StudyEntry } from '../types/studies';
import { Icon } from './Icon';
import { Popover } from './Popover';

export interface SongInfoProps {
  song: StudyEntry;
  document: EpartDocument;
  onUpdate: (relativePath: string, yaml: string, expected: string) => Promise<StudyResult>;
}

/** Before this, the year is one still being typed, such as 0202. */
const FIRST_DAY = '1900-01-01';

/** What the player notes down about the open song, in a panel; each change is saved to its file. */
export const SongInfo: React.FC<SongInfoProps> = ({ song, document: doc, onUpdate }) => {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const save = async (yaml: string) => {
    if (yaml === song.rawYaml) return;
    setBusy(true);
    const saved = await onUpdate(song.relativePath, yaml, song.rawYaml);
    setBusy(false);
    setError(saved.ok ? null : saved.error);
  };

  const changeStatus = (status: SongStatus) => {
    const next = setSongField(song.rawYaml, 'status', status);
    // The first time it is ready is the day it was learned
    const learnedNow = status === 'ready' && !doc.learned;
    void save(learnedNow ? setSongField(next, 'learned', today()) : next);
  };

  const changeLearned = (input: HTMLInputElement) => {
    // Half typed, still to come or too long ago
    if (!input.validity.valid) {
      input.value = doc.learned ?? '';
      setError('Data inválida: use um dia completo, até hoje.');
    } else if (input.value === (doc.learned ?? '')) {
      setError(null);
    } else {
      void save(setSongField(song.rawYaml, 'learned', input.value || null));
    }
  };

  const status = songStatus(doc);

  return (
    <Popover
      label="Dados da música"
      title="Situação, artista e data em que aprendeu"
      // What went wrong may only be known after the panel was closed
      open={open || error !== null}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next && error !== null) setError(null);
      }}
      trigger={
        <>
          {STATUS_LABELS[status]}
          <Icon name="down" size={14} />
        </>
      }
    >
      <div className="settings-list">
        <label className="settings-stack">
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
          {SONG_STATUSES.map((option) => (
            <button
              key={option}
              type="button"
              aria-pressed={option === status}
              className={`segmented-btn${option === status ? ' active' : ''}`}
              disabled={busy}
              onClick={() => changeStatus(option)}
            >
              {STATUS_LABELS[option]}
            </button>
          ))}
        </div>
        <label className="settings-stack">
          Aprendida em
          <input
            key={doc.learned ?? ''}
            type="date"
            className="field"
            defaultValue={doc.learned ?? ''}
            min={FIRST_DAY}
            max={today()}
            disabled={busy}
            onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
            // Not on each change: while it is typed, a day goes through others that are also valid
            onBlur={(e) => changeLearned(e.target)}
          />
        </label>
        {error && (
          <span className="inline-error" role="alert">
            {error}
          </span>
        )}
      </div>
    </Popover>
  );
};
