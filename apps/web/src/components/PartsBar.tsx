import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { EpartDocument, Part } from '@epart/core';
import {
  mapSegments,
  partColors,
  rangeLabel,
  suggestedNames,
  type MeasureRange,
} from '../parts';
import { Icon } from './Icon';
import { Popover } from './Popover';

export interface PartsEditing {
  /** The stretch that can become a part, and the part that can be changed. */
  range: MeasureRange | null;
  part: Part | null;
  busy: boolean;
  error: string | null;
  /** Names a stretch, or takes its name away when it is null. */
  onMark: (range: MeasureRange, name: string | null) => void;
  /** Undefined when there is nothing to undo, or another panel already offers it. */
  onUndo?: () => void;
}

export interface PartsBarProps {
  document: EpartDocument;
  parts: readonly Part[];
  activeMeasureIndex: number;
  /** The part being repeated, if the loop is exactly one. */
  loop: MeasureRange | null;
  /** The loop cannot change now. */
  locked: boolean;
  onPick: (part: Part) => void;
  /** Undefined where the file cannot be changed. */
  editing?: PartsEditing;
}

/** Brings what has just opened into view, as the bar may be at the bottom of the page. */
function useInView<T extends HTMLElement>(): React.RefObject<T> {
  const ref = useRef<T>(null);
  useEffect(() => {
    // What it returns, a promise in newer browsers, must not become the cleanup of the effect
    ref.current?.scrollIntoView({ block: 'nearest' });
  }, []);
  return ref;
}

/** Names to pick from, or to write. */
const NameForm: React.FC<{
  parts: readonly Part[];
  current?: string;
  disabled: boolean;
  onName: (name: string) => void;
}> = ({ parts, current = '', disabled, onName }) => {
  const [name, setName] = useState(current);
  const written = name.trim();
  const ref = useInView<HTMLFormElement>();
  return (
    <form
      ref={ref}
      className="part-name-form"
      onSubmit={(e) => {
        e.preventDefault();
        if (written) onName(written);
      }}
    >
      <div className="part-options">
        {suggestedNames(parts)
          .filter((option) => option !== current)
          .map((option) => (
            <button
              key={option}
              type="button"
              className="btn"
              disabled={disabled}
              onClick={() => onName(option)}
            >
              {option}
            </button>
          ))}
      </div>
      <div className="part-options">
        <input
          className="field"
          aria-label="Outro nome"
          placeholder="Outro nome"
          maxLength={24}
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
        <button type="submit" className="btn" disabled={disabled || !written || written === current}>
          Salvar
        </button>
      </div>
    </form>
  );
};

/** Map of the parts of the piece: a click repeats one, and the tools below name them. */
export const PartsBar: React.FC<PartsBarProps> = ({
  document: doc,
  parts,
  activeMeasureIndex,
  loop,
  locked,
  onPick,
  editing,
}) => {
  const colors = useMemo(() => partColors(parts), [parts]);
  const segments = useMemo(() => mapSegments(parts, doc.measures.length), [parts, doc]);
  const { range = null, part = null, busy = false } = editing ?? {};

  return (
    <section className="panel-card parts-bar" aria-label="Partes da música">
      {parts.length > 0 && (
        <div className="parts-map">
          {segments.map(({ part: segment, start, end }) => {
            const style = {
              flexGrow: end - start + 1,
              '--part-color': segment ? colors.get(segment.name) : undefined,
            } as React.CSSProperties;
            if (!segment) return <span key={start} className="parts-gap" style={style} />;
            const isLoop = loop !== null && loop.start === start && loop.end === end;
            const isCurrent = activeMeasureIndex >= start && activeMeasureIndex <= end;
            return (
              <button
                key={start}
                type="button"
                className={`parts-segment${isLoop ? ' is-loop' : ''}${isCurrent ? ' is-current' : ''}`}
                style={style}
                disabled={locked}
                aria-pressed={isLoop}
                aria-label={`Parte ${segment.name}, compassos ${rangeLabel(segment)}`}
                title={
                  isLoop
                    ? 'Voltar a repetir a música toda'
                    : `Repetir ${segment.name}, compassos ${rangeLabel(segment)}`
                }
                onClick={() => onPick(segment)}
              >
                <strong>{segment.name}</strong>
                <small>{rangeLabel(segment)}</small>
              </button>
            );
          })}
        </div>
      )}
      {editing && (
        <div className="parts-tools">
          {!range && !part && (
            <span className="parts-hint">
              {parts.length === 0
                ? 'Para marcar uma parte, como A, B ou Refrão, escolha um trecho na partitura'
                : 'Clique em uma parte para repetir, ou escolha um trecho na partitura para marcar outra'}
            </span>
          )}
          {part && (
            <>
              <strong>
                {part.name} · {part.start === part.end ? 'compasso' : 'compassos'} {rangeLabel(part)}
              </strong>
              <Popover
                key={`rename-${part.start}`}
                label="Renomear a parte"
                align="start"
                trigger={
                  <>
                    Renomear
                    <Icon name="down" size={14} />
                  </>
                }
              >
                {(close) => (
                  <NameForm
                    parts={parts}
                    current={part.name}
                    disabled={busy}
                    onName={(name) => {
                      close();
                      editing.onMark(part, name);
                    }}
                  />
                )}
              </Popover>
              <button
                type="button"
                className="btn btn-quiet"
                disabled={busy}
                title="Tirar o nome da parte; as notas ficam"
                onClick={() => editing.onMark(part, null)}
              >
                Desmarcar
              </button>
            </>
          )}
          {range && (
            <Popover
              key={`mark-${range.start}-${range.end}`}
              label="Marcar parte"
              title="Dar um nome a este trecho; nomes iguais são a mesma parte"
              align="start"
              trigger={
                <>
                  Marcar {rangeLabel(range)} como parte
                  <Icon name="down" size={14} />
                </>
              }
            >
              {(close) => (
                <NameForm
                  parts={parts}
                  disabled={busy}
                  onName={(name) => {
                    close();
                    editing.onMark(range, name);
                  }}
                />
              )}
            </Popover>
          )}
          {editing.onUndo && (
            <button
              type="button"
              className="btn btn-quiet parts-undo"
              disabled={busy}
              title="Desfazer a última mudança"
              onClick={editing.onUndo}
            >
              <Icon name="undo" />
              Desfazer
            </button>
          )}
        </div>
      )}
      {editing?.error && (
        <div className="inline-error" role="alert">
          {editing.error}
        </div>
      )}
    </section>
  );
};
