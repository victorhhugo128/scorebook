import React, { useMemo, useState } from 'react';
import { useStored } from '../hooks/useStored';
import {
  availableFilters,
  filterOptions,
  filterStudies,
  formatKey,
  LEVEL_LABELS,
  NO_FILTERS,
  studyDetails,
  studySummary,
  studyTitle,
  type StudyFilters,
  type StudyModeFilter,
} from '../library';
import { progressSummary, sortByRecent, type ProgressLog } from '../progress';
import { routeHref } from '../routes';
import type { StudyEntry } from '../types/studies';
import { DeleteConfirm } from './DeleteConfirm';
import { FavoriteButton } from './FavoriteButton';
import { Icon } from './Icon';

export interface LibraryPageProps {
  /** False hides the page but keeps its state. */
  active: boolean;
  studies: StudyEntry[];
  /** Study open in the practice page. */
  selectedId: string | null;
  progress: ProgressLog;
  /** Ids of the favorite studies. */
  favorites: readonly string[];
  onToggleFavorite: (studyId: string) => void;
  /** Undefined when there is no local server to delete files. */
  onDelete?: (entry: StudyEntry) => Promise<void>;
  deletingId: string | null;
  /** AI generator; undefined when there is no local server. */
  generator?: React.ReactNode;
}

type StudyOrder = 'folder' | 'recent';

const MODE_OPTIONS: ReadonlyArray<[StudyModeFilter, string]> = [
  ['all', 'Todos'],
  ['study', 'Estudos'],
  ['backing', 'Backing'],
];

function plural(count: number, word: string): string {
  return `${count} ${word}${count === 1 ? '' : 's'}`;
}

export const LibraryPage: React.FC<LibraryPageProps> = ({
  active,
  studies,
  selectedId,
  progress,
  favorites,
  onToggleFavorite,
  onDelete,
  deletingId,
  generator,
}) => {
  const [chosenFilters, setFilters] = useState<StudyFilters>(NO_FILTERS);
  const options = useMemo(() => filterOptions(studies), [studies]);
  const { instruments, keys, levels } = options;
  const filters = useMemo(
    () => availableFilters(chosenFilters, options),
    [chosenFilters, options],
  );
  const [generating, setGenerating] = useState(false);
  const [confirmingId, setConfirmingId] = useState<string | null>(null);

  const [order, changeOrder] = useStored<StudyOrder>('epart-library-order-v1', 'folder');

  const visible = useMemo(() => {
    const filtered = filterStudies(studies, filters, favorites);
    return order === 'recent' ? sortByRecent(filtered, progress) : filtered;
  }, [studies, filters, favorites, order, progress]);
  const latest = useMemo(
    () => sortByRecent(studies, progress).find((entry) => progress[entry.id]),
    [studies, progress],
  );
  const now = Date.now();
  const patch = (next: Partial<StudyFilters>) => setFilters((prev) => ({ ...prev, ...next }));
  const isFiltered = Object.keys(NO_FILTERS).some(
    (k) => filters[k as keyof StudyFilters] !== NO_FILTERS[k as keyof StudyFilters],
  );

  return (
    <main className="library-page" hidden={!active}>
      <header className="page-header">
        <div className="page-header-text">
          <h1 className="page-title">Biblioteca</h1>
          <p className="page-summary">
            {isFiltered
              ? `${visible.length} de ${plural(studies.length, 'estudo')}`
              : plural(studies.length, 'estudo')}
          </p>
        </div>
        {generator && (
          <div className="page-header-actions">
            <button
              type="button"
              className={`btn${generating ? ' is-open' : ''}`}
              aria-expanded={generating}
              onClick={() => setGenerating((v) => !v)}
            >
              <Icon name="ai" />
              Gerar estudo com IA
            </button>
          </div>
        )}
      </header>

      {/* Stays mounted, so closing it does not cancel a study being written */}
      {generator && <div hidden={!generating}>{generator}</div>}

      {latest && !isFiltered && (
        <a className="continue-card" href={routeHref({ page: 'practice', studyId: latest.id })}>
          <span className="continue-card-text">
            <span className="study-card-meta">Continuar de onde parou</span>
            <span className="study-card-title">{studyTitle(latest)}</span>
            <span className="study-card-meta">{progressSummary(progress[latest.id], now)}</span>
          </span>
          <span className="btn btn-primary">
            <Icon name="play" />
            Continuar
          </span>
        </a>
      )}

      <div className="library-filters">
        <label className="search-field">
          <Icon name="search" />
          <input
            type="search"
            placeholder="Buscar por título, instrumento, tom ou estilo"
            aria-label="Buscar estudos"
            value={filters.query}
            onChange={(e) => patch({ query: e.target.value })}
          />
        </label>
        <div className="segmented-control" role="group" aria-label="Tipo">
          {MODE_OPTIONS.map(([mode, label]) => (
            <button
              key={mode}
              type="button"
              aria-pressed={filters.mode === mode}
              className={`segmented-btn${filters.mode === mode ? ' active' : ''}`}
              onClick={() => patch({ mode })}
            >
              {label}
            </button>
          ))}
        </div>
        <select
          className="field"
          aria-label="Instrumento"
          value={filters.instrument}
          onChange={(e) => patch({ instrument: e.target.value })}
        >
          <option value="">Todos os instrumentos</option>
          {instruments.map((label) => (
            <option key={label}>{label}</option>
          ))}
        </select>
        <select
          className="field"
          aria-label="Tom"
          value={filters.key}
          onChange={(e) => patch({ key: e.target.value })}
        >
          <option value="">Todos os tons</option>
          {keys.map((key) => (
            <option key={key} value={key}>
              {formatKey(key)}
            </option>
          ))}
        </select>
        {levels.length > 0 && (
          <select
            className="field"
            aria-label="Nível"
            value={filters.level}
            onChange={(e) => patch({ level: e.target.value as StudyFilters['level'] })}
          >
            <option value="">Todos os níveis</option>
            {levels.map((level) => (
              <option key={level} value={level}>
                {LEVEL_LABELS[level]}
              </option>
            ))}
          </select>
        )}
        <button
          type="button"
          className={`btn${filters.favoritesOnly ? ' is-on' : ''}`}
          aria-pressed={filters.favoritesOnly}
          onClick={() => patch({ favoritesOnly: !filters.favoritesOnly })}
        >
          <Icon name={filters.favoritesOnly ? 'starFilled' : 'star'} />
          Favoritos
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
          <option value="recent">Praticados recentemente</option>
        </select>
        {isFiltered && (
          <button type="button" className="btn btn-quiet" onClick={() => setFilters(NO_FILTERS)}>
            Limpar
          </button>
        )}
      </div>

      {!active ? null : visible.length === 0 ? (
        <p className="empty-note">
          {studies.length === 0 ? (
            <>
              Nenhum estudo ainda. Adicione arquivos <code>.epart.yaml</code> na pasta{' '}
              <code>data/studies/</code>.
            </>
          ) : (
            'Nenhum estudo combina com estes filtros.'
          )}
        </p>
      ) : (
        <div className="library-grid">
          {visible.map((entry) => {
            const doc = entry.validation.document;
            const errors = entry.validation.errors.length;
            const warnings = entry.validation.warnings.length;
            const confirming = confirmingId === entry.id;
            return (
              <article
                key={entry.id}
                className={`study-card${entry.id === selectedId ? ' is-selected' : ''}`}
              >
                <a
                  className="study-card-link"
                  href={routeHref({ page: 'practice', studyId: entry.id })}
                >
                  <span className="study-card-title">{studyTitle(entry)}</span>
                  {doc && (
                    <>
                      <span className="study-card-meta">{studySummary(doc)}</span>
                      <span className="study-card-meta">{studyDetails(doc)}</span>
                    </>
                  )}
                  {progress[entry.id] && (
                    <span className="study-card-meta">
                      {progressSummary(progress[entry.id], now)}
                    </span>
                  )}
                  {(doc?.mode === 'backing' || errors > 0 || warnings > 0) && (
                    <span className="study-card-badges">
                      {doc?.mode === 'backing' && <span className="badge">Backing</span>}
                      {errors > 0 && (
                        <span className="badge badge-error">{plural(errors, 'erro')}</span>
                      )}
                      {errors === 0 && warnings > 0 && (
                        <span className="badge badge-warning">{plural(warnings, 'aviso')}</span>
                      )}
                    </span>
                  )}
                </a>

                <div className="study-card-actions">
                  <FavoriteButton
                    title={studyTitle(entry)}
                    favorite={favorites.includes(entry.id)}
                    onToggle={() => onToggleFavorite(entry.id)}
                  />
                  {onDelete && !confirming && (
                    <button
                      type="button"
                      className="btn btn-quiet btn-icon study-card-delete"
                      aria-label={`Deletar ${studyTitle(entry)}`}
                      title={`Deletar ${entry.filename}`}
                      onClick={() => setConfirmingId(entry.id)}
                    >
                      <Icon name="trash" />
                    </button>
                  )}
                </div>
                {onDelete && confirming && (
                  <DeleteConfirm
                    busy={deletingId === entry.id}
                    onCancel={() => setConfirmingId(null)}
                    onConfirm={() => void onDelete(entry).finally(() => setConfirmingId(null))}
                  />
                )}
              </article>
            );
          })}
        </div>
      )}
    </main>
  );
};
