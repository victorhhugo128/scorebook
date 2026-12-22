import React, { useEffect, useMemo, useState } from 'react';
import type { StudyEntry } from '../types/studies';

export interface SidebarProps {
  studies: StudyEntry[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  liveLabActive: boolean;
  onOpenLiveLab: () => void;
  canDelete?: boolean;
  deletingId?: string | null;
  onDelete?: (entry: StudyEntry) => void | Promise<void>;
  /** Extra tool shown above the list. */
  children?: React.ReactNode;
}

type ModeFilter = 'all' | 'study' | 'backing';

const TrashIcon: React.FC = () => (
  <svg
    width="13"
    height="13"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    <polyline points="3 6 5 6 21 6" />
    <path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" />
    <path d="M10 11v6" />
    <path d="M14 11v6" />
    <path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2" />
  </svg>
);

export const Sidebar: React.FC<SidebarProps> = ({
  studies,
  selectedId,
  onSelect,
  liveLabActive,
  onOpenLiveLab,
  canDelete = false,
  deletingId = null,
  onDelete,
  children,
}) => {
  const [filter, setFilter] = useState<ModeFilter>('all');
  const [confirmingId, setConfirmingId] = useState<string | null>(null);

  useEffect(() => {
    if (confirmingId && !studies.some((s) => s.id === confirmingId)) {
      setConfirmingId(null);
    }
  }, [studies, confirmingId]);

  const filtered = useMemo(() => {
    return studies.filter((entry) => {
      if (filter === 'all') return true;
      const mode = entry.validation.document?.mode;
      return mode === filter;
    });
  }, [studies, filter]);

  const handleConfirmDelete = async (entry: StudyEntry) => {
    if (!onDelete) return;
    await onDelete(entry);
    setConfirmingId(null);
  };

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
        {children}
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
            const isConfirming = confirmingId === entry.id;
            const isDeleting = deletingId === entry.id;
            const displayTitle = doc?.title ?? entry.filename;

            return (
              <div
                key={entry.id}
                className={`study-card${isSelected ? ' selected' : ''}${
                  isConfirming ? ' is-confirming' : ''
                }`}
              >
                <div className="study-card-top">
                  <button
                    type="button"
                    className="study-card-select"
                    onClick={() => {
                      setConfirmingId(null);
                      onSelect(entry.id);
                    }}
                  >
                    <div className="study-card-title">{displayTitle}</div>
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

                  {canDelete && onDelete && (
                    <button
                      type="button"
                      className={`study-card-delete-btn${isConfirming ? ' active' : ''}`}
                      disabled={isDeleting}
                      onClick={() =>
                        setConfirmingId((curr) => (curr === entry.id ? null : entry.id))
                      }
                      aria-label={`Deletar ${displayTitle}`}
                      title={`Deletar ${entry.filename}`}
                    >
                      <TrashIcon />
                    </button>
                  )}
                </div>

                {isConfirming && canDelete && onDelete && (
                  <div className="study-card-confirm" role="alert">
                    <span className="study-card-confirm-text">
                      Deletar arquivo permanentemente?
                    </span>
                    <div className="study-card-confirm-actions">
                      <button
                        type="button"
                        className="btn btn-sm"
                        disabled={isDeleting}
                        onClick={() => setConfirmingId(null)}
                      >
                        Cancelar
                      </button>
                      <button
                        type="button"
                        className="btn btn-sm btn-danger"
                        disabled={isDeleting}
                        onClick={() => void handleConfirmDelete(entry)}
                      >
                        {isDeleting ? 'Deletando…' : 'Deletar'}
                      </button>
                    </div>
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>
    </aside>
  );
};
