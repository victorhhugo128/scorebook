import React, { useState } from 'react';
import {
  buildPresetProgression,
  MUSICAL_KEYS,
  PROGRESSION_PRESETS,
  type BackingStyle,
  type CompInstrument,
  type InstrumentId,
  type MusicalKey,
  type ProgressionPresetId,
  type ValidationResult,
} from '@epart/core';

export interface BackingBuilderState {
  instrument: InstrumentId;
  key: MusicalKey;
  presetId: ProgressionPresetId | 'custom';
  progressionText: string;
  style: BackingStyle;
  comp: CompInstrument;
  tempo: number;
  time: string;
  title: string;
}

export interface BackingBuilderProps {
  state: BackingBuilderState;
  onChange: (next: BackingBuilderState) => void;
  generatedYaml: string;
  validation: ValidationResult;
  invalidChords: string[];
  onSavedToStudies?: (savedId: string, filename: string) => void;
}

export function createInitialBackingBuilderState(): BackingBuilderState {
  const defaultPreset = PROGRESSION_PRESETS[0];
  const key: MusicalKey = 'G';
  return {
    instrument: 'bass_5_beadg',
    key,
    presetId: defaultPreset.id,
    progressionText: buildPresetProgression(defaultPreset.id, key),
    style: defaultPreset.defaultStyle,
    comp: defaultPreset.defaultComp,
    tempo: defaultPreset.defaultTempo,
    time: defaultPreset.time,
    title: `${defaultPreset.name} em ${key}`,
  };
}

const STYLE_OPTIONS: Array<{ value: BackingStyle; label: string }> = [
  { value: 'pop_rock', label: 'Pop / Rock' },
  { value: 'bossa', label: 'Bossa Nova' },
  { value: 'funk', label: 'Funk' },
  { value: 'jazz_swing', label: 'Jazz Swing' },
  { value: 'ballad', label: 'Ballad' },
  { value: 'metronome_only', label: 'Apenas Metrônomo' },
];

const COMP_OPTIONS: Array<{ value: CompInstrument; label: string }> = [
  { value: 'rhodes', label: 'Rhodes' },
  { value: 'acoustic_guitar', label: 'Violão' },
  { value: 'none', label: 'Sem harmonia' },
];

const TIME_OPTIONS = ['4/4', '3/4', '6/8'] as const;

export const BackingBuilder: React.FC<BackingBuilderProps> = ({
  state,
  onChange,
  generatedYaml,
  validation,
  invalidChords,
  onSavedToStudies,
}) => {
  const [copyFeedback, setCopyFeedback] = useState<string | null>(null);
  const [saveState, setSaveState] = useState<{
    status: 'idle' | 'saving' | 'saved' | 'error';
    message?: string;
  }>({ status: 'idle' });
  const [showYamlPreview, setShowYamlPreview] = useState(false);

  const isMinorPreset =
    state.presetId === 'minor_natural' || state.presetId === 'ii_v_i_minor';

  const handleSelectPreset = (presetId: ProgressionPresetId) => {
    const preset = PROGRESSION_PRESETS.find((p) => p.id === presetId);
    if (!preset) return;
    const isMinor = presetId === 'minor_natural' || presetId === 'ii_v_i_minor';
    const keyLabel = isMinor ? `${state.key}m` : state.key;
    onChange({
      ...state,
      presetId,
      progressionText: buildPresetProgression(presetId, state.key),
      style: preset.defaultStyle,
      comp: preset.defaultComp,
      tempo: preset.defaultTempo,
      time: preset.time,
      title: `${preset.name} em ${keyLabel}`,
    });
  };

  const handleSelectKey = (nextKey: MusicalKey) => {
    if (state.presetId !== 'custom') {
      const preset = PROGRESSION_PRESETS.find((p) => p.id === state.presetId);
      const isMinor =
        state.presetId === 'minor_natural' || state.presetId === 'ii_v_i_minor';
      const keyLabel = isMinor ? `${nextKey}m` : nextKey;
      onChange({
        ...state,
        key: nextKey,
        progressionText: buildPresetProgression(state.presetId, nextKey),
        title: preset ? `${preset.name} em ${keyLabel}` : state.title,
      });
    } else {
      onChange({
        ...state,
        key: nextKey,
      });
    }
  };

  const handleCopyYaml = async () => {
    try {
      await navigator.clipboard.writeText(generatedYaml);
      setCopyFeedback('Copiado!');
      window.setTimeout(() => setCopyFeedback(null), 2200);
    } catch {
      // Fallback textarea copy
      try {
        const ta = document.createElement('textarea');
        ta.value = generatedYaml;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        document.body.removeChild(ta);
        setCopyFeedback('Copiado!');
        window.setTimeout(() => setCopyFeedback(null), 2200);
      } catch {
        setCopyFeedback('Erro ao copiar');
        window.setTimeout(() => setCopyFeedback(null), 2200);
      }
    }
  };

  const handleSaveToStudies = async () => {
    if (!validation.valid) return;
    setSaveState({ status: 'saving' });
    try {
      const res = await fetch('/api/studies', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: state.title || `backing-${state.key.toLowerCase()}`,
          yaml: generatedYaml,
        }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        id?: string;
        filename?: string;
        error?: string;
      };
      if (!res.ok || !data.ok || !data.id || !data.filename) {
        setSaveState({
          status: 'error',
          message: data.error ?? 'Não foi possível salvar em studies/.',
        });
        return;
      }
      setSaveState({
        status: 'saved',
        message: `Salvo em studies/${data.filename}`,
      });
      onSavedToStudies?.(data.id, data.filename);
      window.setTimeout(() => {
        setSaveState((curr) => (curr.status === 'saved' ? { status: 'idle' } : curr));
      }, 4000);
    } catch {
      setSaveState({
        status: 'error',
        message: 'Endpoint local indisponível (disponível no servidor Vite dev).',
      });
    }
  };

  const measureCount = validation.document?.measures.length ?? 0;

  return (
    <section className="panel-card backing-builder-card" aria-label="Gerador de Progressões">
      <div className="panel-card-header">
        <div className="panel-card-title">
          <span>Gerador de Progressões · Play-Along Interativo</span>
          <span className="meta-chip">
            {measureCount} {measureCount === 1 ? 'compasso' : 'compassos'}
          </span>
          {state.presetId === 'custom' && (
            <span className="badge badge-backing">Cifra livre</span>
          )}
        </div>

        <div className="panel-controls">
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => setShowYamlPreview((v) => !v)}
          >
            {showYamlPreview ? 'Ocultar YAML' : 'Ver YAML'}
          </button>
          <button
            type="button"
            className="btn btn-sm"
            disabled={!validation.valid}
            onClick={() => void handleCopyYaml()}
            title="Copiar arquivo .epart.yaml gerado para a área de transferência"
          >
            {copyFeedback ?? 'Copiar .epart.yaml'}
          </button>
          {import.meta.env.DEV && (
            <button
              type="button"
              className="btn btn-sm btn-primary"
              disabled={!validation.valid || saveState.status === 'saving'}
              onClick={() => void handleSaveToStudies()}
              title="Salvar progressão diretamente na pasta studies/"
            >
              {saveState.status === 'saving' ? 'Salvando…' : 'Salvar em studies/'}
            </button>
          )}
        </div>
      </div>

      <div className="backing-builder-body">
        {saveState.message && (
          <div
            className={`builder-status-banner ${
              saveState.status === 'error' ? 'is-error' : 'is-success'
            }`}
          >
            {saveState.message}
          </div>
        )}

        {/* Row 1: Instrument, Style, Comp, Time, Title */}
        <div className="builder-controls-grid">
          <div className="builder-field">
            <span className="builder-label">Instrumento</span>
            <div className="segmented-control" role="group" aria-label="Instrumento">
              <button
                type="button"
                className={`segmented-btn${
                  state.instrument === 'bass_5_beadg' ? ' active' : ''
                }`}
                onClick={() => onChange({ ...state, instrument: 'bass_5_beadg' })}
              >
                5 Cordas (BEADG)
              </button>
              <button
                type="button"
                className={`segmented-btn${
                  state.instrument === 'bass_4_eadg' ? ' active' : ''
                }`}
                onClick={() => onChange({ ...state, instrument: 'bass_4_eadg' })}
              >
                4 Cordas (EADG)
              </button>
            </div>
          </div>

          <div className="builder-field">
            <label className="builder-label" htmlFor="builder-style">
              Estilo
            </label>
            <select
              id="builder-style"
              className="builder-select"
              value={state.style}
              onChange={(e) => {
                const nextStyle = e.target.value as BackingStyle;
                onChange({
                  ...state,
                  style: nextStyle,
                  comp: nextStyle === 'metronome_only' ? 'none' : state.comp === 'none' ? 'rhodes' : state.comp,
                });
              }}
            >
              {STYLE_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>

          <div className="builder-field">
            <label className="builder-label" htmlFor="builder-comp">
              Cama Harmônica
            </label>
            <select
              id="builder-comp"
              className="builder-select"
              value={state.comp}
              onChange={(e) =>
                onChange({ ...state, comp: e.target.value as CompInstrument })
              }
            >
              {COMP_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>

          <div className="builder-field builder-field-compact">
            <label className="builder-label" htmlFor="builder-time">
              Compasso
            </label>
            <select
              id="builder-time"
              className="builder-select"
              value={state.time}
              onChange={(e) => onChange({ ...state, time: e.target.value })}
            >
              {TIME_OPTIONS.map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </select>
          </div>

          <div className="builder-field builder-field-wide">
            <label className="builder-label" htmlFor="builder-title">
              Título
            </label>
            <input
              id="builder-title"
              type="text"
              className="builder-input"
              value={state.title}
              onChange={(e) => onChange({ ...state, title: e.target.value })}
              placeholder="Nome da progressão..."
            />
          </div>
        </div>

        {/* Row 2: Key Selector */}
        <div className="builder-field">
          <span className="builder-label">
            Tom ({isMinorPreset ? `${state.key} menor` : `${state.key} maior`})
          </span>
          <div className="key-selector-grid" role="group" aria-label="Selecionar tonalidade">
            {MUSICAL_KEYS.map((k) => (
              <button
                key={k}
                type="button"
                className={`key-pill${state.key === k ? ' active' : ''}`}
                onClick={() => handleSelectKey(k)}
              >
                {k}
              </button>
            ))}
          </div>
        </div>

        {/* Row 3: Progression Presets */}
        <div className="builder-field">
          <span className="builder-label">Presets Prontos</span>
          <div className="preset-grid">
            {PROGRESSION_PRESETS.map((preset) => {
              const active = state.presetId === preset.id;
              return (
                <button
                  key={preset.id}
                  type="button"
                  className={`preset-chip${active ? ' active' : ''}`}
                  onClick={() => handleSelectPreset(preset.id)}
                  title={preset.description}
                >
                  <span className="preset-chip-name">{preset.name}</span>
                  <span className="preset-chip-desc">{preset.description}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Row 4: Free Chord Chart Input */}
        <div className="builder-field">
          <div className="builder-label-row">
            <label className="builder-label" htmlFor="builder-chords">
              Progressão de Cifras (edite livremente ou cole sua cifra)
            </label>
            <span className="builder-hint">
              Use <code>|</code> para separar compassos, <code>Dm7(2) G7(2)</code> para dividir tempos e <code>%</code> para repetir
            </span>
          </div>
          <textarea
            id="builder-chords"
            className="builder-textarea"
            rows={2}
            value={state.progressionText}
            onChange={(e) =>
              onChange({
                ...state,
                presetId: 'custom',
                progressionText: e.target.value,
              })
            }
            placeholder="| Dm7 | G7 | Cmaj7 | A7 |"
            spellCheck={false}
          />
          {invalidChords.length > 0 && (
            <div className="builder-inline-error">
              Cifra(s) não reconhecida(s):{' '}
              <code>{invalidChords.join(', ')}</code>
            </div>
          )}
        </div>

        {showYamlPreview && (
          <div className="builder-yaml-preview">
            <pre>{generatedYaml}</pre>
          </div>
        )}
      </div>
    </section>
  );
};
