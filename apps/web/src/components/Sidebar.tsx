import React, { useMemo, useState } from 'react';
import type { StudyEntry } from '../types/studies';

export interface SidebarProps {
  studies: StudyEntry[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  liveLabActive: boolean;
  onOpenLiveLab: () => void;
}

type ModeFilter = 'all' | 'study' | 'backing';

export const Sidebar: React.FC<SidebarProps> = ({
  studies,
  selectedId,
  onSelect,
  liveLabActive,
  onOpenLiveLab,
}) => {
  const [filter, setFilter] = useState<ModeFilter>('all');

  const filtered = useMemo(() => {
    return studies.filter((entry) => {
      if (filter === 'all') return true;
      const mode = entry.validation.document?.mode;
      return mode === filter;
    });
  }, [studies, filter]);

  return (
    <aside className="sidebar" aria-label="Biblioteca de estudos">
      <div className="sidebar-header">
        <button
          type="button"
          className={`btn sidebar-builder-btn${liveLabActive ? ' btn-primary' : ''}`}
          onClick={onOpenLiveLab}
          title="Gerar e tocar progressões na hora; salve só se quiser"
        >
          Toque Livre
        </button>

        <div className="sidebar-title-row">
          <span className="sidebar-title">Estudos (studies/)</span>
          <span className="sidebar-count">{filtered.length}/{studies.length}</span>
        </div>

        <div className="filter-tabs" role="tablist" aria-label="Filtrar por modo">
          <button
            type="button"
            role="tab"
            aria-selected={filter === 'all'}
            className={`filter-tab${filter === 'all' ? ' active' : ''}`}
            onClick={() => setFilter('all')}
          >
            Todos
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={filter === 'study'}
            className={`filter-tab${filter === 'study' ? ' active' : ''}`}
            onClick={() => setFilter('study')}
          >
            Estudo
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={filter === 'backing'}
            className={`filter-tab${filter === 'backing' ? ' active' : ''}`}
            onClick={() => setFilter('backing')}
          >
            Backing
          </button>
        </div>
      </div>

      <div className="study-list">
        {filtered.length === 0 ? (
          <div style={{ padding: 12, fontSize: 12, opacity: 0.7 }}>
            Nenhum arquivo <code>.epart.yaml</code> encontrado neste filtro.
          </div>
        ) : (
          filtered.map((entry) => {
            const doc = entry.validation.document;
            const errCount = entry.validation.errors.length;
            const warnCount = entry.validation.warnings.length;
            const isSelected = !liveLabActive && entry.id === selectedId;
            const stringsCount = doc?.instrumentProfile.strings.length;

            return (
              <button
                key={entry.id}
                type="button"
                className={`study-card${isSelected ? ' selected' : ''}`}
                onClick={() => onSelect(entry.id)}
              >
                <div className="study-card-title">
                  {doc?.title ?? entry.filename}
                </div>
                <div className="study-card-file">{entry.relativePath}</div>
                <div className="study-card-badges">
                  {doc && (
                    <span
                      className={`badge ${
                        doc.mode === 'backing' ? 'badge-backing' : 'badge-study'
                      }`}
                    >
                      {doc.mode === 'backing' ? 'Backing' : 'Estudo'}
                    </span>
                  )}
                  {stringsCount && <span className="badge">{stringsCount}C</span>}
                  {doc && <span className="badge">{doc.tempo.default} BPM</span>}
                  {doc?.key && <span className="badge">Tom {doc.key}</span>}
                  {errCount > 0 && (
                    <span className="badge badge-error">
                      {errCount} erro{errCount > 1 ? 's' : ''}
                    </span>
                  )}
                  {errCount === 0 && warnCount > 0 && (
                    <span className="badge badge-warning">
                      {warnCount} aviso{warnCount > 1 ? 's' : ''}
                    </span>
                  )}
                </div>
              </button>
            );
          })
        )}
      </div>
    </aside>
  );
};
