import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  previewCopy,
  type EpartDocument,
  type MeasureChange,
  type MeasureCopy,
  type Part,
} from '@epart/core';
import { usePlaybackValue } from '../hooks/usePlaybackValue';
import {
  mapSegments,
  matchMeasures,
  otherParts,
  partColors,
  rangeLabel,
  suggestedNames,
  type MeasureRange,
} from '../parts';
import type { PlaybackStore } from '../playback-store';
import { Icon } from './Icon';
import { PartMenu, type PartPlace } from './PartMenu';
import { Popover } from './Popover';

/** What can be done with the notes of a part. */
export interface PartNotes {
  /** The part the review stays in. */
  reviewed: Part | null;
  onReview: (part: Part) => void;
  onSelect: (part: Part) => void;
  /** Updates measures of the other parts with the same name. */
  onApply: (copies: readonly MeasureCopy[]) => void;
  /** Keeps the part to be pasted elsewhere. */
  onCopy: (part: Part) => void;
  copied: {
    part: Part;
    /** Where it would go; null until a measure is chosen. */
    target: { range: MeasureRange; problem: string | null } | null;
    /** Where it would go from a measure on. */
    placeAt: (start: number) => { range: MeasureRange; problem: string | null };
    onPaste: (start: number) => void;
    onClear: () => void;
  } | null;
}

export interface PartsEditing {
  /** The stretch that can become a part, and the part that can be changed. */
  range: MeasureRange | null;
  part: Part | null;
  busy: boolean;
  error: string | null;
  /** Names a stretch, or takes its name away when it is null. */
  onMark: (range: MeasureRange, name: string | null) => void;
  /** Undefined when the notes of this piece cannot be edited. */
  notes?: PartNotes;
  /** Undefined when there is nothing to undo, or another panel already offers it. */
  onUndo?: () => void;
}

export interface PartsBarProps {
  document: EpartDocument;
  parts: readonly Part[];
  playback: PlaybackStore;
  /** The part being repeated, if the loop is exactly one. */
  loop: MeasureRange | null;
  /** The loop cannot change now. */
  locked: boolean;
  onPick: (range: MeasureRange) => void;
  onPlayFrom: (measure: number) => void;
  /** Undefined where the file cannot be changed. */
  editing?: PartsEditing;
}

/** Brings what has just opened into view, as the bar may be at the bottom of the page. */
function useInView<T extends HTMLElement>(): React.RefObject<T> {
  const ref = useRef<T>(null);
  useEffect(() => {
    // What it returns, a promise in newer browsers, must not become the cleanup of the effect
    ref.current?.scrollIntoView({ block: 'nearest' });
    // The choice of the menu that led here is gone, and the focus with it
    if (document.activeElement === document.body) {
      ref.current?.querySelector<HTMLElement>('button:enabled, input:enabled')?.focus();
    }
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

/** What changes in each of the other parts with the same name, to choose from. */
const CopyForm: React.FC<{
  document: EpartDocument;
  part: Part;
  others: readonly Part[];
  disabled: boolean;
  onCopy: (copies: readonly MeasureCopy[]) => void;
}> = ({ document: doc, part, others, disabled, onCopy }) => {
  const ref = useInView<HTMLDivElement>();
  const [skipped, setSkipped] = useState<ReadonlySet<number>>(new Set());
  const changes = useMemo(
    () => previewCopy(doc, others.flatMap((other) => matchMeasures(part, other))),
    [doc, others, part],
  );
  const chosen = changes.filter(({ to }) => !skipped.has(to));
  const doubts = doc.measures
    .slice(part.start, part.end + 1)
    .reduce((sum, { review }) => sum + (review?.length ?? 0), 0);

  const toggle = (measures: readonly number[], on: boolean) =>
    setSkipped((prev) => {
      const next = new Set(prev);
      for (const measure of measures) {
        if (on) next.delete(measure);
        else next.add(measure);
      }
      return next;
    });

  const measureButtons = (label: string, list: readonly MeasureChange[]) =>
    list.length > 0 && (
      <div className="part-options" role="group" aria-label={label}>
        <span>{label}</span>
        {list.map(({ to, from, kind, before, after }) => (
          <button
            key={to}
            type="button"
            className={`btn btn-icon${skipped.has(to) ? '' : ' is-on'}`}
            aria-pressed={!skipped.has(to)}
            aria-label={`Compasso ${to + 1}`}
            disabled={disabled}
            title={
              kind === 'notes'
                ? `Agora: ${before}\nComo no ${from + 1}: ${after}`
                : `As mesmas notas do compasso ${from + 1}`
            }
            onClick={() => toggle([to], skipped.has(to))}
          >
            {to + 1}
          </button>
        ))}
      </div>
    );

  return (
    <div className="part-copy" ref={ref}>
      <p>
        Copiar as notas dos compassos {rangeLabel(part)}. Desligue os que devem ficar como estão.
      </p>
      {doubts > 0 && (
        <p className="part-copy-warning">
          {doubts === 1
            ? 'Esta parte ainda tem 1 dúvida, que vai junto com as notas.'
            : `Esta parte ainda tem ${doubts} dúvidas, que vão junto com as notas.`}
        </p>
      )}
      {others.map((other) => {
        const own = changes.filter(({ to }) => to >= other.start && to <= other.end);
        const measures = own.map(({ to }) => to);
        const matched = matchMeasures(part, other).length;
        const length = other.end - other.start + 1;
        return (
          <div key={other.start} className="part-copy-target">
            <label className="part-copy-title">
              <input
                type="checkbox"
                checked={measures.some((to) => !skipped.has(to))}
                disabled={disabled || own.length === 0}
                onChange={(e) => toggle(measures, e.target.checked)}
              />
              <strong>Compassos {rangeLabel(other)}</strong>
              {own.length === 0 && <span>Já está igual</span>}
            </label>
            {matched < length && (
              <small>
                É mais longa: {matched === 1 ? 'só o primeiro compasso tem' : `só os ${matched} primeiros têm`}{' '}
                correspondente.
              </small>
            )}
            {matched < part.end - part.start + 1 && (
              <small>É mais curta: o fim da parte de origem fica de fora.</small>
            )}
            {measureButtons('Mudam', own.filter(({ kind }) => kind === 'notes'))}
            {measureButtons('Só saem dúvidas', own.filter(({ kind }) => kind === 'marks'))}
          </div>
        );
      })}
      <button
        type="button"
        className="btn btn-primary"
        disabled={disabled || chosen.length === 0}
        onClick={() => onCopy(chosen.map(({ from, to }) => ({ from, to })))}
      >
        {chosen.length === 1 ? 'Atualizar 1 compasso' : `Atualizar ${chosen.length} compassos`}
      </button>
    </div>
  );
};

type PartView = 'menu' | 'name' | 'copy';

interface PartActionsProps {
  document: EpartDocument;
  part: Part;
  parts: readonly Part[];
  /** The ones with the same name. */
  others: readonly Part[];
  locked: boolean;
  busy: boolean;
  notes?: PartNotes;
  /** Null when it is closed. */
  view: PartView | null;
  onViewChange: (view: PartView | null) => void;
  onMark: PartsEditing['onMark'];
}

/** What can be done with the chosen part, the same as in its menu on the map. */
const PartActions: React.FC<PartActionsProps> = ({
  document: doc,
  part,
  parts,
  others,
  locked,
  busy,
  notes,
  view,
  onViewChange,
  onMark,
}) => {
  const close = () => onViewChange(null);
  const isReviewed = notes?.reviewed === part;
  const action = (
    label: string,
    onSelect: () => void,
    { title, disabled = false }: { title?: string; disabled?: boolean } = {},
  ) => (
    <button type="button" className="menu-item" title={title} disabled={disabled} onClick={onSelect}>
      {label}
    </button>
  );
  const andClose = (run: () => void) => () => {
    close();
    run();
  };

  return (
    <Popover
      label={view === 'copy' ? 'Aplicar às outras partes de mesmo nome' : 'Ações da parte'}
      align="start"
      open={view !== null}
      onOpenChange={(open) => onViewChange(open ? 'menu' : null)}
      trigger={
        <>
          Ações da parte
          <Icon name="down" size={14} />
        </>
      }
    >
      {view === 'name' ? (
        <NameForm
          parts={parts}
          current={part.name}
          disabled={busy}
          onName={(name) => andClose(() => onMark(part, name))()}
        />
      ) : view === 'copy' && notes ? (
        <CopyForm
          document={doc}
          part={part}
          others={others}
          disabled={busy}
          onCopy={(copies) => andClose(() => notes.onApply(copies))()}
        />
      ) : (
        <div className="menu-list">
          {notes && (
            <>
              <button
                type="button"
                className="menu-item"
                aria-pressed={isReviewed}
                disabled={locked}
                title="Passar pelas dúvidas desta parte, sem ir para o resto da música"
                onClick={andClose(() => notes.onReview(part))}
              >
                Corrigir só esta parte
                {isReviewed && <Icon name="check" />}
              </button>
              {action('Selecionar notas', andClose(() => notes.onSelect(part)), {
                title: 'Selecionar todas as notas da parte em Corrigir notas',
                disabled: locked,
              })}
              {action('Copiar parte', andClose(() => notes.onCopy(part)), {
                title: 'Copiar as notas e o nome, para colar em outro lugar da música',
              })}
              {others.length > 0 &&
                action(
                  others.length === 1
                    ? `Aplicar à outra parte ${part.name}…`
                    : `Aplicar às outras ${others.length} partes ${part.name}…`,
                  () => onViewChange('copy'),
                  { title: 'Ver o que muda nas repetições antes de copiar as notas' },
                )}
            </>
          )}
          {action('Renomear…', () => onViewChange('name'), { disabled: busy })}
          {action('Desmarcar', andClose(() => onMark(part, null)), {
            title: 'Tirar o nome da parte; as notas ficam',
            disabled: busy,
          })}
        </div>
      )}
    </Popover>
  );
};

/** Map of the parts of the piece: a click repeats one, and the tools below name and update them. */
export const PartsBar: React.FC<PartsBarProps> = ({
  document: doc,
  parts,
  playback,
  loop,
  locked,
  onPick,
  onPlayFrom,
  editing,
}) => {
  const colors = useMemo(() => partColors(parts), [parts]);
  const segments = useMemo(() => mapSegments(parts, doc.measures.length), [parts, doc]);
  const current = usePlaybackValue(playback, ({ currentMeasureIndex: now }) =>
    segments.findIndex(({ start, end }) => now >= start && now <= end),
  );
  const { range = null, busy = false, notes } = editing ?? {};
  const [menu, setMenu] = useState<PartPlace | null>(null);
  const closeMenu = useCallback(() => setMenu(null), []);
  /** What is open about a part, by its first measure, whatever the tools are about. */
  const [panel, setPanel] = useState<{ start: number; view: PartView } | null>(null);
  const part = parts.find(({ start }) => start === panel?.start) ?? editing?.part ?? null;
  const copied = notes?.copied;
  const hasParts = parts.length > 0;

  // The keys of the button below; under review, the panel has its own
  const onUndo = editing?.onUndo;
  useEffect(() => {
    if (!onUndo || busy) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.key.toLowerCase() !== 'z') return;
      if (e.shiftKey || e.altKey || e.repeat || e.defaultPrevented) return;
      // Where there is text, these keys undo what was typed
      const typed = 'input:not([type="range"], [type="checkbox"]), textarea, [contenteditable="true"]';
      if ((e.target as Element | null)?.closest?.(typed)) return;
      e.preventDefault();
      onUndo();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onUndo, busy]);

  // The same list until something changes, or the preview would be done again at every render
  const others = useMemo(() => (part ? otherParts(parts, part) : []), [parts, part]);

  return (
    <section
      className={`panel-card parts-bar${hasParts || range ? ' is-following' : ''}`}
      aria-label="Partes da música"
    >
      {hasParts && (
        <div className="parts-map">
          {segments.map(({ part: segment, start, end }, index) => {
            const style = {
              flexGrow: end - start + 1,
              '--part-color': segment ? colors.get(segment.name) : undefined,
            } as React.CSSProperties;
            const openMenu = (x: number, y: number, byKeyboard = false) =>
              setMenu({ range: { start, end }, part: segment, x, y, byKeyboard });
            const onContextMenu = (e: React.MouseEvent) => {
              e.preventDefault();
              if (!locked) openMenu(e.clientX, e.clientY);
            };
            if (!segment) {
              return (
                <span
                  key={start}
                  className="parts-gap"
                  style={style}
                  onContextMenu={onContextMenu}
                />
              );
            }
            const isLoop = loop !== null && loop.start === start && loop.end === end;
            const isCurrent = index === current;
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
                onContextMenu={onContextMenu}
                onKeyDown={(e) => {
                  if (e.key !== 'ContextMenu' && !(e.key === 'F10' && e.shiftKey)) return;
                  e.preventDefault();
                  // Under review, the same keys are for the selected note
                  e.stopPropagation();
                  const { left, bottom } = e.currentTarget.getBoundingClientRect();
                  openMenu(left, bottom, true);
                }}
              >
                <strong>{segment.name}</strong>
                <small>{rangeLabel(segment)}</small>
              </button>
            );
          })}
        </div>
      )}
      {menu && (
        <PartMenu
          key={`${menu.x},${menu.y}`}
          place={menu}
          parts={parts}
          isLoop={loop?.start === menu.range.start && loop.end === menu.range.end}
          locked={locked}
          editing={editing}
          onPick={onPick}
          onPlayFrom={onPlayFrom}
          onApply={(chosen) => setPanel({ start: chosen.start, view: 'copy' })}
          onClose={closeMenu}
        />
      )}
      {editing && (range || part || editing.onUndo || !hasParts) && (
        <div className="parts-tools">
          {!range && !hasParts && (
            <span className="parts-hint">
              Para marcar uma parte, como A, B ou Refrão, escolha um trecho na partitura
            </span>
          )}
          {part && (
            <>
              <strong>
                {part.name} · {part.start === part.end ? 'compasso' : 'compassos'} {rangeLabel(part)}
              </strong>
              <PartActions
                key={part.start}
                document={doc}
                part={part}
                parts={parts}
                others={others}
                locked={locked}
                busy={busy}
                notes={notes}
                view={panel?.start === part.start ? panel.view : null}
                onViewChange={(view) => setPanel(view && { start: part.start, view })}
                onMark={editing.onMark}
              />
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
              title="Desfazer a última mudança (Ctrl + Z)"
              onClick={editing.onUndo}
            >
              <Icon name="undo" />
              Desfazer
            </button>
          )}
        </div>
      )}
      {copied && (
        <div className="parts-tools">
          <strong>Parte {copied.part.name} copiada</strong>
          {copied.target && !copied.target.problem ? (
            <button
              type="button"
              className="btn btn-primary"
              disabled={busy}
              title={`Trocar as notas destes compassos pelas da parte e marcá-los como ${copied.part.name}`}
              onClick={() => copied.onPaste(copied.target!.range.start)}
            >
              Colar em {rangeLabel(copied.target.range)}
            </button>
          ) : (
            <span className="parts-hint">
              {copied.target?.problem ?? 'Clique no compasso onde ela deve começar'}
            </span>
          )}
          <button
            type="button"
            className="btn btn-quiet btn-icon"
            title="Esquecer a parte copiada"
            aria-label="Esquecer a parte copiada"
            onClick={copied.onClear}
          >
            <Icon name="close" />
          </button>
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
