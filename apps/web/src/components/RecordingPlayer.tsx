import React, { useEffect, useMemo, useRef, useState } from 'react';
import { RecordingTransport, type RecordingLevels } from '../audio/RecordingTransport';
import {
  beatsBetween,
  formatClock,
  isValidBpm,
  MAX_BPM,
  MIN_BPM,
  moveView,
  peaksOf,
  usualPeak,
  zoomView,
  type BeatGrid,
  type WaveView,
} from '../recording-preview';
import { Icon } from './Icon';

export interface RecordingPlayerProps {
  audio: AudioBuffer;
  /** The sound of `audio`, with its channels as one. */
  samples: Float32Array;
  /** The BPM heard in the recording; null when there was no being sure. */
  detectedBpm: number | null;
  /** As typed, so that it may be empty or halfway. */
  bpm: string;
  onBpmChange: (bpm: string) => void;
  /** Where the first beat of the first measure is, in seconds, as typed. */
  offset: string;
  onOffsetChange: (offset: string) => void;
  beatsPerMeasure: number;
  /** The recording is being transcribed with these values, so they must not change. */
  locked: boolean;
}

const PEAKS_PER_SEC = 200;
const BARS = 400;
/** Seconds of the recording on the large wave at first. */
const FIRST_VIEW_SEC = 6;
/** A turn of the wheel by one notch, about 100 pixels, shows a quarter more or less. */
const ZOOM_PER_PIXEL = Math.log(1.25) / 100;
/** What browsers mean by a line, when the wheel counts lines. */
const LINE_PX = 33;
/** A hand that moves less than this meant to click, not to drag. */
const DRAG_PX = 4;
/** Beyond these, lines and numbers would run into each other. */
const MAX_BEAT_LINES = 100;
const MAX_NUMBERS = 26;

const TEMPO_FIXES = [
  { label: '½', title: 'Usar a metade do BPM', times: 0.5 },
  { label: '2×', title: 'Usar o dobro do BPM', times: 2 },
];

const CHANNELS = [
  { key: 'recording', label: 'Baixo' },
  { key: 'click', label: 'Clique' },
] as const;

/** Bars of a wave, in a box as wide as their number and 100 high. */
function wavePath(peaks: readonly number[], loud: number): string {
  return peaks
    .map((peak, i) => {
      const half = Math.max(0.5, Math.min(1, peak / (loud * 1.15 || 1)) * 48);
      return `M${i + 0.5} ${50 - half}V${50 + half}`;
    })
    .join('');
}

/** The loudest of each group of peaks, for `count` bars of `barSec` seconds, from bar `first` on. */
function barsFrom(peaks: readonly number[], first: number, barSec: number, count: number): number[] {
  const size = barSec * PEAKS_PER_SEC;
  return Array.from({ length: count }, (_, i) => {
    const begin = Math.floor((first + i) * size);
    const end = Math.max(begin + 1, Math.floor((first + i + 1) * size));
    let bar = 0;
    for (let k = begin; k < end; k++) bar = Math.max(bar, peaks[k] ?? 0);
    return bar;
  });
}

/** Whether it is on the screen; unlike `offsetParent`, this also holds in full screen. */
const isShown = (element: HTMLElement | null) => Boolean(element?.getClientRects().length);

const linesPath = (places: readonly number[]) => places.map((x) => `M${x} 0V100`).join('');

/** Plays a recording with a click, to check and correct its tempo and where it begins. */
export const RecordingPlayer: React.FC<RecordingPlayerProps> = ({
  audio,
  samples,
  detectedBpm,
  bpm,
  onBpmChange,
  offset,
  onOffsetChange,
  beatsPerMeasure,
  locked,
}) => {
  const { duration } = audio;
  const peaks = useMemo(
    () => peaksOf(samples, Math.max(1, Math.ceil(duration * PEAKS_PER_SEC))),
    [samples, duration],
  );
  const loud = useMemo(() => usualPeak(peaks), [peaks]);

  const [transport, setTransport] = useState<RecordingTransport | null>(null);
  const [playing, setPlaying] = useState(false);
  const [levels, setLevels] = useState<RecordingLevels>({ recording: 0.8, click: 0.5 });
  const [view, setView] = useState<WaveView>({ from: 0, length: Math.min(FIRST_VIEW_SEC, duration) });

  const rootRef = useRef<HTMLElement>(null);
  const waveRef = useRef<HTMLDivElement>(null);
  const headRef = useRef<HTMLSpanElement>(null);
  const clockRef = useRef<HTMLElement>(null);
  const sliderRef = useRef<HTMLInputElement>(null);
  const beatsRef = useRef<HTMLDivElement>(null);
  /** The view in which the music was last seen: only when it leaves that one is it followed. */
  const seenRef = useRef<WaveView | null>(null);
  /** The player asked for a place, which has to be shown wherever they were looking. */
  const bringRef = useRef(false);
  const dragRef = useRef<{ x: number; view: WaveView; moved: boolean } | null>(null);

  const { from: viewFrom, length: viewSec } = view;
  const bpmValue = Number(bpm);
  const offsetValue = offset === '' ? Number.NaN : Number(offset);
  const hasOffset = offsetValue >= 0 && offsetValue < duration;
  const grid = useMemo<BeatGrid | null>(
    () =>
      isValidBpm(bpmValue) && hasOffset
        ? { bpm: bpmValue, offset: offsetValue, beatsPerMeasure }
        : null,
    [bpmValue, offsetValue, hasOffset, beatsPerMeasure],
  );

  useEffect(() => {
    const created = new RecordingTransport(audio, loud);
    created.onPlayingChange = setPlaying;
    setTransport(created);
    return () => created.close();
  }, [audio, loud]);
  useEffect(() => transport?.setGrid(grid), [transport, grid]);
  useEffect(() => transport?.setLevels(levels), [transport, levels]);
  useEffect(() => {
    if (locked) transport?.pause();
  }, [transport, locked]);

  /** Puts everything that moves with the music in place, without drawing the page again. */
  const paint = () => {
    const place = transport?.position ?? 0;
    if (place >= viewFrom && place <= viewFrom + viewSec) {
      seenRef.current = view;
      bringRef.current = false;
    } else if (bringRef.current || seenRef.current === view) {
      setView((v) => moveView(v, place - v.length * 0.05, duration));
    }
    if (headRef.current) headRef.current.style.left = `${((place - viewFrom) / viewSec) * 100}%`;
    if (clockRef.current) clockRef.current.textContent = formatClock(place);
    if (sliderRef.current) {
      sliderRef.current.value = String(place);
      sliderRef.current.setAttribute('aria-valuetext', formatClock(Math.floor(place)));
    }
    const beat = grid && playing ? Math.floor(((place - grid.offset) * grid.bpm) / 60 + 1e-6) : -1;
    Array.from(beatsRef.current?.children ?? []).forEach((dot, i) =>
      dot.classList.toggle('is-on', beat >= 0 && beat % beatsPerMeasure === i),
    );
  };
  const paintRef = useRef(paint);
  useEffect(() => {
    paintRef.current = paint;
    paint();
  });

  useEffect(() => {
    if (!playing || !transport) return;
    let frame = 0;
    const loop = () => {
      // The page and the form are only hidden when the player goes elsewhere
      if (!isShown(rootRef.current)) return transport.pause();
      paintRef.current();
      frame = requestAnimationFrame(loop);
    };
    frame = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(frame);
  }, [playing, transport]);

  const seek = (place: number) => {
    bringRef.current = true;
    transport?.seek(place);
    paint();
  };
  const toggle = () => {
    if (playing) return transport?.pause();
    bringRef.current = true;
    transport?.play();
  };

  const [isFull, setIsFull] = useState(false);
  useEffect(() => {
    const onChange = () => setIsFull(document.fullscreenElement === rootRef.current);
    // The browser's back button would leave an empty screen behind
    const onLeave = () => {
      if (document.fullscreenElement === rootRef.current) void document.exitFullscreen();
    };
    document.addEventListener('fullscreenchange', onChange);
    window.addEventListener('hashchange', onLeave);
    return () => {
      document.removeEventListener('fullscreenchange', onChange);
      window.removeEventListener('hashchange', onLeave);
    };
  }, []);
  const toggleFull = () => {
    const change = isFull ? document.exitFullscreen() : rootRef.current?.requestFullscreen();
    // The browser may refuse; the player goes on as it was
    change?.catch(() => {});
  };

  // Space plays and pauses, as on the other pages, and F fills the screen
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.repeat || e.ctrlKey || e.metaKey || e.altKey || !isShown(rootRef.current)) return;
      const target = e.target as HTMLElement | null;
      if (target?.closest('input:not([type="range"]), textarea, select')) return;
      if (e.code === 'Space') {
        // It already activates these
        if (locked || target?.closest('button, summary, a')) return;
        e.preventDefault();
        toggle();
      } else if (e.key.toLowerCase() === 'f' && document.fullscreenEnabled) {
        e.preventDefault();
        toggleFull();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });

  const placeOf = (clientX: number) => {
    const box = waveRef.current!.getBoundingClientRect();
    const share = Math.min(1, Math.max(0, (clientX - box.left) / box.width));
    return viewFrom + share * viewSec;
  };
  const moveStart = (place: number) =>
    onOffsetChange(Math.min(duration - 0.01, Math.max(0, place)).toFixed(2));

  /** The buttons keep what is being heard in the same spot, or else the middle. */
  const zoomBy = (times: number) => {
    const spot = ((transport?.position ?? 0) - viewFrom) / viewSec;
    setView((v) => zoomView(v, times, spot >= 0 && spot <= 1 ? spot : 0.5, duration));
  };

  // Not through React, whose wheel events cannot keep the page from scrolling
  useEffect(() => {
    const wave = waveRef.current;
    if (!wave) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const box = wave.getBoundingClientRect();
      const unit = e.deltaMode === WheelEvent.DOM_DELTA_LINE ? LINE_PX : 1;
      // Sideways, as touchpads and Shift do, it walks along the recording
      const sideways = e.shiftKey ? e.deltaX || e.deltaY : e.deltaX;
      if (e.shiftKey || Math.abs(sideways) > Math.abs(e.deltaY)) {
        setView((v) => moveView(v, v.from + ((sideways * unit) / box.width) * v.length, duration));
        return;
      }
      const spot = (e.clientX - box.left) / box.width;
      const times = Math.exp(Math.max(-300, Math.min(300, e.deltaY * unit)) * ZOOM_PER_PIXEL);
      setView((v) => zoomView(v, times, spot, duration));
    };
    wave.addEventListener('wheel', onWheel, { passive: false });
    return () => wave.removeEventListener('wheel', onWheel);
  }, [duration]);

  const dragWave = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || !(e.buttons & 1)) return;
    const distance = e.clientX - drag.x;
    if (!drag.moved) {
      if (Math.abs(distance) < DRAG_PX) return;
      drag.moved = true;
      e.currentTarget.setPointerCapture(e.pointerId);
    }
    const { width } = e.currentTarget.getBoundingClientRect();
    const from = drag.view.from - (distance / width) * drag.view.length;
    setView((v) => moveView(v, from, duration));
  };

  const viewTo = viewFrom + viewSec;
  // Bars always begin at multiples of their length, or their heights would flicker during a drag
  const barSec = viewSec / BARS;
  const firstBar = Math.floor(viewFrom / barSec);
  const wave = useMemo(
    () => wavePath(barsFrom(peaks, firstBar, barSec, BARS + 1), loud),
    [peaks, loud, firstBar, barSec],
  );
  const overview = useMemo(
    () => wavePath(barsFrom(peaks, 0, duration / BARS, BARS), loud),
    [peaks, loud, duration],
  );
  const beats = grid ? beatsBetween(grid, viewFrom, viewTo) : [];
  const share = (time: number) => (time - viewFrom) / viewSec;
  const measures = beats.filter(({ accent }) => accent);
  const showsStart = hasOffset && offsetValue >= viewFrom && offsetValue <= viewTo;

  return (
    <section className="recording-player" aria-label="Player da gravação" ref={rootRef}>
      <div className="recording-player-bar">
        <button
          type="button"
          className="btn btn-primary recording-player-play"
          disabled={locked || !transport}
          onClick={toggle}
          aria-label={playing ? 'Pausar' : 'Tocar com o clique'}
          title={playing ? 'Pausar (Espaço)' : 'Tocar com o clique (Espaço)'}
        >
          <Icon name={playing ? 'pause' : 'play'} />
        </button>
        <button
          type="button"
          className="btn"
          disabled={locked || !hasOffset}
          onClick={() => seek(offsetValue)}
        >
          Ir ao tempo 1
        </button>
        <span className="recording-player-clock">
          <strong ref={clockRef}>0:00,0</strong> <small>/ {formatClock(duration)}</small>
        </span>
        <div className="recording-player-beats" ref={beatsRef} aria-hidden="true">
          {Array.from({ length: beatsPerMeasure }, (_, i) => (
            <span key={i} />
          ))}
        </div>
        {CHANNELS.map(({ key, label }) => (
          <label key={key} className="recording-player-field">
            {label}
            <input
              type="range"
              className="range-slider"
              aria-label={`Volume: ${label}`}
              min={0}
              max={100}
              value={Math.round(levels[key] * 100)}
              onChange={(e) => setLevels({ ...levels, [key]: Number(e.target.value) / 100 })}
            />
          </label>
        ))}
        <div className="recording-player-zoom">
          <small>Zoom</small>
          <button
            type="button"
            className="btn btn-icon"
            aria-label="Afastar"
            title="Afastar"
            disabled={zoomView(view, 2, 0, duration) === view}
            onClick={() => zoomBy(2)}
          >
            −
          </button>
          <button
            type="button"
            className="btn btn-icon"
            aria-label="Aproximar"
            title="Aproximar"
            disabled={zoomView(view, 0.5, 0, duration) === view}
            onClick={() => zoomBy(0.5)}
          >
            +
          </button>
          {document.fullscreenEnabled && (
            <button
              type="button"
              className="btn btn-icon"
              aria-label={isFull ? 'Sair da tela cheia' : 'Tela cheia'}
              title={isFull ? 'Sair da tela cheia (F ou Esc)' : 'Tela cheia (F)'}
              onClick={toggleFull}
            >
              <Icon name={isFull ? 'shrink' : 'expand'} />
            </button>
          )}
        </div>
      </div>

      <div
        className="recording-player-wave"
        ref={waveRef}
        title="Clique para ouvir a partir daqui, arraste para navegar e use a roda do mouse para o zoom"
        onPointerDown={(e) => {
          dragRef.current = e.button === 0 ? { x: e.clientX, view, moved: false } : null;
        }}
        onPointerMove={dragWave}
        onClick={(e) => {
          // The end of a drag is a click too
          if (!locked && !dragRef.current?.moved) seek(placeOf(e.clientX));
        }}
      >
        <svg viewBox="0 0 1 100" preserveAspectRatio="none" aria-hidden="true">
          {beats.length <= MAX_BEAT_LINES && (
            <path
              className="is-beat"
              d={linesPath(beats.filter((b) => !b.accent).map((b) => share(b.time)))}
            />
          )}
          {measures.length <= MAX_BEAT_LINES && (
            <path className="is-measure" d={linesPath(measures.map((b) => share(b.time)))} />
          )}
        </svg>
        <svg
          viewBox={`${viewFrom / barSec - firstBar} 0 ${BARS} 100`}
          preserveAspectRatio="none"
          aria-hidden="true"
        >
          <path d={wave} />
        </svg>
        {measures.length <= MAX_NUMBERS &&
          measures.map(({ index, time }) =>
            // The handle of the first beat already says 1
            index === 0 ? null : (
              <span
                key={index}
                className="recording-player-number"
                style={{ left: `${share(time) * 100}%` }}
              >
                {index / beatsPerMeasure + 1}
              </span>
            ),
          )}
        {showsStart && (
          <span
            className="recording-player-start"
            style={{ left: `${share(offsetValue) * 100}%` }}
            role="slider"
            tabIndex={locked ? -1 : 0}
            aria-label="Tempo 1"
            aria-disabled={locked}
            aria-valuemin={0}
            aria-valuemax={duration}
            aria-valuenow={offsetValue}
            aria-valuetext={`${offsetValue.toLocaleString('pt-BR')} segundos`}
            title="Arraste até o primeiro tempo do primeiro compasso, ou use as setas"
            onClick={(e) => e.stopPropagation()}
            onPointerDown={(e) => {
              e.stopPropagation();
              dragRef.current = null;
              if (!locked) e.currentTarget.setPointerCapture(e.pointerId);
            }}
            onPointerMove={(e) => {
              if (e.currentTarget.hasPointerCapture(e.pointerId)) moveStart(placeOf(e.clientX));
            }}
            onKeyDown={(e) => {
              const direction = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
              if (!direction || locked) return;
              e.preventDefault();
              moveStart(offsetValue + direction * (e.shiftKey ? 0.1 : 0.01));
            }}
          />
        )}
        <span className="recording-player-head" ref={headRef} />
      </div>

      <div className="recording-player-overview">
        <svg viewBox={`0 0 ${BARS} 100`} preserveAspectRatio="none" aria-hidden="true">
          <path d={overview} />
        </svg>
        <span
          className="recording-player-window"
          style={{ left: `${(viewFrom / duration) * 100}%`, width: `${(viewSec / duration) * 100}%` }}
        />
        <input
          ref={sliderRef}
          type="range"
          aria-label="Posição na gravação"
          title="A gravação inteira: clique ou arraste para pular"
          min={0}
          max={duration}
          step={0.1}
          defaultValue={0}
          disabled={locked}
          onInput={(e) => seek(Number(e.currentTarget.value))}
        />
      </div>

      <div className="recording-player-bar">
        <label className="recording-player-field">
          BPM
          <input
            type="number"
            className="field"
            required
            min={MIN_BPM}
            max={MAX_BPM}
            step="any"
            value={bpm}
            disabled={locked}
            onChange={(e) => onBpmChange(e.target.value)}
          />
        </label>
        {TEMPO_FIXES.map(({ label, title, times }) => (
          <button
            key={label}
            type="button"
            className="btn"
            title={title}
            aria-label={title}
            disabled={locked || !isValidBpm(bpmValue * times)}
            onClick={() => onBpmChange(String(bpmValue * times))}
          >
            {label}
          </button>
        ))}
        <label className="recording-player-field">
          Tempo 1 (segundos)
          <input
            type="number"
            className="field"
            required
            min={0}
            step="0.01"
            value={offset}
            disabled={locked}
            onChange={(e) => onOffsetChange(e.target.value)}
          />
        </label>
        <button
          type="button"
          className="btn"
          disabled={locked}
          title="Põe o tempo 1 onde a gravação está agora"
          onClick={() => moveStart(transport?.position ?? 0)}
        >
          Marcar tempo 1 aqui
        </button>
      </div>
      <p className="recording-player-hint">
        <small>
          {detectedBpm === null
            ? 'Não deu para ter certeza do BPM desta gravação. Digite o do metrônomo.'
            : `BPM detectado: ${detectedBpm.toLocaleString('pt-BR')}. Pode ser a metade ou o dobro do seu.`}{' '}
          O BPM e o início estão certos quando o clique anda junto com o baixo até o fim.
        </small>
      </p>
    </section>
  );
};
