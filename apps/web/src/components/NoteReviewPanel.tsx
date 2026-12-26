import React, { useEffect, useRef, useState } from 'react';
import {
  findPositionsForPitch,
  linkOf,
  measureTicks,
  NOTE_STEPS,
  SIXTEENTH,
  splitCount,
  TICKS_PER_QUARTER,
  tiedStarts,
  toTicks,
  type EpartDocument,
  type LineNote,
  type NoteEdit,
  type NoteStep,
  type StringName,
} from '@epart/core';
import type { NoteReview, Span } from '../hooks/useNoteReview';
import { noteName } from '../library';
import { shortcutEdit } from '../review-shortcuts';
import { Icon } from './Icon';
import { Popover } from './Popover';

export interface NoteReviewPanelProps {
  document: EpartDocument;
  review: NoteReview;
  onGoTo: (tick: number) => void;
  /** Repeats the measures of what is selected. */
  onListen: () => void;
  onClose: () => void;
}

const STEP_LABELS: Record<NoteStep, string> = {
  sixteenth: 'Semicolcheia',
  eighth: 'Colcheia',
  quarter: 'Semínima',
  triplet: 'Tercina de colcheia',
};

const SPLITS: ReadonlyArray<readonly [by: NoteStep, text: string]> = [
  ['sixteenth', 'Dividir em semicolcheias'],
  ['eighth', 'Dividir em colcheias'],
  ['quarter', 'Dividir em semínimas'],
  ['triplet', 'Dividir em tercinas'],
];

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
  const measureOf = ({ start }: Span) => Math.floor(start / measureTicks(doc.time)) + 1;
  if (rest) return `Pausa de ${lengthLabel(rest.length)} · compasso ${measureOf(rest)}`;
  if (notes.length === 0) return 'Clique em uma nota ou pausa da partitura';
  if (notes.length === 1) return `${pitchLabel(notes[0])} · compasso ${measureOf(notes[0])}`;
  const measures = notes.map(measureOf);
  const [from, to] = [Math.min(...measures), Math.max(...measures)];
  const where = from === to ? `compasso ${from}` : `compassos ${from} a ${to}`;
  return `${notes.length} notas · ${where}`;
}

function pitchLabel(note: LineNote): string {
  const names = note.tones.map(({ pitch }) => (pitch ? noteName(pitch) : 'Nota morta'));
  return names.join(' + ');
}

type Attack = Extract<NoteEdit, { type: 'technique' }>['technique'];

const ATTACKS: ReadonlyArray<readonly [text: string, title: string, attack: Attack]> = [
  ['Ligada', 'Soa a partir da nota anterior, só com a mão esquerda (hammer-on ou pull-off)', 'legato'],
  ['Slide', 'O dedo escorrega da nota anterior até esta', 'slide'],
  ['Slap', 'Batida na corda com o polegar', 'slap'],
  ['Pop', 'Corda puxada com o dedo', 'pop'],
];

function attackOf({ techniques }: LineNote): Attack {
  if (techniques.includes('S')) return 'slap';
  return techniques.includes('P') ? 'pop' : linkOf(techniques);
}

/** What the button that changes hammered notes for slid ones says; null when there are none. */
function swapLabel(notes: readonly LineNote[]): string | null {
  const links = new Set(notes.flatMap((note) => linkOf(note.techniques) ?? []));
  if (links.size === 0) return null;
  if (links.size > 1) return 'Trocar ligada e slide';
  return links.has('legato') ? 'Trocar para slide' : 'Trocar para ligada';
}

const placeLabel = (string: StringName, fret: number) => `Corda ${string}, casa ${fret}`;

/** Adds a note to be struck together with the ones selected. */
const AddTone: React.FC<{
  document: EpartDocument;
  notes: readonly LineNote[];
  disabled: boolean;
  onEdit: (edit: NoteEdit) => void;
}> = ({ document: doc, notes, disabled, onEdit }) => {
  const { strings, frets } = doc.instrumentProfile;
  const free = strings.filter(({ name }) =>
    notes.every((note) => note.tones.every((tone) => tone.position?.string !== name)),
  );
  const [picked, setPicked] = useState<StringName | null>(null);
  // The next string up is the usual choice
  const highest = Math.max(
    ...notes.flatMap((n) => n.tones.map((t) => strings.findIndex((s) => s.name === t.position?.string))),
  );
  const string =
    free.find(({ name }) => name === picked) ??
    free.find(({ name }) => strings.findIndex((s) => s.name === name) > highest) ??
    free[0];
  const [fret, setFret] = useState(String(notes[0].tones[0].position?.fret ?? 0));
  const isFret = /^\d+$/.test(fret) && Number(fret) <= frets;
  return (
    <div className="review-timing">
      <EditGroup
        label="Acima"
        disabled={disabled}
        buttons={[
          ['Oitava', 'Oitava acima da mais grave', { type: 'addTone', at: 'octave' }],
          ['5ª', 'Quinta acima da mais grave', { type: 'addTone', at: 'fifth' }],
          ['10ª', 'Décima acima da mais grave, maior ou menor conforme o acorde ou o tom', { type: 'addTone', at: 'tenth' }],
        ]}
        onEdit={onEdit}
      />
      {string && (
        <form
          className="review-group"
          onSubmit={(e) => {
            e.preventDefault();
            if (isFret) onEdit({ type: 'addTone', at: { string: string.name, fret: Number(fret) } });
          }}
        >
          <span>Lugar</span>
          <select
            className="field"
            aria-label="Corda da nota nova"
            value={string.name}
            disabled={disabled}
            onChange={(e) => setPicked(e.target.value as StringName)}
          >
            {free.map(({ name }) => (
              <option key={name} value={name}>
                Corda {name}
              </option>
            ))}
          </select>
          <input
            type="number"
            className="field number-field"
            aria-label="Casa da nota nova"
            min={0}
            max={frets}
            value={fret}
            disabled={disabled}
            onChange={(e) => setFret(e.target.value)}
          />
          <button type="submit" className="btn" disabled={disabled || !isFret}>
            Adicionar
          </button>
        </form>
      )}
    </div>
  );
};

/** Pitch and place of each of the notes struck together. */
const Tones: React.FC<{
  document: EpartDocument;
  note: LineNote;
  disabled: boolean;
  onEdit: (edit: NoteEdit) => void;
  /** Called with a list after something is picked in it. */
  onPicked: (select: HTMLSelectElement) => void;
}> = ({ document: doc, note, disabled, onEdit, onPicked }) => (
  <>
    {note.tones.map(({ pitch, midi, position }) => {
      if (!pitch || midi === undefined || !position) return null;
      const name = noteName(pitch);
      const on = position.string;
      const isFree = (string: StringName) =>
        string === on || !note.tones.some((t) => t.position?.string === string);
      return (
        <div key={on} className="review-group" role="group" aria-label={`Nota ${name}`}>
          <strong>{name}</strong>
          {([[-1, '−½', 'Meio tom abaixo'], [1, '+½', 'Meio tom acima']] as const).map(
            ([semitones, text, title]) => (
              <button
                key={text}
                type="button"
                className="btn btn-icon"
                disabled={disabled}
                title={title}
                aria-label={`${name}: ${title.toLowerCase()}`}
                onClick={() => onEdit({ type: 'pitch', semitones, on })}
              >
                {text}
              </button>
            ),
          )}
          <select
            className="field"
            aria-label={`Lugar de ${name}`}
            value={`${on}${position.fret}`}
            disabled={disabled}
            onChange={(e) => {
              const string = e.target.value[0] as StringName;
              onEdit({ type: 'place', string, fret: Number(e.target.value.slice(1)), on });
              onPicked(e.currentTarget);
            }}
          >
            {findPositionsForPitch(doc.instrument, midi)
              .filter((p) => isFree(p.string))
              .map((p) => (
                <option key={p.string} value={`${p.string}${p.fret}`}>
                  {placeLabel(p.string, p.fret)}
                </option>
              ))}
          </select>
          <button
            type="button"
            className="btn btn-quiet btn-icon"
            disabled={disabled}
            title="Tirar só esta nota"
            aria-label={`Tirar ${name}`}
            onClick={() => onEdit({ type: 'removeTone', string: on })}
          >
            <Icon name="close" size={14} />
          </button>
        </div>
      );
    })}
  </>
);

type EditButton = [text: string, title: string, edit: NoteEdit, isOn?: boolean];

interface EditButtonsProps {
  label: string;
  disabled: boolean;
  buttons: readonly EditButton[];
  onEdit: (edit: NoteEdit) => void;
}

/** Buttons joined in a single control. */
const EditButtons: React.FC<EditButtonsProps> = ({ label, disabled, buttons, onEdit }) => (
  <div className="review-joined" role="group" aria-label={label}>
    {buttons.map(([text, title, edit, isOn]) => (
      <button
        key={title}
        type="button"
        className={`btn btn-icon${isOn ? ' is-on' : ''}`}
        disabled={disabled}
        title={title}
        // A word is a name already; a sign needs one
        aria-label={isOn === undefined ? title : undefined}
        aria-pressed={isOn}
        onClick={() => onEdit(edit)}
      >
        {text}
      </button>
    ))}
  </div>
);

const EditGroup: React.FC<EditButtonsProps> = (props) => (
  <div className="review-group">
    <span>{props.label}</span>
    <EditButtons {...props} />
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
  const { step: by, setStep, measures, dropMeasures } = review;
  const panelRef = useRef<HTMLElement | null>(null);
  const edit = (change: NoteEdit) => void apply(change);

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
  const swap = swapLabel(notes);
  const isDead = notes.every((note) => note.kind === 'ghost');
  const isChord = !several && notes[0]?.tones.length > 1;
  const doubtful = notes.filter(({ start, length }) =>
    marks.some((mark) => mark >= start && mark < start + length),
  ).length;

  // A list keeps the focus after the mouse picks something, and would take the next arrow keys
  const byMouse = useRef(false);
  const letGo = (select: HTMLSelectElement) => {
    if (byMouse.current) select.blur();
  };

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.altKey || e.repeat || e.defaultPrevented) return;
      const target = e.target as HTMLElement | null;
      if (target?.closest('input, textarea, [contenteditable="true"]')) return;

      if (e.ctrlKey || e.metaKey) {
        if (e.shiftKey) return;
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
        } else if (key === 'z' && undo) {
          e.preventDefault();
          void undo();
        }
        return;
      }

      // These keys already do something in lists and in other panels, and Enter does in buttons
      if (target?.closest('select')) return;
      if (target?.closest('[role="dialog"]') && !panelRef.current?.contains(target)) return;
      if (e.key === 'Enter' && target?.closest('button, summary, a')) return;
      if (dropMeasures && e.shiftKey && (e.key === 'Delete' || e.key === 'Backspace')) {
        e.preventDefault();
        void dropMeasures();
        return;
      }
      if (rest && e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        void add();
        return;
      }
      const change = notes.length > 0 ? shortcutEdit(e.key, e.shiftKey, by) : null;
      if (!change || (change.type === 'pitch' && !canChangePitch)) return;
      if (change.type === 'swapLegato' && !swap) return;
      e.preventDefault();
      edit(change);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });

  const stepSelect = (
    <label className="review-group">
      <span>{rest ? 'Duração' : 'Passo'}</span>
      <select
        className="field"
        value={by}
        title={rest ? 'Duração da nota nova' : 'Quanto a nota, o início e o fim andam a cada clique, e onde uma nota arrastada pode cair'}
        onChange={(e) => {
          setStep(e.target.value as NoteStep);
          letGo(e.currentTarget);
        }}
      >
        {(Object.keys(NOTE_STEPS) as NoteStep[]).map((step) => (
          <option key={step} value={step}>
            {STEP_LABELS[step]}
          </option>
        ))}
      </select>
    </label>
  );

  const removeMenu = (
    <div className="review-remove">
      <Popover
        label="Apagar"
        title="Apagar"
        buttonClassName="btn btn-quiet"
        trigger={
          <>
            <Icon name="trash" />
            <Icon name="down" size={14} />
          </>
        }
      >
        {(close) => (
          <div className="menu-list">
            {notes.length > 0 && (
              <button
                type="button"
                className="menu-item"
                disabled={busy}
                onClick={() => {
                  close();
                  edit({ type: 'remove' });
                }}
              >
                {several ? `Apagar ${notes.length} notas` : 'Apagar nota'}
                <span className="menu-count">Delete</span>
              </button>
            )}
            <button
              type="button"
              className="menu-item is-danger"
              disabled={busy || !dropMeasures}
              title={
                dropMeasures
                  ? 'Tirar da música; os compassos seguintes vêm para o lugar'
                  : 'A música precisa ter pelo menos um compasso'
              }
              onClick={() => {
                close();
                void dropMeasures?.();
              }}
            >
              {measures.length > 1 ? `Apagar ${measures.length} compassos` : 'Apagar compasso'}
              <span className="menu-count">Shift + Delete</span>
            </button>
          </div>
        )}
      </Popover>
    </div>
  );

  return (
    <section
      ref={panelRef}
      className="panel-card review-panel"
      aria-label="Revisar notas"
      onPointerDown={() => (byMouse.current = true)}
      onKeyDown={() => (byMouse.current = false)}
      // A button clicked with the mouse does not take the focus, so Enter does not press it again
      onMouseDown={(e) => {
        if ((e.target as HTMLElement).closest('button')) e.preventDefault();
      }}
    >
      <div className="review-row">
        <div className="review-title">
          <strong>{selectionLabel(doc, review)}</strong>
          {doubtful > 0 && (
            <span className="review-doubt">
              {several ? `${doubtful} ${doubtful === 1 ? 'duvidosa' : 'duvidosas'}` : 'duvidosa'}
            </span>
          )}
        </div>
        {/* Before the others, so that they stay in place when it shows up */}
        {copied.length > 0 && (
          <button
            type="button"
            className="btn"
            disabled={busy || review.spans.length === 0}
            title="Clique na nota ou pausa onde a cópia deve começar e cole (Ctrl + V)"
            onClick={() => void paste()}
          >
            {copied.length === 1 ? 'Colar nota' : `Colar ${copied.length} notas`}
          </button>
        )}
        <button
          type="button"
          className="btn"
          disabled={review.spans.length === 0}
          title="Repetir o compasso do que está selecionado"
          onClick={onListen}
        >
          <Icon name="play" />
          Ouvir trecho
        </button>
        <button
          type="button"
          className="btn review-skip"
          disabled={nextMark === null}
          title={
            doubtful > 0
              ? 'Ir para a próxima dúvida sem confirmar esta'
              : 'Ir para a próxima nota marcada para conferir'
          }
          onClick={() => nextMark !== null && onGoTo(nextMark)}
        >
          {doubtful > 0 ? 'Pular' : 'Ir para a dúvida'}
          <Icon name="next" />
        </button>
        {rest ? (
          <button
            type="button"
            className="btn btn-primary"
            disabled={busy}
            title="Pôr uma nota no lugar da pausa (Enter)"
            onClick={() => void add()}
          >
            Adicionar nota
          </button>
        ) : (
          <button
            type="button"
            className="btn btn-primary"
            disabled={busy || notes.length === 0}
            title="Confirmar e ir para a próxima dúvida (Enter)"
            onClick={() => edit({ type: 'confirm' })}
          >
            <Icon name="check" />
            {several ? 'Estão certas' : 'Está certa'}
          </button>
        )}
        <span className="review-count">
          {marks.length === 0
            ? 'Nenhuma dúvida'
            : `${marks.length} ${marks.length === 1 ? 'dúvida' : 'dúvidas'}`}
        </span>
        <span className="review-divider" />
        <button
          type="button"
          className="btn btn-quiet btn-icon"
          disabled={!undo || busy}
          title="Desfazer (Ctrl + Z)"
          aria-label="Desfazer"
          onClick={() => void undo?.()}
        >
          <Icon name="undo" />
        </button>
        <button
          type="button"
          className="btn btn-quiet btn-icon"
          title="Fechar revisão"
          aria-label="Fechar revisão"
          onClick={onClose}
        >
          <Icon name="close" />
        </button>
      </div>

      {rest && (
        <div className="review-row review-tools">
          {stepSelect}
          {removeMenu}
        </div>
      )}
      {notes.length > 0 && (
        <div className="review-row review-tools">
          <div className="review-group" role="group" aria-label="Nota">
            <span>Nota</span>
            {isChord ? (
              <Tones document={doc} note={notes[0]} disabled={busy} onEdit={edit} onPicked={letGo} />
            ) : (
              <EditButtons
                label="Altura"
                disabled={busy || !canChangePitch}
                buttons={[
                  ['−8ª', 'Uma oitava abaixo (Shift + ↓)', { type: 'pitch', semitones: -12 }],
                  ['−½', 'Meio tom abaixo (↓)', { type: 'pitch', semitones: -1 }],
                  ['+½', 'Meio tom acima (↑)', { type: 'pitch', semitones: 1 }],
                  ['+8ª', 'Uma oitava acima (Shift + ↑)', { type: 'pitch', semitones: 12 }],
                ]}
                onEdit={edit}
              />
            )}
            {place && (
              <select
                className="field review-place"
                aria-label="Lugar"
                title="Trocar a corda e a casa sem mudar a altura"
                value={place}
                disabled={busy}
                onChange={(e) => {
                  edit({
                    type: 'place',
                    string: e.target.value[0] as StringName,
                    fret: Number(e.target.value.slice(1)),
                  });
                  letGo(e.currentTarget);
                }}
              >
                {places.map((p) => (
                  <option key={p.string} value={`${p.string}${p.fret}`}>
                    {placeLabel(p.string, p.fret)}
                  </option>
                ))}
              </select>
            )}
            {/* Several notes have no single place to show, but can all go to the next string */}
            {several && (
              <div className="review-group review-place">
                <span>Corda</span>
                <EditButtons
                  label="Corda"
                  disabled={busy || !canChangePitch}
                  buttons={[
                    ['Grave', 'Mesma altura na corda mais grave', { type: 'string', steps: -1 }],
                    ['Aguda', 'Mesma altura na corda mais aguda', { type: 'string', steps: 1 }],
                  ]}
                  onEdit={edit}
                />
              </div>
            )}
            {notes.every((note) => note.kind === 'note') && (
              <Popover
                label="Adicionar nota junto"
                title="Tocar outra nota ao mesmo tempo, em outra corda"
                align="start"
                trigger="+ Nota"
              >
                <AddTone document={doc} notes={notes} disabled={busy} onEdit={edit} />
              </Popover>
            )}
          </div>

          <div className="review-group" role="group" aria-label="Ritmo">
            <span>Ritmo</span>
            <select
              className="field"
              aria-label="Duração"
              title="Duração da nota, sem mudar onde ela começa"
              value={length}
              disabled={busy}
              onChange={(e) => {
                edit({ type: 'length', ticks: Number(e.target.value) });
                letGo(e.currentTarget);
              }}
            >
              {!LENGTHS.some(([quarters]) => toTicks(quarters) === length) && (
                <option value={length} disabled>
                  {length === 0 ? 'Diferentes' : lengthLabel(length)}
                </option>
              )}
              {LENGTHS.map(([quarters, name]) => (
                <option key={name} value={toTicks(quarters)}>
                  {name}
                </option>
              ))}
            </select>
            <Popover
              label="Ajustar o tempo"
              title="Mover a nota ou mudar onde ela começa e acaba"
              align="start"
              trigger={
                <>
                  Mover
                  <Icon name="down" size={14} />
                </>
              }
            >
              <div className="review-timing">
                {stepSelect}
                <EditGroup
                  label="Nota"
                  disabled={busy}
                  buttons={[
                    ['←', 'Levar a nota inteira para trás (←)', { type: 'move', steps: -1, by }],
                    ['→', 'Levar a nota inteira para a frente (→)', { type: 'move', steps: 1, by }],
                  ]}
                  onEdit={edit}
                />
                <EditGroup
                  label="Início"
                  disabled={busy}
                  buttons={[
                    ['←', 'Começar antes', { type: 'start', steps: -1, by }],
                    ['→', 'Começar depois', { type: 'start', steps: 1, by }],
                  ]}
                  onEdit={edit}
                />
                <EditGroup
                  label="Fim"
                  disabled={busy}
                  buttons={[
                    ['←', 'Acabar antes', { type: 'end', steps: -1, by }],
                    ['→', 'Acabar depois', { type: 'end', steps: 1, by }],
                  ]}
                  onEdit={edit}
                />
              </div>
            </Popover>
            <Popover
              label="Dividir e juntar"
              title="Dividir, juntar ou separar uma ligadura"
              align="start"
              trigger={
                <>
                  Dividir
                  <Icon name="down" size={14} />
                </>
              }
            >
              {(close) => (
                <div className="menu-list">
                  {(
                    [
                      [several ? 'Juntar em uma só' : 'Juntar à anterior', 'join', true],
                      ['Separar ligadura', 'untie', isTied],
                      ['Dividir ao meio', 'split', true],
                    ] as const
                  ).map(([text, type, enabled]) => (
                    <button
                      key={type}
                      type="button"
                      className="menu-item"
                      disabled={busy || !enabled}
                      title={
                        type !== 'untie'
                          ? undefined
                          : isTied
                            ? 'Tocar cada parte da ligadura como uma nota separada'
                            : 'Só para notas com ligadura'
                      }
                      onClick={() => {
                        close();
                        edit({ type });
                      }}
                    >
                      {text}
                    </button>
                  ))}
                  {SPLITS.map(([by, text]) => {
                    const count = notes.reduce((sum, note) => sum + splitCount(doc, note, by), 0);
                    const splits = count > notes.length;
                    return (
                      <button
                        key={by}
                        type="button"
                        className="menu-item"
                        disabled={busy || !splits}
                        title={
                          splits
                            ? 'Trocar por notas iguais a partir do início; se sobrar, a última fica mais curta'
                            : 'Não cabe mais de uma nota desta figura'
                        }
                        onClick={() => {
                          close();
                          edit({ type: 'split', by });
                        }}
                      >
                        {text}
                        {splits && <span className="menu-count">{count} notas</span>}
                      </button>
                    );
                  })}
                </div>
              )}
            </Popover>
          </div>

          <div className="review-group" role="group" aria-label="Técnica">
            <span>Técnica</span>
            <EditButtons
              label="Ataque"
              disabled={busy}
              buttons={ATTACKS.map(([text, title, attack]) => {
                const isOn = notes.every((note) => attackOf(note) === attack);
                return [text, title, { type: 'technique', technique: isOn ? null : attack }, isOn];
              })}
              onEdit={edit}
            />
            {/* Apart from the others, because a dead note can also be slapped or popped */}
            <EditButtons
              label="Som"
              disabled={busy}
              buttons={[
                ['Nota morta', 'Corda abafada, sem altura', { type: 'ghost', dead: !isDead }, isDead],
              ]}
              onEdit={edit}
            />
            {/* For a single note, the button of the other one does the same */}
            {several && swap && (
              <button
                type="button"
                className="btn btn-icon"
                disabled={busy}
                title={`${swap}: os dois soam parecidos, e nada mais muda (T)`}
                aria-label={swap}
                onClick={() => edit({ type: 'swapLegato' })}
              >
                <Icon name="swap" />
              </button>
            )}
          </div>
          {removeMenu}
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
