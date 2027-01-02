import React, { useEffect, useRef, useState } from 'react';
import type { InstrumentProfile } from '@epart/core';
import type { DeletedStudy } from '../hooks/useStudies';
import { routeHref, type Route } from '../routes';
import { useTheme } from '../theme';
import type { ScaffoldingSettings } from '../types/studies';
import { Icon } from './Icon';
import { Popover } from './Popover';

export interface TopBarProps {
  page: Route['page'];
  /** Study the "Praticar" link goes back to. */
  studyId: string | null;
  /** Instrument on screen; null when there is no score to show. */
  instrument: InstrumentProfile | null;
  scaffolding: ScaffoldingSettings;
  onToggleScaffolding: (key: keyof ScaffoldingSettings) => void;
}

type Toggle = { key: keyof ScaffoldingSettings; label: string };

const OVERLAY_TOGGLES: Toggle[] = [
  { key: 'showChordsAndTips', label: 'Cifras e dicas' },
  { key: 'showHarmonicFunction', label: 'Funções harmônicas' },
  { key: 'showNoteNames', label: 'Nomes das notas' },
  { key: 'showDegrees', label: 'Graus' },
  { key: 'showFingering', label: 'Dedilhado' },
];

function panelToggles(instrument: InstrumentProfile): Toggle[] {
  const hasStrings = instrument.strings.length > 0;
  return [
    { key: 'showScore', label: 'Partitura' },
    ...(hasStrings ? [{ key: 'showTab', label: 'Tablatura' } as const] : []),
    { key: 'showFretboard', label: hasStrings ? 'Braço' : 'Teclado' },
  ];
}

export const TopBar: React.FC<TopBarProps> = ({
  page,
  studyId,
  instrument,
  scaffolding,
  onToggleScaffolding,
}) => {
  const { themeId, setThemeId, themes } = useTheme();
  const navRef = useRef<HTMLElement | null>(null);

  // The menu is wider than a phone: the open page may be one of those out of sight. Only the menu
  // moves: `scrollIntoView` would also bring the top of the page back
  useEffect(() => {
    const nav = navRef.current;
    const link = nav?.querySelector('[aria-current="page"]');
    if (!nav || !link) return;
    const shown = nav.getBoundingClientRect();
    const { left, width } = link.getBoundingClientRect();
    nav.scrollLeft += left + width / 2 - (shown.left + shown.width / 2);
  }, [page]);

  const pages: Array<{ route: Route; label: string }> = [
    { route: { page: 'today' }, label: 'Hoje' },
    { route: { page: 'library' }, label: 'Biblioteca' },
    { route: { page: 'repertoire' }, label: 'Repertório' },
    { route: { page: 'practice', studyId }, label: 'Praticar' },
    { route: { page: 'live-lab' }, label: 'Toque Livre' },
    { route: { page: 'ear' }, label: 'Ouvido' },
    { route: { page: 'progress' }, label: 'Progresso' },
  ];

  return (
    <header className="topbar">
      <div className="topbar-brand">
        <span className="brand-mark" aria-hidden="true">
          e♭
        </span>
        <span className="brand-title">e-partitura</span>
      </div>

      <nav className="topbar-nav" aria-label="Páginas" ref={navRef}>
        {pages.map(({ route, label }) => (
          <a
            key={route.page}
            href={routeHref(route)}
            className="nav-link"
            aria-current={route.page === page ? 'page' : undefined}
          >
            {label}
          </a>
        ))}
      </nav>

      <div className="topbar-actions">
        {instrument && (
          <>
            <div className="segmented-control" role="group" aria-label="Painéis">
              {panelToggles(instrument).map(({ key, label }) => (
                <button
                  key={key}
                  type="button"
                  className={`segmented-btn${scaffolding[key] ? ' active' : ''}`}
                  aria-pressed={scaffolding[key]}
                  onClick={() => onToggleScaffolding(key)}
                >
                  {label}
                </button>
              ))}
            </div>

            <Popover
              label="O que mostrar"
              title="Escolher o que aparece nas notas e nos compassos"
              buttonClassName="btn btn-quiet"
              trigger={
                <>
                  <Icon name="eye" />
                  Exibir
                </>
              }
            >
              <div className="menu-list">
                {OVERLAY_TOGGLES.map(({ key, label }) => (
                  <label key={key} className="menu-item">
                    <input
                      type="checkbox"
                      checked={scaffolding[key]}
                      onChange={() => onToggleScaffolding(key)}
                    />
                    {label}
                  </label>
                ))}
              </div>
            </Popover>
          </>
        )}

        <Popover
          label="Tema de cores"
          title="Tema de cores"
          buttonClassName="btn btn-quiet btn-icon"
          trigger={<Icon name="theme" />}
        >
          <div className="menu-list" role="radiogroup" aria-label="Tema de cores">
            {(['light', 'dark'] as const).map((mode) => (
              <React.Fragment key={mode}>
                <span className="menu-heading">{mode === 'light' ? 'Claros' : 'Escuros'}</span>
                {themes
                  .filter((t) => t.mode === mode)
                  .map((t) => (
                    <button
                      key={t.id}
                      type="button"
                      role="radio"
                      aria-checked={t.id === themeId}
                      className={`menu-item${t.id === themeId ? ' active' : ''}`}
                      onClick={() => setThemeId(t.id)}
                    >
                      <span
                        className="theme-swatch"
                        style={{ background: t.ui.bg, borderColor: t.ui.accent }}
                      />
                      {t.name}
                    </button>
                  ))}
              </React.Fragment>
            ))}
          </div>
        </Popover>
      </div>
    </header>
  );
};

const TOAST_MS = 4000;

/** Tells for a few seconds that a file in data/studies/ changed. */
export const ChangeToast: React.FC<{ label: string | null; updatedAt: number }> = ({
  label,
  updatedAt,
}) => {
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    if (!label) return;
    setVisible(true);
    const timer = window.setTimeout(() => setVisible(false), TOAST_MS);
    return () => window.clearTimeout(timer);
  }, [label, updatedAt]);

  return visible && label ? <span className="toast">{label}</span> : null;
};

const UNDO_MS = 10_000;

/** Offers for a while to bring back the study that was just deleted. */
export const UndoToast: React.FC<{
  deleted: DeletedStudy;
  onUndo: () => void;
  onExpire: () => void;
}> = ({ deleted, onUndo, onExpire }) => {
  useEffect(() => {
    const timer = window.setTimeout(onExpire, UNDO_MS);
    return () => window.clearTimeout(timer);
  }, [deleted, onExpire]);

  return (
    <span className="toast has-action">
      Removido: {deleted.relativePath}
      <button type="button" className="btn" onClick={onUndo}>
        <Icon name="undo" />
        Desfazer
      </button>
    </span>
  );
};
