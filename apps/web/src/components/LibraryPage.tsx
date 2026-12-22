import React, { useMemo, useState } from 'react';
import {
  filterOptions,
  filterStudies,
  formatKey,
  measureCountLabel,
  NO_FILTERS,
  studySummary,
  studyTitle,
  styleLabel,
  type StudyFilters,
  type StudyModeFilter,
} from '../library';
import { routeHref } from '../routes';
import type { StudyEntry } from '../types/studies';
import { DeleteConfirm } from './DeleteConfirm';
import { Icon } from './Icon';

export interface LibraryPageProps {
  /** False hides the page but keeps its state. */
  active: boolean;
  studies: StudyEntry[];
  /** Study open in the practice page. */
  selectedId: string | null;
  /** Undefined when there is no local server to delete files. */
  onDelete?: (entry: StudyEntry) => Promise<void>;
  deletingId: string | null;
  /** AI generator; undefined when there is no local server. */
  generator?: React.ReactNode;
}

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
  onDelete,
  deletingId,
  generator,
}) => {
  const [filters, setFilters] = useState<StudyFilters>(NO_FILTERS);
  const [generating, setGenerating] = useState(false);
  const [confirmingId, setConfirmingId] = useState<string | null>(null);

  const visible = useMemo(() => filterStudies(studies, filters), [studies, filters]);
  const { instruments, keys } = useMemo(() => filterOptions(studies), [studies]);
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
              <code>studies/</code>.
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
                      <span className="study-card-meta">
                        {styleLabel(doc)} · {measureCountLabel(doc)}
                      </span>
                    </>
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
