import React, { useMemo, useState } from 'react';
import { SONG_STATUSES, type SongStatus } from '@epart/core';
import { filterStudies, measureCountLabel, NO_FILTERS, studySummary, studyTitle } from '../library';
import { progressSummary, type ProgressLog } from '../progress';
import { countByStatus, formatDay, songStatus, STATUS_LABELS } from '../repertoire';
import { routeHref } from '../routes';
import type { StudyEntry } from '../types/studies';
import { Icon } from './Icon';

export interface RepertoirePageProps {
  /** False hides the page but keeps its state. */
  active: boolean;
  songs: StudyEntry[];
  /** Song open in the practice page. */
  selectedId: string | null;
  progress: ProgressLog;
  /** Form that transcribes a recording; undefined when there is no local server. */
  recorder?: React.ReactNode;
}

function songsLabel(count: number): string {
  return `${count} ${count === 1 ? 'música' : 'músicas'}`;
}

const SongCard: React.FC<{ song: StudyEntry; selected: boolean; practice?: string }> = ({
  song,
  selected,
  practice,
}) => {
  const doc = song.validation.document;
  const status = songStatus(doc);
  const doubts = doc?.measures.reduce((sum, m) => sum + (m.review?.length ?? 0), 0) ?? 0;
  return (
    <article className={`study-card${selected ? ' is-selected' : ''}`}>
      <a className="study-card-link" href={routeHref({ page: 'practice', studyId: song.id })}>
        <span className="study-card-title">{studyTitle(song)}</span>
        {doc?.artist && <span>{doc.artist}</span>}
        {doc && (
          <span className="study-card-meta">
            {studySummary(doc)} · {measureCountLabel(doc)}
          </span>
        )}
        {practice && <span className="study-card-meta">{practice}</span>}
        <span className="study-card-badges">
          {doc ? (
            <span className={`badge is-${status}`}>{STATUS_LABELS[status]}</span>
          ) : (
            <span className="badge badge-error">Arquivo com erros</span>
          )}
          {doc?.learned && <span className="badge">Aprendida em {formatDay(doc.learned)}</span>}
          {doubts > 0 && (
            <span className="badge badge-warning">
              {doubts} {doubts === 1 ? 'nota' : 'notas'} para conferir
            </span>
          )}
        </span>
      </a>
    </article>
  );
};

/** The songs the player knows or is learning, apart from the studies. */
export const RepertoirePage: React.FC<RepertoirePageProps> = ({
  active,
  songs,
  selectedId,
  progress,
  recorder,
}) => {
  const [query, setQuery] = useState('');
  const [status, setStatus] = useState<SongStatus | null>(null);
  const [recording, setRecording] = useState(false);

  const counts = useMemo(() => countByStatus(songs), [songs]);
  const visible = useMemo(
    () =>
      filterStudies(songs, { ...NO_FILTERS, query }).filter(
        (song) => !status || songStatus(song.validation.document) === status,
      ),
    [songs, query, status],
  );
  const now = Date.now();

  return (
    <main className="library-page" hidden={!active}>
      <header className="page-header">
        <div className="page-header-text">
          <h1 className="page-title">Repertório</h1>
          <p className="page-summary">{songsLabel(songs.length)}</p>
        </div>
        {recorder && (
          <div className="page-header-actions">
            <button
              type="button"
              className={`btn${recording ? ' is-open' : ''}`}
              aria-expanded={recording}
              onClick={() => setRecording((v) => !v)}
            >
              <Icon name="microphone" />
              Transcrever gravação
            </button>
          </div>
        )}
      </header>

      {/* Stays mounted, so closing it does not cancel a transcription */}
      {recorder && <div hidden={!recording}>{recorder}</div>}

      {songs.length > 0 && (
        <div className="library-filters">
          <label className="search-field">
            <Icon name="search" />
            <input
              type="search"
              placeholder="Buscar por música ou artista"
              aria-label="Buscar músicas"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </label>
          <div className="segmented-control" role="group" aria-label="Situação">
            {([null, ...SONG_STATUSES] as const).map((option) => (
              <button
                key={option ?? 'all'}
                type="button"
                aria-pressed={status === option}
                className={`segmented-btn${status === option ? ' active' : ''}`}
                onClick={() => setStatus(option)}
              >
                {option ? `${STATUS_LABELS[option]} (${counts[option]})` : 'Todas'}
              </button>
            ))}
          </div>
        </div>
      )}

      {!active ? null : visible.length === 0 ? (
        <p className="empty-note">
          {songs.length === 0 ? (
            <>
              Nenhuma música ainda. Transcreva uma gravação sua ou adicione arquivos{' '}
              <code>.epart.yaml</code> na pasta <code>data/repertoire/</code>.
            </>
          ) : (
            'Nenhuma música combina com esta busca.'
          )}
        </p>
      ) : (
        <div className="library-grid">
          {visible.map((song) => (
            <SongCard
              key={song.id}
              song={song}
              selected={song.id === selectedId}
              practice={progress[song.id] && progressSummary(progress[song.id], now)}
            />
          ))}
        </div>
      )}
    </main>
  );
};
