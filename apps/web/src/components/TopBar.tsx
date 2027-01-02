import React, { useEffect, useRef, useState } from 'react';
import type { DeletedStudy } from '../hooks/useStudies';
import { PAGE_NAMES, routeHref, type Route } from '../routes';
import { useTheme } from '../theme';
import { Icon } from './Icon';
import { Popover } from './Popover';

export interface TopBarProps {
  page: Route['page'];
  /** Study the "Praticar" link goes back to. */
  studyId: string | null;
}

export const TopBar: React.FC<TopBarProps> = ({ page, studyId }) => {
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

  /** What to do today, what there is to play, where it is played, and how it is going. */
  const groups: Route[][] = [
    [{ page: 'today' }],
    [{ page: 'library' }, { page: 'repertoire' }],
    [{ page: 'practice', studyId }, { page: 'live-lab' }, { page: 'ear' }],
    [{ page: 'progress' }],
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
        {groups.map((routes) => (
          <div key={routes[0].page} className="nav-group">
            {routes.map((route) => (
              <a
                key={route.page}
                href={routeHref(route)}
                className="nav-link"
                aria-current={route.page === page ? 'page' : undefined}
              >
                {PAGE_NAMES[route.page]}
              </a>
            ))}
          </div>
        ))}
      </nav>

      <div className="topbar-actions">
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
