import React from 'react';
import { useTheme, type ThemeId } from '../theme';
import type { ScaffoldingSettings } from '../types/studies';

export interface TopBarProps {
  scaffolding: ScaffoldingSettings;
  onToggleScaffolding: (key: keyof ScaffoldingSettings) => void;
  lastChangeLabel: string | null;
  sidebarOpen: boolean;
  onToggleSidebar: () => void;
  liveLabActive: boolean;
  onToggleLiveLab: () => void;
}

const PANEL_TOGGLES: Array<{ key: keyof ScaffoldingSettings; label: string }> = [
  { key: 'showScore', label: 'Partitura' },
  { key: 'showTab', label: 'Tablatura' },
  { key: 'showFretboard', label: 'Braço' },
];

const OVERLAY_TOGGLES: Array<{ key: keyof ScaffoldingSettings; label: string }> = [
  { key: 'showNoteNames', label: 'Nomes' },
  { key: 'showDegrees', label: 'Graus' },
  { key: 'showFingering', label: 'Dedilhado' },
  { key: 'showChordsAndTips', label: 'Cifras/Dicas' },
  { key: 'showHarmonicFunction', label: 'Funções' },
];

export const TopBar: React.FC<TopBarProps> = ({
  scaffolding,
  onToggleScaffolding,
  lastChangeLabel,
  sidebarOpen,
  onToggleSidebar,
  liveLabActive,
  onToggleLiveLab,
}) => {
  const { themeId, setThemeId, themes } = useTheme();

  return (
    <header className="topbar">
      <div className="topbar-brand">
        <button
          type="button"
          className="btn btn-sm"
          onClick={onToggleSidebar}
          title={sidebarOpen ? 'Recolher biblioteca' : 'Abrir biblioteca'}
        >
          {sidebarOpen ? '☰' : '☰ Biblioteca'}
        </button>
        <div className="brand-mark">e♭</div>
        <div>
          <div className="brand-title">e-partitura</div>
          <div className="brand-subtitle">Estúdio de Prática Musical</div>
        </div>
      </div>

      {/* Instant Scaffolding Bar */}
      <nav className="scaffolding-bar" aria-label="Camadas didáticas">
        <div className="scaffolding-group">
          {PANEL_TOGGLES.map(({ key, label }) => {
            const active = scaffolding[key];
            return (
              <button
                key={key}
                type="button"
                className={`toggle-pill${active ? ' active' : ''}`}
                aria-pressed={active}
                onClick={() => onToggleScaffolding(key)}
              >
                <span className="toggle-dot" />
                {label}
              </button>
            );
          })}
        </div>

        <div className="scaffolding-group">
          {OVERLAY_TOGGLES.map(({ key, label }) => {
            const active = scaffolding[key];
            return (
              <button
                key={key}
                type="button"
                className={`toggle-pill${active ? ' active' : ''}`}
                aria-pressed={active}
                onClick={() => onToggleScaffolding(key)}
              >
                <span className="toggle-dot" />
                {label}
              </button>
            );
          })}
        </div>
      </nav>

      {/* Hot-reload indicator, Toque Livre toggle & Theme selector */}
      <div className="topbar-actions">
        <button
          type="button"
          className={`btn btn-sm${liveLabActive ? ' btn-primary' : ''}`}
          onClick={onToggleLiveLab}
          title="Laboratório ao vivo: gere progressões, toque na hora e salve só se quiser"
        >
          {liveLabActive ? '← Voltar aos Estudos' : 'Toque Livre'}
        </button>

        <span className="live-indicator" title="Pasta studies/ observada em tempo real">
          <span className="live-dot" />
          {lastChangeLabel ?? 'Hot-reload'}
        </span>

        <select
          className="theme-select"
          value={themeId}
          onChange={(e) => setThemeId(e.target.value as ThemeId)}
          aria-label="Selecionar tema de cores"
        >
          <optgroup label="Temas Escuros">
            {themes
              .filter((t) => t.mode === 'dark')
              .map((t) => (
                <option key={t.id} value={t.id}>
                  Tema: {t.name}
                </option>
              ))}
          </optgroup>
          <optgroup label="Temas Claros">
            {themes
              .filter((t) => t.mode === 'light')
              .map((t) => (
                <option key={t.id} value={t.id}>
                  Tema: {t.name}
                </option>
              ))}
          </optgroup>
        </select>
      </div>
    </header>
  );
};
