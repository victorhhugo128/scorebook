import React, { useState } from 'react';
import {
  MAX_BPM,
  MIN_BPM,
  type EpartDocument,
  type RhythmTrainingMode,
  type TimeScaleMultiplier,
} from '@epart/core';
import type {
  LoopConfig,
  MixerState,
  PlaybackSnapshot,
  RampConfig,
} from '../audio/AudioEngine';
import { soundingBpm } from '../audio/tempo';
import { usePlaybackValue } from '../hooks/usePlaybackValue';
import type { PlaybackStore } from '../playback-store';
import { Icon } from './Icon';
import { NumberField } from './NumberField';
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
  /** The ones that work on the current page, for the list of them. */
  shortcuts: ReadonlyArray<readonly [keys: string, action: string]>;
}

const COMP_LABEL: Record<string, string> = {
  rhodes: 'Rhodes',
  acoustic_guitar: 'Violão',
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
            {isPlaying && loops && pass > 1 && (
              <span key={pass} className="pass-count">{` · volta ${pass}`}</span>
            )}
          </>
        )
      )}
    </span>
  );
};

/** Goes around once each time the loop closes. */
const LoopIcon: React.FC<{ playback: PlaybackStore }> = ({ playback }) => {
  const pass = usePlaybackValue(playback, (now) =>
    now.status === 'playing' ? now.loopIteration : 1,
  );
  return (
    <span key={pass} className={`loop-icon${pass > 1 ? ' is-turning' : ''}`}>
      <Icon name="loop" />
    </span>
  );
};

interface LoopRangeProps {
  measures: EpartDocument['measures'];
  loop: LoopConfig;
  locked: boolean;
  onChange: (loop: LoopConfig) => void;
}

/** What is repeated. With the whole music there is nothing to read in the numbers, so they wait for a click. */
const LoopRange: React.FC<LoopRangeProps> = ({ measures, loop, locked, onChange }) => {
  const { startMeasure: start, endMeasure: end } = loop;
  const isWhole = start <= 0 && end >= measures.length - 1;
  const [isPicking, setIsPicking] = useState(false);

  if (isWhole && !isPicking) {
    return (
      <button
        type="button"
        className="btn btn-quiet"
        disabled={locked}
        title="Escolher os compassos do loop"
        onClick={() => setIsPicking(true)}
      >
        música toda
      </button>
    );
  }

  const field = (label: string, value: number, pick: (index: number) => Partial<LoopConfig>) => (
    <select
      className="field"
      // Takes the focus of the button that gave way to it
      autoFocus={isPicking && label === 'Compasso inicial do loop'}
      value={value}
      disabled={locked}
      onChange={(e) => onChange({ ...loop, ...pick(Number(e.target.value)) })}
      aria-label={label}
    >
      {measures.map(({ index, number }) => (
        <option key={index} value={index}>
          {number}
        </option>
      ))}
    </select>
  );
  return (
    <div
      className="transport-loop"
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) setIsPicking(false);
      }}
    >
      {field('Compasso inicial do loop', start, (index) => ({
        startMeasure: index,
        endMeasure: Math.max(index, end),
      }))}
      <span className="transport-label">a</span>
      {field('Compasso final do loop', end, (index) => ({
        startMeasure: Math.min(start, index),
        endMeasure: index,
      }))}
    </div>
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
  shortcuts,
}) => {
  const disabled = !document;
  const tempoDisabled = disabled || tempoLocked;
  const lockedTitle = tempoLocked ? 'Fixo durante a avaliação e o treino' : undefined;
  const defaultBpm = document?.tempo.default ?? 80;
  const minBpm = Math.max(MIN_BPM, Math.round(defaultBpm * 0.4));
  const maxBpm = Math.min(MAX_BPM, Math.max(document?.tempo.max ?? 160, Math.round(defaultBpm * 1.5)));
  const effectiveBpm = Math.round(soundingBpm(bpm, timeScale));
  const status = usePlaybackValue(playback, (now) => now.status);
  const isPlaying = status === 'playing';

  /** Only what this music has. */
  const channels = [
    {
      name:
        document?.instrumentProfile.family === 'bass'
          ? 'Baixo'
          : (document?.instrumentProfile.label ?? 'Instrumento'),
      level: 'bass',
      mute: 'muteBass',
    },
    ...(document && document.backing.comp !== 'none'
      ? [
          {
            name: COMP_LABEL[document.backing.comp] ?? 'Harmonia',
            level: 'comp',
            mute: 'muteComp',
          } as const,
        ]
      : []),
    { name: 'Ritmo', level: 'drums', mute: 'muteDrums' },
    ...(document?.recording
      ? [{ name: 'Gravação', level: 'recording', mute: 'muteRecording' } as const]
      : []),
  ] as const;

  // What is switched on inside each panel, so nothing acts unseen
  const trainingSummary = [
    countIn && 'Contagem',
    timeScale !== 1 && TIME_SCALE_OPTIONS.find((o) => o.value === timeScale)?.label,
    ramp.enabled && `Rampa +${ramp.stepBpm}`,
    RHYTHM_OPTIONS.find((o) => o.value === rhythmMode)?.short,
  ].filter(Boolean);
  const mutedSummary = channels
    .filter((c) => mixer[c.mute])
    .map((c) => c.name)
    .join(' · ');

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
          <NumberField
            id="transport-bpm"
            min={MIN_BPM}
            max={MAX_BPM}
            value={bpm}
            disabled={tempoDisabled}
            onChange={onBpmChange}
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
            <LoopIcon playback={playback} />
            Loop
          </button>
          {loop.enabled && document && (
            <LoopRange
              measures={document.measures}
              loop={loop}
              locked={tempoLocked}
              onChange={onLoopChange}
            />
          )}
        </div>
      </div>

      <div className="transport-section is-end">
        <Popover
          side="top"
          label="Andamento"
          title="Contagem, metade ou dobro do tempo, rampa de BPM e ritmo"
          trigger={
            <>
              <Icon name="metronome" />
              Andamento
              {trainingSummary.length > 0 && (
                <span className="btn-summary" data-count={trainingSummary.length}>
                  {trainingSummary.join(' · ')}
                </span>
              )}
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
                role="switch"
                checked={countIn}
                disabled={disabled}
                onChange={(e) => onCountInChange(e.target.checked)}
              />
            </label>

            <div className="settings-row">
              <span>
                Velocidade
                <small>Metade ou dobro do tempo</small>
              </span>
              <div className="segmented-control" role="group" aria-label="Velocidade">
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
                role="switch"
                checked={ramp.enabled}
                disabled={disabled}
                onChange={(e) => onRampChange({ ...ramp, enabled: e.target.checked })}
              />
            </label>
            {ramp.enabled && (
              <div className="settings-row is-nested">
                <label>
                  Somar{' '}
                  <NumberField
                    min={1}
                    max={30}
                    whole
                    value={ramp.stepBpm}
                    onChange={(stepBpm) => onRampChange({ ...ramp, stepBpm })}
                    aria-label="Incremento de BPM por volta"
                  />
                </label>
                <label>
                  até{' '}
                  <NumberField
                    min={40}
                    max={MAX_BPM}
                    whole
                    value={ramp.targetBpm}
                    onChange={(targetBpm) => onRampChange({ ...ramp, targetBpm })}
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
            {channels.map(({ name, level, mute }) => (
              <div key={level} className="mixer-channel">
                <span>{name}</span>
                <input
                  type="range"
                  className="range-slider"
                  min={0}
                  max={100}
                  value={Math.round(mixer[level] * 100)}
                  onChange={(e) =>
                    onMixerChange({ ...mixer, [level]: Number(e.target.value) / 100, [mute]: false })
                  }
                  aria-label={`Volume: ${name}`}
                />
                <button
                  type="button"
                  className={`btn${mixer[mute] ? ' is-on' : ''}`}
                  aria-pressed={mixer[mute]}
                  onClick={() => onMixerChange({ ...mixer, [mute]: !mixer[mute] })}
                  title={level === 'bass' ? `Mutar ${name} (tecla M)` : `Mutar ${name}`}
                >
                  Mudo
                </button>
              </div>
            ))}
            {onMixerReset && (
              <button type="button" className="btn" onClick={onMixerReset}>
                Voltar ao padrão
              </button>
            )}
            <SoundStatus playback={playback} />
          </div>
        </Popover>

        <Popover
          side="top"
          label="Atalhos de teclado"
          title="Atalhos de teclado"
          buttonClassName="btn btn-quiet btn-icon is-for-keyboard"
          trigger={<Icon name="keyboard" />}
        >
          <dl className="shortcut-list">
            {shortcuts.map(([keys, action]) => (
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
