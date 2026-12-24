import React, { useEffect, useRef, useState } from 'react';
import { INSTRUMENT_LIST, parseTimeSignature, type InstrumentId } from '@epart/core';
import { beatsBetween, firstSound, mixDown, peaksOf } from '../recording-preview';
import { detectTempo, findAttacks } from '../recording-tempo';
import { Icon } from './Icon';

export interface RecordingFormProps {
  /** Called with the id of the song once it is in data/repertoire/. */
  onCreated: (songId: string) => void;
}

const BASSES = INSTRUMENT_LIST.filter(({ family }) => family === 'bass');
const TIMES = ['4/4', '3/4', '2/4', '5/4', '6/8', '12/8'];
/** How much of the recording the preview shows and plays. */
const PREVIEW_SEC = 12;
const PEAKS = 300;

interface Take {
  file: File;
  audio: AudioBuffer;
  peaks: number[];
}

/** Clicks fall on the figure the BPM counts: quarters, whatever the time signature. */
function quartersPerMeasure(time: string): number {
  return parseTimeSignature(time)?.quarterBeats ?? 4;
}

/** Form that sends a recording to the local transcriber and saves the song it hears. */
export const RecordingForm: React.FC<RecordingFormProps> = ({ onCreated }) => {
  const [ready, setReady] = useState<boolean | null>(null);
  const [take, setTake] = useState<Take | null>(null);
  const [title, setTitle] = useState('');
  const [artist, setArtist] = useState('');
  const [instrument, setInstrument] = useState<InstrumentId>('bass_4_eadg');
  const [time, setTime] = useState(TIMES[0]);
  const [bpm, setBpm] = useState('');
  const [offset, setOffset] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [listening, setListening] = useState(false);
  const abortRef = useRef<AbortController | null>(null);
  const contextRef = useRef<AudioContext | null>(null);

  const checkReady = () =>
    fetch('/api/transcribe')
      .then((res) => res.json())
      .then((data: { ready: boolean }) => setReady(data.ready))
      .catch(() => setReady(false));
  const stopPreview = () => {
    void contextRef.current?.close();
    contextRef.current = null;
    setListening(false);
  };
  useEffect(() => {
    void checkReady();
    return () => {
      abortRef.current?.abort();
      void contextRef.current?.close();
    };
  }, []);

  const bpmValue = Number(bpm);
  const offsetValue = offset === '' ? Number.NaN : Number(offset);
  const validTempo = bpmValue >= 30 && bpmValue <= 280;
  const validOffset = offsetValue >= 0 && (!take || offsetValue < take.audio.duration);

  const chooseFile = async (file: File | undefined) => {
    if (!file) return;
    stopPreview();
    setError(null);
    setTake(null);
    const context = new AudioContext();
    try {
      const audio = await context.decodeAudioData(await file.arrayBuffer());
      const channels = Array.from({ length: audio.numberOfChannels }, (_, i) => audio.getChannelData(i));
      const samples = mixDown(channels);
      const detectedBpm = detectTempo(findAttacks(samples, audio.sampleRate));
      const shown = samples.subarray(0, PREVIEW_SEC * audio.sampleRate);
      setTake({ file, audio, peaks: peaksOf(shown, PEAKS) });
      setBpm(detectedBpm === null ? '' : String(detectedBpm));
      setOffset(firstSound(samples, audio.sampleRate).toFixed(2));
      setTitle((prev) => prev || file.name.replace(/\.wav$/i, ''));
    } catch {
      setError('Não consegui ler este arquivo. Exporte a gravação em WAV e tente de novo.');
    } finally {
      void context.close();
    }
  };

  const playPreview = () => {
    if (!take) return;
    const context = new AudioContext();
    contextRef.current = context;
    const from = context.currentTime + 0.1;
    const source = context.createBufferSource();
    source.buffer = take.audio;
    source.connect(context.destination);
    source.start(from, 0, PREVIEW_SEC);
    source.onended = () => contextRef.current === context && stopPreview();
    const grid = { bpm: bpmValue, offset: offsetValue, beatsPerMeasure: quartersPerMeasure(time) };
    for (const click of beatsBetween(grid, 0, PREVIEW_SEC)) {
      const tone = context.createOscillator();
      const level = context.createGain();
      tone.frequency.value = click.accent ? 1760 : 1175;
      level.gain.setValueAtTime(0.35, from + click.time);
      level.gain.exponentialRampToValueAtTime(0.001, from + click.time + 0.05);
      tone.connect(level).connect(context.destination);
      tone.start(from + click.time);
      tone.stop(from + click.time + 0.06);
    }
    setListening(true);
  };

  const transcribe = async () => {
    if (!take || busy) return;
    stopPreview();
    const abort = new AbortController();
    abortRef.current = abort;
    setBusy(true);
    setError(null);
    try {
      const params = new URLSearchParams({ title, artist, instrument, time, bpm, offset });
      const res = await fetch(`/api/transcribe?${params}`, {
        method: 'POST',
        headers: { 'Content-Type': 'audio/wav' },
        body: take.file,
        signal: abort.signal,
      });
      const data = (await res.json()) as { ok: boolean; id?: string; error?: string };
      if (!data.ok || !data.id) {
        setError(data.error ?? 'Não foi possível transcrever a gravação.');
        return;
      }
      setTake(null);
      setTitle('');
      setBpm('');
      setOffset('');
      onCreated(data.id);
    } catch {
      if (!abort.signal.aborted) setError('O servidor local não respondeu.');
    } finally {
      setBusy(false);
    }
  };

  if (ready === false) {
    return (
      <div className="study-generator">
        <p>
          O transcritor ainda não está instalado. Com o Python 3.11 no computador, rode{' '}
          <code>npm run transcribe:setup</code> na pasta do projeto. Ele ocupa cerca de 500 MB.
        </p>
        <div className="study-generator-actions">
          <button type="button" className="btn" onClick={() => void checkReady()}>
            <Icon name="refresh" />
            Já instalei
          </button>
        </div>
      </div>
    );
  }

  const shownSec = take ? Math.min(PREVIEW_SEC, take.audio.duration) : PREVIEW_SEC;
  return (
    <form
      className="study-generator"
      onSubmit={(e) => {
        e.preventDefault();
        void transcribe();
      }}
    >
      <p className="page-summary">
        Use uma gravação só do baixo, tocada com metrônomo. Ela não sai do seu computador.
      </p>
      <input
        type="file"
        accept=".wav,audio/wav"
        aria-label="Gravação em WAV"
        disabled={busy}
        onChange={(e) => void chooseFile(e.target.files?.[0])}
      />
      {take && (
        <>
          <div className="recording-fields">
            <label>
              Música
              <input
                className="field"
                required
                maxLength={200}
                value={title}
                disabled={busy}
                onChange={(e) => setTitle(e.target.value)}
              />
            </label>
            <label>
              Artista
              <input
                className="field"
                maxLength={200}
                value={artist}
                disabled={busy}
                onChange={(e) => setArtist(e.target.value)}
              />
            </label>
            <label>
              Escrever para
              <select
                className="field"
                value={instrument}
                disabled={busy}
                onChange={(e) => setInstrument(e.target.value as InstrumentId)}
              >
                {BASSES.map(({ id, label }) => (
                  <option key={id} value={id}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Compasso
              <select
                className="field"
                value={time}
                disabled={busy}
                onChange={(e) => setTime(e.target.value)}
              >
                {TIMES.map((option) => (
                  <option key={option}>{option}</option>
                ))}
              </select>
            </label>
            <label>
              BPM
              <input
                type="number"
                className="field"
                required
                min={30}
                max={280}
                step="any"
                value={bpm}
                disabled={busy}
                onChange={(e) => setBpm(e.target.value)}
              />
            </label>
            <label>
              Tempo 1 (segundos)
              <input
                type="number"
                className="field"
                required
                min={0}
                step="0.01"
                value={offset}
                disabled={busy}
                onChange={(e) => setOffset(e.target.value)}
              />
            </label>
          </div>

          <div
            className="recording-wave"
            title="Clique onde começa o primeiro tempo do primeiro compasso"
            onClick={(e) => {
              if (busy) return;
              const box = e.currentTarget.getBoundingClientRect();
              setOffset((((e.clientX - box.left) / box.width) * shownSec).toFixed(2));
            }}
          >
            <svg viewBox={`0 0 ${PEAKS} 100`} preserveAspectRatio="none" aria-hidden="true">
              <path
                d={take.peaks.map((v, i) => `M${i + 0.5} ${50 - v * 48}V${50 + v * 48 + 0.5}`).join('')}
              />
            </svg>
            {validOffset && offsetValue <= shownSec && (
              <span style={{ left: `${(offsetValue / shownSec) * 100}%` }} />
            )}
          </div>
          <small>
            A linha marca o tempo 1. Ouça com o clique: se ele andar junto com o baixo, o BPM e o
            início estão certos.
          </small>
        </>
      )}
      <div className="study-generator-actions">
        {take && (
          <button
            type="button"
            className="btn recording-preview"
            disabled={busy || !validTempo || !validOffset}
            onClick={listening ? stopPreview : playPreview}
          >
            <Icon name={listening ? 'stop' : 'play'} />
            {listening ? 'Parar' : 'Ouvir com o clique'}
          </button>
        )}
        {busy ? (
          <button type="button" className="btn" onClick={() => abortRef.current?.abort()}>
            Transcrevendo, leva cerca de um minuto… Cancelar
          </button>
        ) : (
          <button
            type="submit"
            className="btn btn-primary"
            disabled={!take || !title.trim() || !validTempo || !validOffset}
          >
            Transcrever
          </button>
        )}
      </div>
      {error && (
        <div className="inline-error" role="alert">
          {error}
        </div>
      )}
    </form>
  );
};
