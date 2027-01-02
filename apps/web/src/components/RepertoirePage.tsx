import React, { useMemo, useState } from 'react';
import { SONG_STATUSES, type SongStatus } from '@epart/core';
import { useStored } from '../hooks/useStored';
import {
  filterStudies,
  measureCountLabel,
  NO_FILTERS,
  studySummary,
  type StudyOrder,
} from '../library';
import { progressSummary, sortByRecent, type ProgressLog } from '../progress';
import { countByStatus, formatDay, songStatus, STATUS_LABELS } from '../repertoire';
import type { StudyEntry } from '../types/studies';
import { Icon } from './Icon';
import { StudyCard } from './StudyCard';

export interface RepertoirePageProps {
  /** False hides the page but keeps its state. */
  active: boolean;
  songs: StudyEntry[];
  /** Song open in the practice page. */
  selectedId: string | null;
  progress: ProgressLog;
  /** Ids of the favorite studies and songs. */
  favorites: readonly string[];
  onToggleFavorite: (songId: string) => void;
  /** Undefined when there is no local server to delete files. */
  onDelete?: (song: StudyEntry) => Promise<void>;
  deletingId: string | null;
  /** Form that transcribes a recording; undefined when there is no local server. */
  recorder?: React.ReactNode;
}

function songsLabel(count: number): string {
  return `${count} ${count === 1 ? 'música' : 'músicas'}`;
}

/** What tells a song from the others, for its card. */
const SongDetails: React.FC<{ song: StudyEntry; practice?: string }> = ({ song, practice }) => {
  const doc = song.validation.document;
  const status = songStatus(doc);
  const doubts = doc?.measures.reduce((sum, m) => sum + (m.review?.length ?? 0), 0) ?? 0;
  return (
    <>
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
    </>
  );
};

/** The songs the player knows or is learning, apart from the studies. */
export const RepertoirePage: React.FC<RepertoirePageProps> = ({
  active,
  songs,
  selectedId,
  progress,
  favorites,
  onToggleFavorite,
  onDelete,
  deletingId,
  recorder,
}) => {
  const [query, setQuery] = useState('');
  const [status, setStatus] = useState<SongStatus | null>(null);
  const [favoritesOnly, setFavoritesOnly] = useState(false);
  const [order, changeOrder] = useStored<StudyOrder>('epart-repertoire-order-v1', 'folder');
  const [recording, setRecording] = useState(false);

  const counts = useMemo(() => countByStatus(songs), [songs]);
  const visible = useMemo(() => {
    const filtered = filterStudies(songs, { ...NO_FILTERS, query, favoritesOnly }, favorites).filter(
      (song) => !status || songStatus(song.validation.document) === status,
    );
    return order === 'recent' ? sortByRecent(filtered, progress) : filtered;
  }, [songs, query, favoritesOnly, favorites, status, order, progress]);
  const isFiltered = visible.length < songs.length;
  const now = Date.now();

  return (
    <main className="library-page" hidden={!active}>
      <header className="page-header">
        <div className="page-header-text">
          <h1 className="page-title">Repertório</h1>
          <p className="page-summary">
            {isFiltered
              ? `${visible.length} de ${songsLabel(songs.length)}`
              : songsLabel(songs.length)}
          </p>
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
          <button
            type="button"
            className={`btn${favoritesOnly ? ' is-on' : ''}`}
            aria-pressed={favoritesOnly}
            onClick={() => setFavoritesOnly((v) => !v)}
          >
            <Icon name={favoritesOnly ? 'starFilled' : 'star'} />
            Favoritas
          </button>
          <select
            className="field"
            aria-label="Ordem"
            value={order}
            onChange={(e) => {
              const next = e.target.value as StudyOrder;
              changeOrder(() => next);
            }}
          >
            <option value="folder">Ordem da pasta</option>
            <option value="recent">Praticadas recentemente</option>
          </select>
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
            'Nenhuma música combina com estes filtros.'
          )}
        </p>
      ) : (
        <div className="library-grid">
          {visible.map((song) => (
            <StudyCard
              key={song.id}
              entry={song}
              selected={song.id === selectedId}
              favorite={favorites.includes(song.id)}
              onToggleFavorite={onToggleFavorite}
              onDelete={onDelete}
              deleting={deletingId === song.id}
            >
              <SongDetails
                song={song}
                practice={progress[song.id] && progressSummary(progress[song.id], now)}
              />
            </StudyCard>
          ))}
        </div>
      )}
    </main>
  );
};
