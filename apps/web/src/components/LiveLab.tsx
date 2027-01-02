import React, { useState } from 'react';
import {
  BACKING_STYLE_LIST,
  INSTRUMENT_LIST,
  getBackingStyleInfo,
  MUSICAL_KEYS,
  PRESET_CATEGORY_LABELS,
  PROGRESSION_PRESETS,
  type BackingStyle,
  type CompInstrument,
  type CompVoicing,
  type GeneratorBarCount,
  type GeneratorComplexity,
  type GeneratorMode,
  type GuideBassMode,
  type InstrumentId,
  type ProgressionPresetCategory,
  type ProgressionPresetInfo,
} from '@epart/core';
import { formatKey } from '../library';
import {
  buildLabDocument,
  cancelQueued,
  changeLabKey,
  changeLabSound,
  labKeyLabel,
  presetProgression,
  submitProgression,
  updateLabSettings,
  writtenProgression,
  type LabEvery,
  type LabEvolution,
  type LabProgression,
  type LabSound,
  type LiveLabState,
} from '../live-lab';
import type { StudyResult } from '../studies-api';
import { POSITION_LABELS } from '../voicing-text';
import { Icon } from './Icon';
import { Popover } from './Popover';

export interface LiveLabProps {
  state: LiveLabState;
  onChange: (next: LiveLabState) => void;
  isPlaying: boolean;
  onGenerate: () => void;
  /** Swaps to the queued progression now, restarting from its first measure. */
  onEnterNow: () => void;
  onTempoChange: (bpm: number) => void;
  guideBassMode: GuideBassMode;
  onGuideBassChange: (mode: GuideBassMode) => void;
  fillsEnabled: boolean;
  onFillsChange: (enabled: boolean) => void;
  /** YAML of what is playing right now. */
  yaml: string;
  /** Saves what is playing; undefined when there is no local server to write files. */
  onSave?: (title: string) => Promise<StudyResult>;
  /** The menu of what is on screen. */
  view: React.ReactNode;
  /** Score and fretboard of the current progression. */
  children: React.ReactNode;
}

const COMP_OPTIONS: Array<{ value: CompInstrument; label: string }> = [
  { value: 'rhodes', label: 'Rhodes' },
  { value: 'acoustic_guitar', label: 'Violão' },
  { value: 'none', label: 'Sem harmonia' },
];

const VOICING_OPTIONS = Object.entries({
  auto: 'Automática (perto do anterior)',
  ...POSITION_LABELS,
}) as ReadonlyArray<[CompVoicing, string]>;

const GUIDE_BASS_OPTIONS: Array<{ value: GuideBassMode; label: string }> = [
  { value: 'off', label: 'Desligado (você toca)' },
  { value: 'roots', label: 'Só Tônicas' },
  { value: 'root_fifth', label: 'Tônica + 5ª' },
  { value: 'arpeggio', label: 'Arpejo Tétrade' },
  { value: 'walking', label: 'Walking Bass' },
];

const TIME_OPTIONS = ['4/4', '3/4', '6/8'] as const;

const PRESET_CATEGORIES = Object.entries(PRESET_CATEGORY_LABELS) as ReadonlyArray<
  [ProgressionPresetCategory, string]
>;

const SOURCE_OPTIONS: ReadonlyArray<['generator' | 'presets', string]> = [
  ['generator', 'Gerador'],
  ['presets', `Prontas (${PROGRESSION_PRESETS.length})`],
];

const MODE_OPTIONS: ReadonlyArray<[GeneratorMode, string]> = [
  ['major', 'Maior'],
  ['minor', 'Menor'],
  ['blues', 'Blues'],
  ['dorian', 'Dórico'],
];

const BAR_OPTIONS: ReadonlyArray<[GeneratorBarCount, string]> = [
  [4, '4 compassos'],
  [8, '8 compassos'],
  [12, '12 compassos'],
  [16, '16 compassos'],
  [24, '24 compassos'],
];

const COMPLEXITY_OPTIONS: ReadonlyArray<[GeneratorComplexity, string]> = [
  ['diatonic', 'Diatônico'],
  ['intermediate', 'Intermediário'],
  ['jazz', 'Jazz'],
];

const EVOLUTION_OPTIONS: ReadonlyArray<[LabEvolution, string]> = [
  ['repeat', 'Repetir'],
  ['new', 'Nova progressão'],
  ['semitone', '+1 semitom'],
  ['fourths', 'Ciclo de 4ªs'],
];

const EVERY_OPTIONS: ReadonlyArray<[LabEvery, string]> = [
  [1, '1 volta'],
  [2, '2 voltas'],
  [4, '4 voltas'],
];

/** A choice that is made once in a while: one line, with what is chosen in sight. */
function Choice<T extends string | number>({
  label,
  options,
  value,
  onSelect,
}: {
  label: string;
  options: ReadonlyArray<[T, string]>;
  value: T;
  onSelect: (value: T) => void;
}) {
  return (
    <label className="lab-choice">
      <span className="builder-label">{label}</span>
      <select
        className="field"
        value={value}
        onChange={(e) => {
          const chosen = options.find(([option]) => String(option) === e.target.value);
          if (chosen) onSelect(chosen[0]);
        }}
      >
        {options.map(([option, text]) => (
          <option key={option} value={option}>
            {text}
          </option>
        ))}
      </select>
    </label>
  );
}

export const LiveLab: React.FC<LiveLabProps> = ({
  state,
  onChange,
  isPlaying,
  onGenerate,
  onEnterNow,
  onTempoChange,
  guideBassMode,
  onGuideBassChange,
  fillsEnabled,
  onFillsChange,
  yaml,
  onSave,
  view,
  children,
}) => {
  // null = the field mirrors the current progression
  const [draft, setDraft] = useState<string | null>(null);
  const [draftError, setDraftError] = useState<string | null>(null);
  const [source, setSource] = useState<'generator' | 'presets'>('generator');
  const [category, setCategory] = useState<ProgressionPresetCategory>('harmonic_fields');
  // null = the name follows the current progression
  const [saveName, setSaveName] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [copyLabel, setCopyLabel] = useState('Copiar YAML');
  const { current, queued, sound } = state;

  const submit = (progression: LabProgression) =>
    onChange(submitProgression(state, progression, isPlaying));

  const setSound = (patch: Partial<LabSound>) =>
    onChange(changeLabSound(state, patch));

  const handleStyle = (style: BackingStyle) => {
    const info = getBackingStyleInfo(style);
    // Never jump the tempo under the player's fingers
    if (isPlaying) {
      setSound({ style, comp: info.defaultComp, time: info.defaultTime });
      return;
    }
    setSound({
      style,
      comp: info.defaultComp,
      time: info.defaultTime,
      tempo: info.defaultTempo,
    });
    onTempoChange(info.defaultTempo);
  };

  const handlePreset = (preset: ProgressionPresetInfo) => {
    submit(presetProgression(preset, state.key, !isPlaying));
    if (!isPlaying) onTempoChange(preset.defaultTempo);
  };

  const handleSave = async () => {
    if (!onSave || saving) return;
    setSaving(true);
    const result = await onSave(saveName?.trim() || current.title);
    setSaving(false);
    // Success is announced by the notice every change in data/studies/ gets
    setSaveError(result.ok ? null : result.error);
    if (result.ok) setSaveName(null);
  };

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(yaml);
      setCopyLabel('Copiado!');
    } catch {
      setCopyLabel('Erro ao copiar');
    }
    window.setTimeout(() => setCopyLabel('Copiar YAML'), 2200);
  };

  const discardDraft = () => {
    setDraft(null);
    setDraftError(null);
  };

  const applyDraft = () => {
    if (draft === null) return;
    const progression = writtenProgression(state, draft.trim());
    const { validation, invalidChords } = buildLabDocument(progression, sound);
    if (invalidChords.length > 0) {
      setDraftError(`Cifra(s) não reconhecida(s): ${invalidChords.join(', ')}`);
      return;
    }
    if (!progression.text || !validation.valid) {
      setDraftError(validation.errors[0]?.message ?? 'Escreva ao menos um acorde.');
      return;
    }
    submit(progression);
    discardDraft();
  };

  const loopsLeft = queued?.auto ? Math.max(1, state.every - state.loopsPlayed) : 1;

  const instrumentLabel = INSTRUMENT_LIST.find((i) => i.id === sound.instrument)?.label;
  const soundSummary = [
    instrumentLabel,
    getBackingStyleInfo(sound.style).label,
    COMP_OPTIONS.find((c) => c.value === sound.comp)?.label,
  ]
    .filter(Boolean)
    .join(' · ');

  return (
    <div className="lab-layout">
      <div className="lab-main">
        <header className="page-header">
          <div className="page-header-text">
            <h1 className="page-title">{current.title}</h1>
            <p className="page-summary">
              {formatKey(labKeyLabel(current))} · {sound.time} · {soundSummary}
            </p>
          </div>
          <div className="page-header-actions">
            {view}
            {onSave && (
              <Popover
                label="Salvar progressão"
                title="Salvar em data/studies/ o que está tocando agora"
                trigger={
                  <>
                    <Icon name="save" />
                    Salvar
                  </>
                }
              >
                {(close) => (
                  <form
                    className="settings-list"
                    onSubmit={(e) => {
                      e.preventDefault();
                      void handleSave().then(close);
                    }}
                  >
                    <label className="settings-stack">
                      Nome do estudo
                      <input
                        type="text"
                        autoFocus
                        className="field"
                        value={saveName ?? current.title}
                        onChange={(e) => setSaveName(e.target.value)}
                      />
                    </label>
                    <button type="submit" className="btn btn-primary" disabled={saving}>
                      {saving ? 'Salvando…' : 'Salvar na biblioteca'}
                    </button>
                  </form>
                )}
              </Popover>
            )}
            {/* Where the panel is under the chart, and its button out of sight */}
            <button
              type="button"
              className="btn is-stacked-only"
              onClick={onGenerate}
              title="Gerar outra progressão (tecla G)"
            >
              <Icon name="refresh" />
              Gerar progressão
            </button>
          </div>
        </header>

        {saveError && (
          <div role="alert" className="status-banner is-error">
            <span>{saveError}</span>
            <button
              type="button"
              className="btn btn-quiet btn-icon"
              title="Fechar"
              onClick={() => setSaveError(null)}
            >
              <Icon name="close" />
            </button>
          </div>
        )}

        {queued && !(queued.auto && state.comparison) && (
          <div className="lab-queue" role="status">
            <div className="lab-queue-text">
              <span className="builder-label">
                A seguir em {formatKey(labKeyLabel(queued.progression))},{' '}
                {loopsLeft === 1 ? 'no fim desta volta' : `em ${loopsLeft} voltas`}
              </span>
              <code>{queued.progression.text}</code>
            </div>
            <div className="generator-actions">
              <button type="button" className="btn" onClick={onEnterNow}>
                Entrar agora
              </button>
              {!queued.auto && (
                <button
                  type="button"
                  className="btn btn-quiet"
                  onClick={() => onChange(cancelQueued(state))}
                >
                  Cancelar
                </button>
              )}
            </div>
          </div>
        )}

        {children}
      </div>

      <aside className="side-panel lab-panel" aria-label="Ajustes do Toque Livre">
        <div className="segmented-control" role="group" aria-label="Origem da progressão">
          {SOURCE_OPTIONS.map(([option, text]) => (
            <button
              key={option}
              type="button"
              aria-pressed={source === option}
              className={`segmented-btn${source === option ? ' active' : ''}`}
              onClick={() => setSource(option)}
            >
              {text}
            </button>
          ))}
        </div>

        <div className="builder-field">
          <span className="builder-label">Tom</span>
          <div className="key-selector-grid" role="group" aria-label="Selecionar tonalidade">
            {MUSICAL_KEYS.map((k) => (
              <button
                key={k}
                type="button"
                aria-pressed={state.key === k}
                className={`key-pill${state.key === k ? ' active' : ''}`}
                onClick={() => {
                  if (k !== state.key) onChange(changeLabKey(state, k, isPlaying));
                }}
              >
                {k}
              </button>
            ))}
          </div>
        </div>

        {source === 'presets' && (
          <Choice
            label="Categoria"
            options={PRESET_CATEGORIES}
            value={category}
            onSelect={setCategory}
          />
        )}

        {source === 'presets' && (
          <div className="preset-grid">
            {PROGRESSION_PRESETS.filter((p) => p.category === category).map((preset) => (
              <button
                key={preset.id}
                type="button"
                className="preset-chip"
                onClick={() => handlePreset(preset)}
              >
                <div className="preset-chip-top">
                  <span className="preset-chip-name">{preset.name}</span>
                  <span className="preset-chip-meta">
                    {preset.bars}c · {preset.time}
                  </span>
                </div>
                <span className="preset-chip-desc">{preset.description}</span>
              </button>
            ))}
          </div>
        )}

        {source === 'generator' && (
          <div className="lab-section">
            <Choice
              label="Harmonia"
              options={MODE_OPTIONS}
              value={state.mode}
              onSelect={(mode) => onChange(updateLabSettings(state, { mode }))}
            />
            <Choice
              label="Tamanho"
              options={BAR_OPTIONS}
              value={state.bars}
              onSelect={(bars) => onChange(updateLabSettings(state, { bars }))}
            />
            <Choice
              label="Complexidade"
              options={COMPLEXITY_OPTIONS}
              value={state.complexity}
              onSelect={(complexity) => onChange(updateLabSettings(state, { complexity }))}
            />
            <button
              type="button"
              className="btn btn-primary lab-generate"
              onClick={onGenerate}
              title="Gerar outra progressão (tecla G)"
            >
              <Icon name="refresh" />
              Gerar progressão
            </button>
          </div>
        )}

        <div className="lab-section is-apart">
          <Choice
            label="No fim do loop"
            options={EVOLUTION_OPTIONS}
            value={state.evolution}
            onSelect={(evolution) => onChange(updateLabSettings(state, { evolution }))}
          />
          {state.evolution !== 'repeat' && (
            <Choice
              label="Mudar a cada"
              options={EVERY_OPTIONS}
              value={state.every}
              onSelect={(every) => onChange(updateLabSettings(state, { every }))}
            />
          )}
        </div>

        <details className="lab-details">
          <summary>
            Som e instrumento
            <small>{soundSummary}</small>
          </summary>
          <div className="lab-sound-grid">
          <div className="builder-field">
            <label className="builder-label" htmlFor="lab-instrument">
              Instrumento
            </label>
            <select
              id="lab-instrument"
              className="field"
              value={sound.instrument}
              onChange={(e) => setSound({ instrument: e.target.value as InstrumentId })}
            >
              {INSTRUMENT_LIST.map(({ id, label }) => (
                <option key={id} value={id}>
                  {label}
                </option>
              ))}
            </select>
          </div>
          <div className="builder-field">
            <label className="builder-label" htmlFor="lab-style">
              Estilo &amp; Batida
            </label>
            <select
              id="lab-style"
              className="field"
              value={sound.style}
              onChange={(e) => handleStyle(e.target.value as BackingStyle)}
            >
              {BACKING_STYLE_LIST.map((opt) => (
                <option key={opt.id} value={opt.id}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>
          <div className="builder-field">
            <label className="builder-label" htmlFor="lab-comp">
              Cama Harmônica
            </label>
            <select
              id="lab-comp"
              className="field"
              value={sound.comp}
              onChange={(e) => setSound({ comp: e.target.value as CompInstrument })}
            >
              {COMP_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>
          <div className="builder-field">
            <label className="builder-label" htmlFor="lab-voicing">
              Posição dos acordes
            </label>
            <select
              id="lab-voicing"
              className="field"
              value={sound.voicing}
              disabled={sound.comp === 'none'}
              onChange={(e) => setSound({ voicing: e.target.value as CompVoicing })}
            >
              {VOICING_OPTIONS.map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </div>
          <div className="builder-field">
            <label className="builder-label" htmlFor="lab-time">
              Compasso
            </label>
            <select
              id="lab-time"
              className="field"
              value={sound.time}
              onChange={(e) => setSound({ time: e.target.value })}
            >
              {TIME_OPTIONS.map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </select>
          </div>
          <div className="builder-field">
            <label className="builder-label" htmlFor="lab-guide-bass">
              {sound.instrument.startsWith('bass') ? 'Baixo-Guia' : 'Linha-Guia'}
            </label>
            <select
              id="lab-guide-bass"
              className="field"
              value={guideBassMode}
              onChange={(e) => onGuideBassChange(e.target.value as GuideBassMode)}
            >
              {GUIDE_BASS_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>
          <div className="builder-field">
            <span className="builder-label">Bateria</span>
            <label className="settings-inline">
              <input
                type="checkbox"
                role="switch"
                checked={fillsEnabled}
                onChange={(e) => onFillsChange(e.target.checked)}
              />
              Fazer viradas
            </label>
          </div>
          </div>
          {sound.voicing !== 'auto' && sound.comp !== 'none' && (
            <p className="lab-note">
              A posição é a da cama. Com o baixo na tônica, o conjunto ainda soa na fundamental:
              para ouvir a inversão, silencie o baixo ou escreva a cifra com ele, como C/E.
            </p>
          )}
        </details>

        <details className="lab-details">
          <summary>
            Editar cifras
            <small className="lab-details-value">{current.text}</small>
          </summary>
          <textarea
            aria-label="Cifras"
            className="field is-code"
            rows={Math.min(6, Math.max(2, (draft ?? current.text).split('\n').length))}
            value={draft ?? current.text}
            onChange={(e) => {
              setDraft(e.target.value);
              setDraftError(null);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
                e.preventDefault();
                applyDraft();
              }
            }}
            placeholder="| Dm7 | G7 | Cmaj7 | A7 |"
            spellCheck={false}
          />
          {draftError && (
            <div className="inline-error" role="alert">
              {draftError}
            </div>
          )}
          {draft !== null && (
            <div className="generator-actions">
              <button
                type="button"
                className="btn btn-primary"
                onClick={applyDraft}
                title="Aplicar (Ctrl+Enter)"
              >
                {isPlaying ? 'Tocar na próxima volta' : 'Aplicar'}
              </button>
              <button type="button" className="btn btn-quiet" onClick={discardDraft}>
                Descartar
              </button>
            </div>
          )}
        </details>

        {state.history.length > 0 && (
          <details className="lab-details">
            <summary>Tocadas nesta sessão ({state.history.length})</summary>
            <div className="preset-grid">
              {state.history.map((h) => (
                <button
                  key={h.text}
                  type="button"
                  className="preset-chip"
                  onClick={() => submit(h)}
                  title="Tocar de novo"
                >
                  <span className="preset-chip-name">{h.title}</span>
                  <span className="preset-chip-desc">{h.text}</span>
                </button>
              ))}
            </div>
          </details>
        )}

        <details className="lab-details">
          <summary>YAML</summary>
          <button type="button" className="btn" onClick={() => void handleCopy()}>
            {copyLabel}
          </button>
          <pre className="yaml-preview">{yaml}</pre>
        </details>
      </aside>
    </div>
  );
};
