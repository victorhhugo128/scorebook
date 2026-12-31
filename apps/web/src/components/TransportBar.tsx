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
import { usePlaybackValue } from '../hooks/usePlaybackValue';
import type { PlaybackStore } from '../playback-store';
import { Icon } from './Icon';
import { Popover } from './Popover';

export interface TransportBarProps {
  document: EpartDocument | null;
  playback: PlaybackStore;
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
  /** Undefined when the mixer is already as the study asks. */
  onMixerReset?: () => void;
  onPlay: () => void;
  onPause: () => void;
  onStop: () => void;
  /** Tempo and loop are in use by an assessment. */
  tempoLocked?: boolean;
  /** The assessment decides when to play; pausing is still allowed. */
  playLocked?: boolean;
  /** Shortcuts that only exist on the current page. */
  extraShortcuts?: ReadonlyArray<readonly [keys: string, action: string]>;
}

const COMP_LABEL: Record<string, string> = {
  rhodes: 'Rhodes',
  acoustic_guitar: 'Violão',
  none: 'Harmonia',
};

const TIME_SCALE_OPTIONS: Array<{ value: TimeScaleMultiplier; label: string; title: string }> = [
  { value: 0.5, label: '½×', title: 'Metade do tempo (tecla H)' },
  { value: 1, label: '1×', title: 'Tempo original' },
  { value: 2, label: '2×', title: 'Dobro do tempo (tecla D)' },
];

const RHYTHM_OPTIONS: Array<{ value: RhythmTrainingMode; label: string; short: string }> = [
  { value: 'normal', label: 'Bateria normal', short: '' },
  { value: 'backbeat_2_4', label: 'Clique nos tempos 2 e 4', short: 'Clique 2 e 4' },
  { value: 'gap_click', label: 'Um compasso mudo a cada quatro', short: 'Compasso mudo' },
];

const SHORTCUTS: ReadonlyArray<readonly [keys: string, action: string]> = [
  ['Espaço', 'Tocar ou pausar'],
  ['Shift + Espaço', 'Tocar sem contagem'],
  ['R', 'Parar e voltar ao início'],
  ['[  ]', 'BPM −5 / +5'],
  ['H', 'Metade do tempo'],
  ['D', 'Dobro do tempo'],
  ['C', 'Contagem inicial'],
  ['L', 'Loop'],
  ['M', 'Mutar o instrumento'],
];

const SOUND_STATUS: Record<PlaybackSnapshot['soundfontStatus'], string> = {
  idle: 'Os timbres carregam ao tocar',
  loading: 'Carregando timbres…',
  ready: 'Timbres carregados',
  fallback: 'Sem conexão: usando timbres sintetizados',
};

/** Where the music is: the measure and the pass, or the beat of the count-in. */
const Position: React.FC<{ playback: PlaybackStore; measureCount: number | null; loops: boolean }> = ({
  playback,
  measureCount,
  loops,
}) => {
  const isPlaying = usePlaybackValue(playback, (now) => now.status === 'playing');
  const countInBeat = usePlaybackValue(playback, (now) =>
    now.isCountingIn ? now.countInBeat : null,
  );
  const measureIndex = usePlaybackValue(playback, (now) => now.currentMeasureIndex);
  const pass = usePlaybackValue(playback, (now) => now.loopIteration);
  return (
    <span className="transport-position" aria-live={countInBeat !== null ? 'polite' : 'off'}>
      {countInBeat !== null ? (
        <strong>Contagem {countInBeat}</strong>
      ) : (
        measureCount !== null && (
          <>
            <strong>{measureIndex + 1}</strong> / {measureCount}
            {isPlaying && loops && pass > 1 ? ` · volta ${pass}` : ''}
          </>
        )
      )}
    </span>
  );
};

const SoundStatus: React.FC<{ playback: PlaybackStore }> = ({ playback }) => (
  <p className="settings-note">
    {SOUND_STATUS[usePlaybackValue(playback, (now) => now.soundfontStatus)]}
  </p>
);

export const TransportBar: React.FC<TransportBarProps> = ({
  document,
  playback,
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
  onMixerReset,
  onPlay,
  onPause,
  onStop,
  tempoLocked = false,
  playLocked = false,
  extraShortcuts = [],
}) => {
  const disabled = !document;
  const tempoDisabled = disabled || tempoLocked;
  const lockedTitle = tempoLocked ? 'Fixo durante a avaliação e o treino' : undefined;
  const defaultBpm = document?.tempo.default ?? 80;
  const minBpm = Math.max(30, Math.round(defaultBpm * 0.4));
  const maxBpm = Math.min(260, Math.max(document?.tempo.max ?? 160, Math.round(defaultBpm * 1.5)));
  const effectiveBpm = Math.round(bpm * timeScale);
  const status = usePlaybackValue(playback, (now) => now.status);
  const isPlaying = status === 'playing';

  const channels = [
    {
      name:
        document?.instrumentProfile.family === 'bass'
          ? 'Baixo'
          : (document?.instrumentProfile.label ?? 'Instrumento'),
      level: 'bass',
      mute: 'muteBass',
      available: true,
    },
    {
      name: document ? (COMP_LABEL[document.backing.comp] ?? 'Harmonia') : 'Harmonia',
      level: 'comp',
      mute: 'muteComp',
      available: document?.backing.comp !== 'none',
    },
    { name: 'Ritmo', level: 'drums', mute: 'muteDrums', available: true },
    ...(document?.recording
      ? [{ name: 'Gravação', level: 'recording', mute: 'muteRecording', available: true } as const]
      : []),
  ] as const;

  // What is switched on inside each panel, so nothing acts unseen
  const trainingSummary = [
    countIn && 'Contagem',
    timeScale !== 1 && TIME_SCALE_OPTIONS.find((o) => o.value === timeScale)?.label,
    ramp.enabled && `Rampa +${ramp.stepBpm}`,
    RHYTHM_OPTIONS.find((o) => o.value === rhythmMode)?.short,
  ]
    .filter(Boolean)
    .join(' · ');
  const mutedSummary = channels
    .filter((c) => c.available && mixer[c.mute])
    .map((c) => c.name)
    .join(' · ');

  const measureOptions = document?.measures.map((m) => (
    <option key={m.index} value={m.index}>
      {m.number}
    </option>
  ));

  return (
    <footer className="transport-bar" aria-label="Controles de reprodução">
      <div className="transport-section">
        <button
          type="button"
          className="btn btn-primary btn-play"
          disabled={disabled || (playLocked && !isPlaying)}
          onClick={isPlaying ? onPause : onPlay}
          title={isPlaying ? 'Pausar (Espaço)' : 'Tocar (Espaço; Shift + Espaço pula a contagem)'}
        >
          <Icon name={isPlaying ? 'pause' : 'play'} />
          {isPlaying ? 'Pausar' : 'Tocar'}
        </button>
        <button
          type="button"
          className="btn btn-icon"
          disabled={disabled || status === 'stopped'}
          onClick={onStop}
          title="Parar e voltar ao início (tecla R)"
        >
          <Icon name="stop" />
        </button>
        <Position
          playback={playback}
          measureCount={document?.measures.length ?? null}
          loops={loop.enabled}
        />
      </div>

      <div className="transport-section is-center">
        <div className="transport-group" title={lockedTitle}>
          <label className="transport-label" htmlFor="transport-bpm">
            BPM
          </label>
          <input
            type="range"
            className="range-slider"
            min={minBpm}
            max={maxBpm}
            value={Math.min(maxBpm, Math.max(minBpm, bpm))}
            disabled={tempoDisabled}
            onChange={(e) => onBpmChange(Number(e.target.value))}
            aria-label="Controle de BPM"
          />
          <input
            id="transport-bpm"
            type="number"
            className="field number-field"
            min={25}
            max={280}
            value={bpm}
            disabled={tempoDisabled}
            onChange={(e) => {
              const v = Number(e.target.value);
              if (Number.isFinite(v) && v >= 25 && v <= 280) onBpmChange(v);
            }}
          />
          {timeScale !== 1 && <span className="transport-label">soa a {effectiveBpm}</span>}
          {bpm !== defaultBpm && !tempoDisabled && (
            <button
              type="button"
              className="btn btn-quiet"
              onClick={() => onBpmChange(defaultBpm)}
              title={`Voltar para ${defaultBpm} BPM`}
            >
              {Math.round((bpm / defaultBpm) * 100)}%
              <Icon name="close" size={12} />
            </button>
          )}
        </div>

        <div className="transport-group" title={lockedTitle}>
          <button
            type="button"
            className={`btn${loop.enabled ? ' is-on' : ''}`}
            aria-pressed={loop.enabled}
            disabled={tempoDisabled}
            onClick={() => onLoopChange({ ...loop, enabled: !loop.enabled })}
            title="Repetir (tecla L)"
          >
            <Icon name="loop" />
            Loop
          </button>
          {loop.enabled && document && (
            <>
              <select
                className="field"
                value={loop.startMeasure}
                disabled={tempoLocked}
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
                {measureOptions}
              </select>
              <span className="transport-label">a</span>
              <select
                className="field"
                value={loop.endMeasure}
                disabled={tempoLocked}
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
                {measureOptions}
              </select>
            </>
          )}
        </div>
      </div>

      <div className="transport-section is-end">
        <Popover
          side="top"
          label="Ferramentas de treino"
          title="Contagem, subdivisão, rampa de BPM e ritmo"
          trigger={
            <>
              <Icon name="metronome" />
              Treino
              {trainingSummary && <span className="btn-summary">{trainingSummary}</span>}
            </>
          }
        >
          <div className="settings-list">
            <label className="settings-row">
              <span>
                Contagem inicial
                <small>Conta um compasso antes de tocar</small>
              </span>
              <input
                type="checkbox"
                checked={countIn}
                disabled={disabled}
                onChange={(e) => onCountInChange(e.target.checked)}
              />
            </label>

            <div className="settings-row">
              <span>
                Subdivisão
                <small>Metade ou dobro do tempo</small>
              </span>
              <div className="segmented-control" role="group" aria-label="Subdivisão">
                {TIME_SCALE_OPTIONS.map((opt) => (
                  <button
                    key={opt.value}
                    type="button"
                    disabled={tempoDisabled}
                    aria-pressed={timeScale === opt.value}
                    className={`segmented-btn${timeScale === opt.value ? ' active' : ''}`}
                    onClick={() => onTimeScaleChange(opt.value)}
                    title={opt.title}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            <label className="settings-row">
              <span>
                Rampa de BPM
                <small>Acelera a cada volta do loop</small>
              </span>
              <input
                type="checkbox"
                checked={ramp.enabled}
                disabled={disabled}
                onChange={(e) => onRampChange({ ...ramp, enabled: e.target.checked })}
              />
            </label>
            {ramp.enabled && (
              <div className="settings-row is-nested">
                <label>
                  Somar{' '}
                  <input
                    type="number"
                    className="field number-field"
                    min={1}
                    max={30}
                    value={ramp.stepBpm}
                    onChange={(e) =>
                      onRampChange({ ...ramp, stepBpm: Math.max(1, Number(e.target.value) || 1) })
                    }
                    aria-label="Incremento de BPM por volta"
                  />
                </label>
                <label>
                  até{' '}
                  <input
                    type="number"
                    className="field number-field"
                    min={40}
                    max={260}
                    value={ramp.targetBpm}
                    onChange={(e) =>
                      onRampChange({
                        ...ramp,
                        targetBpm: Math.max(40, Number(e.target.value) || defaultBpm),
                      })
                    }
                    aria-label="BPM alvo da rampa"
                  />{' '}
                  BPM
                </label>
              </div>
            )}

            <label className="settings-stack">
              Ritmo
              <select
                className="field"
                disabled={disabled}
                value={rhythmMode}
                onChange={(e) => onRhythmModeChange(e.target.value as RhythmTrainingMode)}
              >
                {RHYTHM_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </label>
          </div>
        </Popover>

        <Popover
          side="top"
          label="Mixer"
          title="Volume de cada instrumento"
          trigger={
            <>
              <Icon name="mixer" />
              Mixer
              {mutedSummary && <span className="btn-summary is-muted">Mudo: {mutedSummary}</span>}
            </>
          }
        >
          <div className="settings-list">
            {channels.map(({ name, level, mute, available }) => (
              <div key={level} className="mixer-channel">
                <span>{name}</span>
                <input
                  type="range"
                  className="range-slider"
                  min={0}
                  max={100}
                  value={Math.round(mixer[level] * 100)}
                  disabled={!available}
                  onChange={(e) =>
                    onMixerChange({ ...mixer, [level]: Number(e.target.value) / 100, [mute]: false })
                  }
                  aria-label={`Volume: ${name}`}
                />
                <button
                  type="button"
                  className={`btn${mixer[mute] ? ' is-on' : ''}`}
                  aria-pressed={mixer[mute]}
                  disabled={!available}
                  onClick={() => onMixerChange({ ...mixer, [mute]: !mixer[mute] })}
                  title={level === 'bass' ? `Mutar ${name} (tecla M)` : `Mutar ${name}`}
                >
                  Mudo
                </button>
              </div>
            ))}
            <button type="button" className="btn" disabled={!onMixerReset} onClick={onMixerReset}>
              Voltar ao padrão
            </button>
            <SoundStatus playback={playback} />
          </div>
        </Popover>

        <Popover
          side="top"
          label="Atalhos de teclado"
          title="Atalhos de teclado"
          buttonClassName="btn btn-quiet btn-icon"
          trigger={<Icon name="keyboard" />}
        >
          <dl className="shortcut-list">
            {[...SHORTCUTS, ...extraShortcuts].map(([keys, action]) => (
              <div key={keys}>
                <dt>
                  <kbd>{keys}</kbd>
                </dt>
                <dd>{action}</dd>
              </div>
            ))}
          </dl>
        </Popover>
      </div>
    </footer>
  );
};
