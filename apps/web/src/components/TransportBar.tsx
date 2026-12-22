import React from 'react';
import type {
  EpartDocument,
  RhythmTrainingMode,
  TimeScaleMultiplier,
} from '@epart/core';
import type {
  LoopConfig,
  MixerState,
  PlaybackSnapshot,
  RampConfig,
} from '../audio/AudioEngine';

export interface TransportBarProps {
  document: EpartDocument | null;
  snapshot: PlaybackSnapshot;
  bpm: number;
  onBpmChange: (bpm: number) => void;
  timeScale: TimeScaleMultiplier;
  onTimeScaleChange: (scale: TimeScaleMultiplier) => void;
  countIn: boolean;
  onCountInChange: (enabled: boolean) => void;
  rhythmMode: RhythmTrainingMode;
  onRhythmModeChange: (mode: RhythmTrainingMode) => void;
  loop: LoopConfig;
  onLoopChange: (loop: LoopConfig) => void;
  ramp: RampConfig;
  onRampChange: (ramp: RampConfig) => void;
  mixer: MixerState;
  onMixerChange: (mixer: MixerState) => void;
  onPlay: () => void;
  onPlayDirect: () => void;
  onPause: () => void;
  onStop: () => void;
}

const COMP_LABEL: Record<string, string> = {
  rhodes: 'Rhodes',
  acoustic_guitar: 'Violão',
  none: 'Harmonia',
};

const TIME_SCALE_OPTIONS: Array<{ value: TimeScaleMultiplier; label: string; title: string }> = [
  {
    value: 0.5,
    label: '½×',
    title: 'Metade do tempo (Half-Time — semicolcheia vira colcheia, atalho H)',
  },
  {
    value: 1,
    label: '1×',
    title: 'Tempo original (100%)',
  },
  {
    value: 2,
    label: '2×',
    title: 'Dobro do tempo (Double-Time — colcheia vira semicolcheia, atalho D)',
  },
];

export const TransportBar: React.FC<TransportBarProps> = ({
  document,
  snapshot,
  bpm,
  onBpmChange,
  timeScale,
  onTimeScaleChange,
  countIn,
  onCountInChange,
  rhythmMode,
  onRhythmModeChange,
  loop,
  onLoopChange,
  ramp,
  onRampChange,
  mixer,
  onMixerChange,
  onPlay,
  onPlayDirect,
  onPause,
  onStop,
}) => {
  const disabled = !document;
  const defaultBpm = document?.tempo.default ?? 80;
  const minBpm = Math.max(30, Math.round(defaultBpm * 0.4));
  const maxBpm = Math.min(260, Math.max(document?.tempo.max ?? 160, Math.round(defaultBpm * 1.5)));
  const pct = Math.round((bpm / defaultBpm) * 100);
  const effectiveBpm = Math.round(bpm * timeScale);
  const measureCount = document?.measures.length ?? 1;
  const leadName = document?.instrumentProfile.family === 'bass' ? 'Baixo' : (document?.instrumentProfile.label ?? 'Instrumento');
  const compName = document ? COMP_LABEL[document.backing.comp] ?? 'Harmonia' : 'Harmonia';

  const isPlaying = snapshot.status === 'playing';

  return (
    <footer className="transport-bar" aria-label="Controles de transporte e mixer">
      {/* Playback Transport */}
      <div className="transport-section">
        <button
          type="button"
          className="btn btn-primary"
          disabled={disabled}
          onClick={isPlaying ? onPause : onPlay}
          title={
            isPlaying
              ? 'Pausar (Barra de Espaço)'
              : countIn && snapshot.status !== 'paused'
                ? 'Tocar com contagem inicial (Barra de Espaço)'
                : 'Tocar direto (Barra de Espaço)'
          }
        >
          {isPlaying ? '⏸ Pausar' : '▶ Tocar'}
        </button>

        {!isPlaying && snapshot.status !== 'paused' && countIn && (
          <button
            type="button"
            className="btn btn-sm"
            disabled={disabled}
            onClick={onPlayDirect}
            title="Dar play imediatamente pulando o count-in desta vez"
          >
            ▶ Direto
          </button>
        )}

        <button
          type="button"
          className="btn"
          disabled={disabled || snapshot.status === 'stopped'}
          onClick={onStop}
          title="Parar e voltar ao início (Atalho R)"
        >
          ⏹ Parar
        </button>

        <label
          className={`transport-countin-toggle${countIn ? ' is-on' : ''}`}
          title="Ligar ou desligar a contagem inicial (1-2-3-4) ao dar Play (Atalho C)"
        >
          <input
            type="checkbox"
            checked={countIn}
            disabled={disabled}
            onChange={(e) => onCountInChange(e.target.checked)}
          />
          <span>Count-in</span>
        </label>

        {snapshot.isCountingIn && (
          <span className="countin-badge" aria-live="polite">
            Contagem: {snapshot.countInBeat} / {document?.time.numerator ?? 4}
          </span>
        )}

        {!snapshot.isCountingIn && isPlaying && (
          <span className="meta-chip">
            C.{snapshot.currentMeasureIndex + 1}/{measureCount}
            {loop.enabled && snapshot.loopIteration > 1
              ? ` · Volta ${snapshot.loopIteration}`
              : ''}
          </span>
        )}
      </div>

      <div className="transport-divider" />

      {/* BPM, Half/Double Time & Ramp Controls */}
      <div className="transport-section">
        <div className="control-block">
          <div className="control-label">
            <span>
              BPM ({pct}%)
              {timeScale !== 1 ? ` · ef. ${effectiveBpm}` : ''}
            </span>
            {bpm !== defaultBpm && (
              <button
                type="button"
                className="btn btn-sm"
                style={{ padding: '1px 5px', fontSize: 10 }}
                onClick={() => onBpmChange(defaultBpm)}
                title={`Voltar para ${defaultBpm} BPM`}
              >
                {defaultBpm}
              </button>
            )}
          </div>
          <div className="bpm-row">
            <input
              type="range"
              className="range-slider"
              min={minBpm}
              max={maxBpm}
              value={Math.min(maxBpm, Math.max(minBpm, bpm))}
              disabled={disabled}
              onChange={(e) => onBpmChange(Number(e.target.value))}
              style={{ width: 92 }}
              aria-label="Controle de BPM"
            />
            <input
              type="number"
              className="bpm-input"
              min={25}
              max={280}
              value={bpm}
              disabled={disabled}
              onChange={(e) => {
                const v = Number(e.target.value);
                if (Number.isFinite(v) && v >= 25 && v <= 280) {
                  onBpmChange(v);
                }
              }}
              aria-label="Valor de BPM"
            />
          </div>
        </div>

        {/* Half-Time / Normal / Double-Time */}
        <div className="control-block">
          <span className="control-label">Subdivisão</span>
          <div className="segmented-control compact-segmented" role="group" aria-label="Divisão de tempo">
            {TIME_SCALE_OPTIONS.map((opt) => (
              <button
                key={opt.value}
                type="button"
                disabled={disabled}
                className={`segmented-btn compact-segmented-btn${
                  timeScale === opt.value ? ' active' : ''
                }`}
                onClick={() => onTimeScaleChange(opt.value)}
                title={opt.title}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        {/* BPM Ramp */}
        <div className="control-block">
          <span className="control-label">Rampa</span>
          <div className="bpm-row">
            <button
              type="button"
              className={`btn btn-sm${ramp.enabled ? ' btn-active' : ''}`}
              disabled={disabled}
              onClick={() => onRampChange({ ...ramp, enabled: !ramp.enabled })}
              title="Incrementa o BPM automaticamente a cada volta do loop"
            >
              {ramp.enabled ? 'ON' : 'Rampa'}
            </button>
            {ramp.enabled && (
              <>
                <span style={{ fontSize: 11 }}>+</span>
                <input
                  type="number"
                  className="bpm-input"
                  style={{ width: 42 }}
                  min={1}
                  max={30}
                  value={ramp.stepBpm}
                  onChange={(e) =>
                    onRampChange({
                      ...ramp,
                      stepBpm: Math.max(1, Number(e.target.value) || 1),
                    })
                  }
                  title="Incremento por volta"
                  aria-label="Incremento de BPM por volta"
                />
                <span style={{ fontSize: 11 }}>→</span>
                <input
                  type="number"
                  className="bpm-input"
                  style={{ width: 50 }}
                  min={40}
                  max={260}
                  value={ramp.targetBpm}
                  onChange={(e) =>
                    onRampChange({
                      ...ramp,
                      targetBpm: Math.max(40, Number(e.target.value) || defaultBpm),
                    })
                  }
                  title="BPM alvo"
                  aria-label="BPM alvo da rampa"
                />
              </>
            )}
          </div>
        </div>
      </div>

      <div className="transport-divider" />

      {/* Rhythm Training & Loop Controls */}
      <div className="transport-section">
        <select
          className="compact-select"
          disabled={disabled}
          value={rhythmMode}
          onChange={(e) => onRhythmModeChange(e.target.value as RhythmTrainingMode)}
          title="Modo de treino de tempo: Bateria Normal, Clique nos tempos 2 e 4, ou Gap Click (1 compasso mudo a cada 4)"
          aria-label="Modo de treino de tempo"
        >
          <option value="normal">Ritmo: Normal</option>
          <option value="backbeat_2_4">Clique: 2 e 4</option>
          <option value="gap_click">Gap Click (3+1)</option>
        </select>

        <button
          type="button"
          className={`btn btn-sm${loop.enabled ? ' btn-active' : ''}`}
          disabled={disabled}
          onClick={() => onLoopChange({ ...loop, enabled: !loop.enabled })}
          title="Repetir compassos em loop (Atalho L)"
        >
          🔁 Loop
        </button>

        {loop.enabled && document && (
          <div className="bpm-row">
            <select
              className="compact-select"
              value={loop.startMeasure}
              onChange={(e) => {
                const start = Number(e.target.value);
                onLoopChange({
                  ...loop,
                  startMeasure: start,
                  endMeasure: Math.max(start, loop.endMeasure),
                });
              }}
              aria-label="Compasso inicial do loop"
            >
              {document.measures.map((m) => (
                <option key={m.index} value={m.index}>
                  C.{m.number}
                </option>
              ))}
            </select>
            <span style={{ fontSize: 11 }}>→</span>
            <select
              className="compact-select"
              value={loop.endMeasure}
              onChange={(e) => {
                const end = Number(e.target.value);
                onLoopChange({
                  ...loop,
                  startMeasure: Math.min(loop.startMeasure, end),
                  endMeasure: end,
                });
              }}
              aria-label="Compasso final do loop"
            >
              {document.measures.map((m) => (
                <option key={m.index} value={m.index}>
                  C.{m.number}
                </option>
              ))}
            </select>
          </div>
        )}
      </div>

      <div className="transport-divider" />

      {/* Quick 3-Channel Mixer */}
      <div className="transport-section">
        <div className="mixer-group">
          <div className="mixer-channel">
            <span className="mixer-channel-name">{leadName}</span>
            <input
              type="range"
              className="mixer-slider"
              min={0}
              max={100}
              value={Math.round(mixer.bass * 100)}
              onChange={(e) =>
                onMixerChange({
                  ...mixer,
                  bass: Number(e.target.value) / 100,
                  muteBass: false,
                })
              }
              aria-label={`Volume: ${leadName}`}
            />
            <button
              type="button"
              className={`btn btn-sm${mixer.muteBass ? ' btn-muted' : ''}`}
              onClick={() => onMixerChange({ ...mixer, muteBass: !mixer.muteBass })}
              title={`Mutar / Desmutar ${leadName} (Atalho M)`}
            >
              {mixer.muteBass ? 'Mudo' : 'M'}
            </button>
          </div>

          <div className="mixer-channel">
            <span className="mixer-channel-name">{compName}</span>
            <input
              type="range"
              className="mixer-slider"
              min={0}
              max={100}
              value={Math.round(mixer.comp * 100)}
              disabled={document?.backing.comp === 'none'}
              onChange={(e) =>
                onMixerChange({
                  ...mixer,
                  comp: Number(e.target.value) / 100,
                  muteComp: false,
                })
              }
              aria-label="Volume da Harmonia"
            />
            <button
              type="button"
              className={`btn btn-sm${mixer.muteComp ? ' btn-muted' : ''}`}
              disabled={document?.backing.comp === 'none'}
              onClick={() => onMixerChange({ ...mixer, muteComp: !mixer.muteComp })}
              title="Mutar / Desmutar Harmonia"
            >
              {mixer.muteComp ? 'Mudo' : 'M'}
            </button>
          </div>

          <div className="mixer-channel">
            <span className="mixer-channel-name">Ritmo</span>
            <input
              type="range"
              className="mixer-slider"
              min={0}
              max={100}
              value={Math.round(mixer.drums * 100)}
              onChange={(e) =>
                onMixerChange({
                  ...mixer,
                  drums: Number(e.target.value) / 100,
                  muteDrums: false,
                })
              }
              aria-label="Volume do Ritmo"
            />
            <button
              type="button"
              className={`btn btn-sm${mixer.muteDrums ? ' btn-muted' : ''}`}
              onClick={() => onMixerChange({ ...mixer, muteDrums: !mixer.muteDrums })}
              title="Mutar / Desmutar Ritmo"
            >
              {mixer.muteDrums ? 'Mudo' : 'M'}
            </button>
          </div>
        </div>

        <span
          className="shortcuts-hint"
          title="Atalhos de teclado: Espaço (Play/Pause) · R (Parar) · H (½×) · D (2×) · C (Count-in) · L (Loop) · M (Mutar Instrumento) · [ / ] (-5 / +5 BPM)"
        >
          ⌨ Atalhos
        </span>

        <span className="soundfont-status" title="Estado dos timbres de áudio">
          {snapshot.soundfontStatus === 'ready'
            ? 'SF + DrumSynth'
            : snapshot.soundfontStatus === 'loading'
              ? 'SF…'
              : snapshot.soundfontStatus === 'fallback'
                ? 'Synth'
                : 'Audio'}
        </span>
      </div>
    </footer>
  );
};
