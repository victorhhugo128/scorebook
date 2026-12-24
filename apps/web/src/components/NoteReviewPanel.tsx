import React, { useEffect, useState } from 'react';
import {
  findPositionsForPitch,
  measureTicks,
  NOTE_STEPS,
  SIXTEENTH,
  TICKS_PER_QUARTER,
  tiedStarts,
  toTicks,
  type EpartDocument,
  type LineNote,
  type NoteEdit,
  type NoteStep,
  type StringName,
} from '@epart/core';
import type { NoteReview } from '../hooks/useNoteReview';
import { formatKey } from '../library';
import { Icon } from './Icon';

export interface NoteReviewPanelProps {
  document: EpartDocument;
  review: NoteReview;
  onGoTo: (tick: number) => void;
  /** Repeats the measures of what is selected. */
  onListen: () => void;
  onClose: () => void;
}

const STEP_LABELS: Record<NoteStep, string> = {
  sixteenth: 'Semicolcheia (¼ de tempo)',
  eighth: 'Colcheia (½ tempo)',
  quarter: 'Semínima (1 tempo)',
  triplet: 'Tercina de colcheia (⅓ de tempo)',
};

const LENGTHS: ReadonlyArray<readonly [quarters: number, name: string]> = [
  [1 / 4, 'Semicolcheia'],
  [1 / 2, 'Colcheia'],
  [3 / 4, 'Colcheia pontuada'],
  [1, 'Semínima'],
  [3 / 2, 'Semínima pontuada'],
  [2, 'Mínima'],
  [3, 'Mínima pontuada'],
  [4, 'Semibreve'],
  [1 / 3, 'Tercina de colcheia'],
  [2 / 3, 'Tercina de semínima'],
];

function lengthLabel(ticks: number): string {
  if (ticks === SIXTEENTH / 2) return '⅛ tempo';
  if (ticks % SIXTEENTH !== 0) {
    if (ticks % NOTE_STEPS.triplet === 0) {
      const whole = Math.floor(ticks / TICKS_PER_QUARTER);
      const part = ['', '⅓', '⅔'][(ticks % TICKS_PER_QUARTER) / NOTE_STEPS.triplet];
      return `${whole || ''}${part} ${whole ? 'tempos' : 'tempo'}`;
    }
    const quarters = (ticks / TICKS_PER_QUARTER).toFixed(2).replace('.', ',');
    return `${quarters} ${ticks > TICKS_PER_QUARTER ? 'tempos' : 'tempo'}`;
  }
  const whole = Math.floor(ticks / TICKS_PER_QUARTER);
  const part = ['', '¼', '½', '¾'][(ticks % TICKS_PER_QUARTER) / SIXTEENTH];
  return `${whole || ''}${part} ${ticks > TICKS_PER_QUARTER ? 'tempos' : 'tempo'}`;
}

function selectionLabel(doc: EpartDocument, { notes, rest }: NoteReview): string {
  if (rest) {
    const measure = Math.floor(rest.start / measureTicks(doc.time)) + 1;
    return `Compasso ${measure} · Pausa · ${lengthLabel(rest.length)}`;
  }
  if (notes.length === 0) return 'Clique em uma nota ou pausa da partitura';
  if (notes.length === 1) return noteLabel(doc, notes[0]);
  const measures = notes.map((note) => Math.floor(note.start / measureTicks(doc.time)) + 1);
  const [from, to] = [Math.min(...measures), Math.max(...measures)];
  const where = from === to ? `Compasso ${from}` : `Compassos ${from} a ${to}`;
  return `${notes.length} notas selecionadas · ${where}`;
}

function noteLabel(doc: EpartDocument, note: LineNote): string {
  const measure = Math.floor(note.start / measureTicks(doc.time)) + 1;
  // "Dó♯ maior" → "Dó♯"
  const names = note.tones.map(({ pitch }) =>
    pitch ? formatKey(pitch.replace(/-?\d+$/, '')).replace(' maior', '') : 'nota morta',
  );
  return [`Compasso ${measure}`, names.join(' + '), lengthLabel(note.length)].join(' · ');
}

const Pair: React.FC<{
  label: string;
  disabled: boolean;
  less: [text: string, title: string, edit: NoteEdit];
  more: [text: string, title: string, edit: NoteEdit];
  onEdit: (edit: NoteEdit) => void;
}> = ({ label, disabled, less, more, onEdit }) => (
  <div className="review-pair" role="group" aria-label={label}>
    <span>{label}</span>
    {[less, more].map(([text, title, edit]) => (
      <button
        key={title}
        type="button"
        className="btn btn-icon"
        disabled={disabled}
        title={title}
        aria-label={title}
        onClick={() => onEdit(edit)}
      >
        {text}
      </button>
    ))}
  </div>
);

/** Tools to check a transcription by ear and fix one note at a time. */
export const NoteReviewPanel: React.FC<NoteReviewPanelProps> = ({
  document: doc,
  review,
  onGoTo,
  onListen,
  onClose,
}) => {
  const { notes, rest, marks, busy, error, nextMark, apply, add, copied, copy, paste, undo } =
    review;
  const [by, setBy] = useState<NoteStep>('sixteenth');
  const edit = (change: NoteEdit) => void apply(change);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey || e.repeat) return;
      const target = e.target as HTMLElement | null;
      if (target?.closest('input, textarea, [contenteditable="true"]')) return;
      const key = e.key.toLowerCase();
      if (key === 'c' && notes.length > 0) {
        // Text selected on the page is what the player wants to copy, unless it is in the score
        const text = window.getSelection();
        const score = window.document.querySelector('.score-card');
        if (text && !text.isCollapsed && !score?.contains(text.anchorNode)) return;
        e.preventDefault();
        copy();
      } else if (key === 'v' && copied.length > 0) {
        e.preventDefault();
        void paste();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });

  const several = notes.length > 1;
  // Chords and dead notes keep their pitches
  const canChangePitch = notes.every((note) => note.kind === 'note' && note.tones.length === 1);
  const single = !several && canChangePitch ? notes[0]?.tones[0] : undefined;
  const places = single?.midi === undefined ? [] : findPositionsForPitch(doc.instrument, single.midi);
  const lengths = new Set(notes.map((note) => note.length));
  // Zero when the selected notes do not have the same length
  const length = lengths.size === 1 ? notes[0].length : 0;
  const isTied = notes.some((note) => tiedStarts(doc, note).length > 0);
  const place = single?.position && `${single.position.string}${single.position.fret}`;

  const stepSelect = (
    <label className="review-pair">
      Passo
      <select
        className="field"
        value={by}
        title={
          rest ? 'Duração da nota nova' : 'Quanto Mover, Início e Fim andam a cada clique'
        }
        onChange={(e) => setBy(e.target.value as NoteStep)}
      >
        {(Object.keys(NOTE_STEPS) as NoteStep[]).map((step) => (
          <option key={step} value={step}>
            {STEP_LABELS[step]}
          </option>
        ))}
      </select>
    </label>
  );

  return (
    <section className="panel-card review-panel" aria-label="Revisar notas">
      <div className="review-row">
        <p className="review-title">
          <strong>{selectionLabel(doc, review)}</strong>
          <small>
            {marks.length === 0
              ? 'Nenhuma nota marcada para conferir'
              : `${marks.length} ${marks.length === 1 ? 'nota marcada' : 'notas marcadas'} para conferir`}
          </small>
          {copied.length > 0 && (
            <small role="status">
              {copied.length === 1 ? '1 nota copiada' : `${copied.length} notas copiadas`}: clique
              onde {copied.length === 1 ? 'ela deve' : 'elas devem'} começar e use Ctrl + V
            </small>
          )}
        </p>
        <button type="button" className="btn" disabled={review.spans.length === 0} onClick={onListen}>
          <Icon name="play" />
          Ouvir trecho
        </button>
        <button
          type="button"
          className="btn"
          disabled={nextMark === null}
          onClick={() => nextMark !== null && onGoTo(nextMark)}
        >
          <Icon name="next" />
          Próxima dúvida
        </button>
        <button type="button" className="btn" disabled={!undo || busy} onClick={() => void undo?.()}>
          <Icon name="undo" />
          Desfazer
        </button>
        <button type="button" className="btn btn-quiet btn-icon" title="Fechar revisão" onClick={onClose}>
          <Icon name="close" />
        </button>
      </div>

      {rest && (
        <div className="review-row">
          <button
            type="button"
            className="btn btn-primary"
            disabled={busy}
            onClick={() => void add(by)}
          >
            Adicionar nota
          </button>
          {stepSelect}
        </div>
      )}
      {notes.length > 0 && (
        <div className="review-row">
          <button
            type="button"
            className="btn btn-primary"
            disabled={busy}
            onClick={() => edit({ type: 'confirm' })}
          >
            {several ? 'Estão certas' : 'Está certa'}
          </button>
          <button type="button" className="btn" disabled={busy} onClick={() => edit({ type: 'join' })}>
            {several ? 'Juntar em uma só' : 'Juntar à anterior'}
          </button>
          <button type="button" className="btn" disabled={busy} onClick={() => edit({ type: 'split' })}>
            Dividir
          </button>
          <button
            type="button"
            className="btn"
            disabled={busy || !isTied}
            title={
              isTied
                ? 'Tocar cada parte da ligadura como uma nota separada'
                : 'Só para notas com ligadura'
            }
            onClick={() => edit({ type: 'untie' })}
          >
            Separar ligadura
          </button>
          {stepSelect}
          <Pair
            label="Mover"
            disabled={busy}
            less={['←', 'Levar a nota inteira para trás', { type: 'move', steps: -1, by }]}
            more={['→', 'Levar a nota inteira para a frente', { type: 'move', steps: 1, by }]}
            onEdit={edit}
          />
          <Pair
            label="Início"
            disabled={busy}
            less={['←', 'Começar antes', { type: 'start', steps: -1, by }]}
            more={['→', 'Começar depois', { type: 'start', steps: 1, by }]}
            onEdit={edit}
          />
          <Pair
            label="Fim"
            disabled={busy}
            less={['←', 'Acabar antes', { type: 'end', steps: -1, by }]}
            more={['→', 'Acabar depois', { type: 'end', steps: 1, by }]}
            onEdit={edit}
          />
          <label className="review-pair">
            Duração
            <select
              className="field"
              value={length}
              disabled={busy}
              onChange={(e) => edit({ type: 'length', ticks: Number(e.target.value) })}
            >
              {!LENGTHS.some(([quarters]) => toTicks(quarters) === length) && (
                <option value={length} disabled>
                  {length === 0 ? 'Diferentes' : lengthLabel(length)}
                </option>
              )}
              {LENGTHS.map(([quarters, name]) => (
                <option key={name} value={toTicks(quarters)}>
                  {name} ({lengthLabel(toTicks(quarters))})
                </option>
              ))}
            </select>
          </label>
          <Pair
            label="Altura"
            disabled={busy || !canChangePitch}
            less={['−', 'Meio tom abaixo', { type: 'pitch', semitones: -1 }]}
            more={['+', 'Meio tom acima', { type: 'pitch', semitones: 1 }]}
            onEdit={edit}
          />
          <Pair
            label="Oitava"
            disabled={busy || !canChangePitch}
            less={['−', 'Uma oitava abaixo', { type: 'pitch', semitones: -12 }]}
            more={['+', 'Uma oitava acima', { type: 'pitch', semitones: 12 }]}
            onEdit={edit}
          />
          <Pair
            label="Corda"
            disabled={busy || !canChangePitch}
            less={['↓', 'Mesma altura na corda mais grave', { type: 'string', steps: -1 }]}
            more={['↑', 'Mesma altura na corda mais aguda', { type: 'string', steps: 1 }]}
            onEdit={edit}
          />
          {place && (
            <label className="review-pair">
              Lugar
              <select
                className="field"
                value={place}
                disabled={busy}
                onChange={(e) =>
                  edit({
                    type: 'place',
                    string: e.target.value[0] as StringName,
                    fret: Number(e.target.value.slice(1)),
                  })
                }
              >
                {places.map((p) => (
                  <option key={p.string} value={`${p.string}${p.fret}`}>
                    Corda {p.string}, casa {p.fret}
                  </option>
                ))}
              </select>
            </label>
          )}
          <button
            type="button"
            className="btn btn-quiet"
            disabled={busy}
            onClick={() => edit({ type: 'remove' })}
          >
            <Icon name="trash" />
            Apagar
          </button>
        </div>
      )}
      {error && (
        <div className="inline-error" role="alert">
          {error}
        </div>
      )}
    </section>
  );
};
