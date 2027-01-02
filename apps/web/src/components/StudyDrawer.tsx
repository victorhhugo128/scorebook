import React, { useEffect, useMemo, useRef, useState } from 'react';
import { filterStudies, NO_FILTERS, studySummary, studyTitle } from '../library';
import { isSong } from '../repertoire';
import { routeHref } from '../routes';
import type { StudyEntry } from '../types/studies';
import { Icon } from './Icon';

export interface StudyDrawerProps {
  /** Studies and songs. */
  studies: StudyEntry[];
  selectedId: string | null;
  onClose: () => void;
}

/** Quick list over the score, to open another study or song without leaving the practice page. */
export const StudyDrawer: React.FC<StudyDrawerProps> = ({ studies, selectedId, onClose }) => {
  const [query, setQuery] = useState('');
  const listRef = useRef<HTMLElement | null>(null);
  const groups = useMemo(() => {
    const found = filterStudies(studies, { ...NO_FILTERS, query });
    const songs = { name: 'Músicas', entries: found.filter(isSong) };
    const others = { name: 'Estudos', entries: found.filter((entry) => !isSong(entry)) };
    // The kind that is open comes first
    const isSongOpen = selectedId !== null && isSong({ id: selectedId });
    return (isSongOpen ? [songs, others] : [others, songs]).filter((g) => g.entries.length > 0);
  }, [studies, query, selectedId]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  // Only when it opens: while searching, the first ones found matter more
  useEffect(() => {
    const list = listRef.current;
    const open = list?.querySelector<HTMLElement>('[aria-current]');
    if (list && open) list.scrollTop = open.offsetTop - list.offsetTop - list.clientHeight / 2;
  }, []);

  return (
    <div className="drawer-layer">
      <div className="drawer-backdrop" onClick={onClose} />
      <aside className="drawer" role="dialog" aria-label="Trocar de estudo ou música">
        <div className="drawer-header">
          <label className="search-field">
            <Icon name="search" />
            <input
              type="search"
              autoFocus
              placeholder="Buscar estudo ou música"
              aria-label="Buscar estudo ou música"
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

        <nav className="drawer-list" aria-label="Estudos e músicas" ref={listRef}>
          {groups.map(({ name, entries }) => (
            <React.Fragment key={name}>
              <h2 className="menu-heading">{name}</h2>
              {entries.map((entry) => (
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
            </React.Fragment>
          ))}
          {groups.length === 0 && <p className="empty-note">Nada encontrado.</p>}
        </nav>
      </aside>
    </div>
  );
};
