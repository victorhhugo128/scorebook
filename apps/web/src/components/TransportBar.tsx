import React from 'react';
import type { EpartDocument } from '@epart/core';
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
  countIn: boolean;
  onCountInChange: (enabled: boolean) => void;
  loop: LoopConfig;
  onLoopChange: (loop: LoopConfig) => void;
  ramp: RampConfig;
  onRampChange: (ramp: RampConfig) => void;
  mixer: MixerState;
  onMixerChange: (mixer: MixerState) => void;
  onPlay: () => void;
  onPause: () => void;
  onStop: () => void;
}

const COMP_LABEL: Record<string, string> = {
  rhodes: 'Rhodes',
  acoustic_guitar: 'Violão',
  none: 'Harmonia',
};

export const TransportBar: React.FC<TransportBarProps> = ({
  document,
  snapshot,
  bpm,
  onBpmChange,
  countIn,
  onCountInChange,
  loop,
  onLoopChange,
  ramp,
  onRampChange,
  mixer,
  onMixerChange,
  onPlay,
  onPause,
  onStop,
}) => {
  const disabled = !document;
  const defaultBpm = document?.tempo.default ?? 80;
  const minBpm = Math.max(30, Math.round(defaultBpm * 0.4));
  const maxBpm = Math.min(260, Math.max(document?.tempo.max ?? 160, Math.round(defaultBpm * 1.5)));
  const pct = Math.round((bpm / defaultBpm) * 100);
  const measureCount = document?.measures.length ?? 1;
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
          title="Play / Pause (Barra de Espaço)"
        >
          {isPlaying ? '⏸ Pausar' : '▶ Tocar'}
        </button>
        <button
          type="button"
          className="btn"
          disabled={disabled || snapshot.status === 'stopped'}
          onClick={onStop}
          title="Parar e voltar ao início"
        >
          ⏹ Parar
        </button>

        {snapshot.isCountingIn && (
          <span className="countin-badge" aria-live="polite">
            Contagem: {snapshot.countInBeat} / {document?.time.numerator ?? 4}
          </span>
        )}

        {!snapshot.isCountingIn && isPlaying && (
          <span className="meta-chip">
            C.{snapshot.currentMeasureIndex + 1}/{measureCount}
            {loop.enabled && snapshot.loopIteration > 1 ? ` · Volta ${snapshot.loopIteration}` : ''}
          </span>
        )}
      </div>

      <div className="transport-divider" />

      {/* BPM & Ramp Controls */}
      <div className="transport-section">
        <div className="control-block">
          <div className="control-label">
            <span>BPM ({pct}%)</span>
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
              style={{ width: 96 }}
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

        {/* BPM Ramp */}
        <div className="control-block">
          <span className="control-label">Rampa de BPM</span>
          <div className="bpm-row">
            <button
              type="button"
              className={`btn btn-sm${ramp.enabled ? ' btn-active' : ''}`}
              disabled={disabled}
              onClick={() => onRampChange({ ...ramp, enabled: !ramp.enabled })}
              title="Incrementa o BPM automaticamente a cada volta do loop"
            >
              {ramp.enabled ? 'Rampa ON' : 'Rampa'}
            </button>
            {ramp.enabled && (
              <>
                <span style={{ fontSize: 11 }}>+</span>
                <input
                  type="number"
                  className="bpm-input"
                  style={{ width: 44 }}
                  min={1}
                  max={30}
                  value={ramp.stepBpm}
                  onChange={(e) =>
                    onRampChange({ ...ramp, stepBpm: Math.max(1, Number(e.target.value) || 1) })
                  }
                  title="Incremento por volta"
                  aria-label="Incremento de BPM por volta"
                />
                <span style={{ fontSize: 11 }}>→</span>
                <input
                  type="number"
                  className="bpm-input"
                  style={{ width: 52 }}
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

      {/* Count-in & Loop Controls */}
      <div className="transport-section">
        <button
          type="button"
          className={`btn btn-sm${countIn ? ' btn-active' : ''}`}
          disabled={disabled}
          onClick={() => onCountInChange(!countIn)}
          title="Contagem inicial de 1 compasso antes de começar"
        >
          1-2-3-4
        </button>

        <button
          type="button"
          className={`btn btn-sm${loop.enabled ? ' btn-active' : ''}`}
          disabled={disabled}
          onClick={() => onLoopChange({ ...loop, enabled: !loop.enabled })}
          title="Repetir compassos em loop"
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
          {/* Bass Channel */}
          <div className="mixer-channel">
            <span className="mixer-channel-name">Baixo</span>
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
              aria-label="Volume do Baixo"
            />
            <button
              type="button"
              className={`btn btn-sm${mixer.muteBass ? ' btn-muted' : ''}`}
              onClick={() => onMixerChange({ ...mixer, muteBass: !mixer.muteBass })}
              title="Mutar / Desmutar Baixo (toque junto!)"
            >
              {mixer.muteBass ? 'Mudo' : 'M'}
            </button>
          </div>

          {/* Comp / Harmony Channel */}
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

          {/* Drums / Rhythm Channel */}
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

        <span className="soundfont-status" title="Estado dos timbres de áudio">
          {snapshot.soundfontStatus === 'ready'
            ? 'SF Ready'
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
