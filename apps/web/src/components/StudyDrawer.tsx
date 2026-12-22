import React, { useEffect, useMemo, useState } from 'react';
import { filterStudies, NO_FILTERS, studySummary, studyTitle } from '../library';
import { routeHref } from '../routes';
import type { StudyEntry } from '../types/studies';
import { Icon } from './Icon';

export interface StudyDrawerProps {
  studies: StudyEntry[];
  selectedId: string | null;
  onClose: () => void;
}

/** Quick list over the score, to change studies without leaving the practice page. */
export const StudyDrawer: React.FC<StudyDrawerProps> = ({ studies, selectedId, onClose }) => {
  const [query, setQuery] = useState('');
  const visible = useMemo(
    () => filterStudies(studies, { ...NO_FILTERS, query }),
    [studies, query],
  );

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  return (
    <div className="drawer-layer">
      <div className="drawer-backdrop" onClick={onClose} />
      <aside className="drawer" role="dialog" aria-label="Trocar de estudo">
        <div className="drawer-header">
          <label className="search-field">
            <Icon name="search" />
            <input
              type="search"
              autoFocus
              placeholder="Buscar estudo"
              aria-label="Buscar estudo"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </label>
          <button
            type="button"
            className="btn btn-quiet btn-icon"
            onClick={onClose}
            title="Fechar"
          >
            <Icon name="close" />
          </button>
        </div>

        <nav className="drawer-list" aria-label="Estudos">
          {visible.map((entry) => (
            <a
              key={entry.id}
              className="drawer-item"
              href={routeHref({ page: 'practice', studyId: entry.id })}
              aria-current={entry.id === selectedId ? 'true' : undefined}
              onClick={onClose}
            >
              <span className="study-card-title">{studyTitle(entry)}</span>
              <span className="study-card-meta">
                {entry.validation.document
                  ? studySummary(entry.validation.document)
                  : 'Arquivo com erros'}
              </span>
            </a>
          ))}
          {visible.length === 0 && <p className="empty-note">Nenhum estudo encontrado.</p>}
        </nav>
      </aside>
    </div>
  );
};
