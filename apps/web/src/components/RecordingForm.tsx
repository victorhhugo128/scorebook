import React, { useEffect, useRef, useState } from 'react';
import { INSTRUMENT_LIST, parseTimeSignature, type InstrumentId } from '@epart/core';
import { firstSound, isValidBpm, mixDown } from '../recording-preview';
import { detectTempo, findAttacks } from '../recording-tempo';
import { leftOutNotice } from '../repertoire';
import { Icon } from './Icon';
import { RecordingPlayer } from './RecordingPlayer';

export interface RecordingFormProps {
  /** Called with the id of the song once it is in data/repertoire/, and what to know about it. */
  onCreated: (songId: string, notice: string | null) => void;
}

const BASSES = INSTRUMENT_LIST.filter(({ family }) => family === 'bass');
const FRETS: ReadonlyArray<readonly [range: string, label: string]> = [
  ['', 'Automática'],
  ['0-5', 'Casas 0–5'],
  ['4-9', 'Casas 4–9'],
  ['7-12', 'Casas 7–12'],
];
const TIMES = ['4/4', '3/4', '2/4', '5/4', '6/8', '12/8'];

interface Take {
  file: File;
  audio: AudioBuffer;
  samples: Float32Array;
  /** The BPM heard in it; null when there was no being sure. */
  detectedBpm: number | null;
}

/** Clicks fall on the figure the BPM counts: quarters, whatever the time signature. */
function quartersPerMeasure(time: string): number {
  return parseTimeSignature(time)?.quarterBeats ?? 4;
}

/** Form that sends a recording to the local transcriber and saves the song it hears. */
export const RecordingForm: React.FC<RecordingFormProps> = ({ onCreated }) => {
  const [ready, setReady] = useState<boolean | null>(null);
  const [take, setTake] = useState<Take | null>(null);
  const [typedTitle, setTypedTitle] = useState<string | null>(null);
  const title = typedTitle ?? take?.file.name.replace(/\.wav$/i, '') ?? '';
  const [artist, setArtist] = useState('');
  const [instrument, setInstrument] = useState<InstrumentId>('bass_4_eadg');
  const [time, setTime] = useState(TIMES[0]);
  const [frets, setFrets] = useState('');
  const [bpm, setBpm] = useState('');
  const [offset, setOffset] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const abortRef = useRef<AbortController | null>(null);
  /** The latest file chosen, because a long one may be read after the one that replaced it. */
  const chosenRef = useRef<File | null>(null);

  const checkReady = () =>
    fetch('/api/transcribe')
      .then((res) => res.json())
      .then((data: { ready: boolean }) => setReady(data.ready))
      .catch(() => setReady(false));
  useEffect(() => {
    void checkReady();
    return () => abortRef.current?.abort();
  }, []);

  const bpmValue = Number(bpm);
  const offsetValue = offset === '' ? Number.NaN : Number(offset);
  const validTempo = isValidBpm(bpmValue);
  const validOffset = offsetValue >= 0 && (!take || offsetValue < take.audio.duration);

  const chooseFile = async (file: File | undefined) => {
    if (!file) return;
    chosenRef.current = file;
    setError(null);
    setTake(null);
    const context = new AudioContext();
    try {
      const audio = await context.decodeAudioData(await file.arrayBuffer());
      if (chosenRef.current !== file) return;
      const channels = Array.from({ length: audio.numberOfChannels }, (_, i) => audio.getChannelData(i));
      const samples = mixDown(channels);
      const detectedBpm = detectTempo(findAttacks(samples, audio.sampleRate));
      setTake({ file, audio, samples, detectedBpm });
      setBpm(detectedBpm === null ? '' : String(detectedBpm));
      setOffset(firstSound(samples, audio.sampleRate).toFixed(2));
      setTypedTitle((prev) => prev || null);
    } catch {
      if (chosenRef.current !== file) return;
      setError('Não consegui ler este arquivo. Exporte a gravação em WAV e tente de novo.');
    } finally {
      void context.close();
    }
  };

  const transcribe = async () => {
    if (!take || busy) return;
    const abort = new AbortController();
    abortRef.current = abort;
    setBusy(true);
    setError(null);
    try {
      const params = new URLSearchParams({ title, artist, instrument, time, frets, bpm, offset });
      const res = await fetch(`/api/transcribe?${params}`, {
        method: 'POST',
        headers: { 'Content-Type': 'audio/wav' },
        body: take.file,
        signal: abort.signal,
      });
      const data = (await res.json()) as {
        ok: boolean;
        id?: string;
        tooLow?: number;
        tooHigh?: number;
        error?: string;
      };
      if (!data.ok || !data.id) {
        setError(data.error ?? 'Não foi possível transcrever a gravação.');
        return;
      }
      setTake(null);
      setTypedTitle(null);
      setBpm('');
      setOffset('');
      const { tooLow = 0, tooHigh = 0 } = data;
      onCreated(data.id, leftOutNotice({ title: title.trim(), instrument, tooLow, tooHigh }));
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
          O transcritor ainda não está instalado, ou a instalação não terminou. Com o Python 3.11 no
          computador, rode <code>npm run transcribe:setup</code> na pasta do projeto. Ele ocupa cerca
          de 500 MB.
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
      {/* The browser's own button is in its language and looks like no other here */}
      <label className={`file-picker${busy ? ' is-disabled' : ''}`}>
        <input
          type="file"
          accept=".wav,audio/wav"
          aria-label="Gravação em WAV"
          disabled={busy}
          onChange={(e) => void chooseFile(e.target.files?.[0])}
        />
        <span className="btn" aria-hidden="true">
          <Icon name="document" />
          {take ? 'Trocar arquivo' : 'Escolher gravação'}
        </span>
        <span className="file-picker-name">{take?.file.name ?? 'Um arquivo WAV'}</span>
      </label>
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
                onChange={(e) => setTypedTitle(e.target.value)}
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
              Região do braço
              <select
                className="field"
                value={frets}
                disabled={busy}
                title="Onde você toca a música; o resto só é usado quando a nota não existe ali"
                onChange={(e) => setFrets(e.target.value)}
              >
                {FRETS.map(([range, label]) => (
                  <option key={range} value={range}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <RecordingPlayer
            audio={take.audio}
            samples={take.samples}
            detectedBpm={take.detectedBpm}
            bpm={bpm}
            onBpmChange={setBpm}
            offset={offset}
            onOffsetChange={setOffset}
            beatsPerMeasure={quartersPerMeasure(time)}
            locked={busy}
          />
        </>
      )}
      <div className="study-generator-actions">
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
