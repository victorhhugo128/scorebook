import React, { useState } from 'react';
import { createPortal } from 'react-dom';
import type { Part } from '@epart/core';
import { otherParts, rangeLabel, suggestedNames, type MeasureRange } from '../parts';
import { ContextMenu, type MenuAction } from './ContextMenu';
import type { PartsEditing } from './PartsBar';

/** Where the menu was asked for on the map: a part, or what is between them. */
export interface PartPlace {
  range: MeasureRange;
  part: Part | null;
  x: number;
  y: number;
  byKeyboard?: boolean;
}

export interface PartMenuProps {
  place: PartPlace;
  parts: readonly Part[];
  /** It is what is being repeated. */
  isLoop: boolean;
  locked: boolean;
  editing?: PartsEditing;
  onPick: (range: MeasureRange) => void;
  onPlayFrom: (measure: number) => void;
  /** Shows what would change in the other parts with the same name. */
  onApply: (part: Part) => void;
  onClose: () => void;
}

/** What can be done with a part of the map, or with a stretch that has no name yet. */
export const PartMenu: React.FC<PartMenuProps> = ({
  place: { range, part, x, y, byKeyboard },
  parts,
  isLoop,
  locked,
  editing,
  onPick,
  onPlayFrom,
  onApply,
  onClose,
}) => {
  const [isNaming, setIsNaming] = useState(false);
  const notes = editing?.notes;
  const copied = notes?.copied;
  const disabled = locked || editing?.busy;
  const common = { x, y, byKeyboard, onClose };
  const where = `${range.start === range.end ? 'compasso' : 'compassos'} ${rangeLabel(range)}`;

  // Out of the bar, which stays under the player and the review
  const show = (label: string, groups: MenuAction[][]) =>
    createPortal(<ContextMenu {...common} label={label} groups={groups} />, document.body);

  if (isNaming && editing) {
    const names = suggestedNames(parts)
      .filter((name) => name !== part?.name)
      .map(
        (name): MenuAction => ({
          label: name,
          disabled,
          onSelect: () => editing.onMark(range, name),
        }),
      );
    return show(part ? `Renomear ${part.name} para` : `Marcar ${rangeLabel(range)} como`, [names]);
  }

  const play: MenuAction[] = [
    {
      label: isLoop ? 'Repetir a música toda' : part ? 'Repetir esta parte' : 'Repetir este trecho',
      icon: 'loop',
      disabled,
      onSelect: () => onPick(range),
    },
    { label: 'Tocar daqui', icon: 'play', disabled, onSelect: () => onPlayFrom(range.start) },
  ];

  const review: MenuAction[] =
    part && notes
      ? [
          {
            label: 'Corrigir só esta parte',
            checked: notes.reviewed === part,
            disabled,
            onSelect: () => notes.onReview(part),
          },
          { label: 'Selecionar notas', disabled, onSelect: () => notes.onSelect(part) },
        ]
      : [];

  const copy: MenuAction[] = [];
  if (part && notes) copy.push({ label: 'Copiar parte', onSelect: () => notes.onCopy(part) });
  // Not over itself, nor where it already is
  if (copied && !(part?.name === copied.part.name)) {
    const target = copied.placeAt(range.start);
    copy.push({
      label: `Colar parte ${copied.part.name} em ${rangeLabel(target.range)}`,
      title: target.problem ?? 'Trocar as notas destes compassos pelas da parte copiada',
      disabled: disabled || target.problem !== null,
      onSelect: () => copied.onPaste(range.start),
    });
  }
  const others = part ? otherParts(parts, part).length : 0;
  if (part && notes && others > 0) {
    copy.push({
      label: others === 1 ? 'Aplicar à outra parte…' : `Aplicar às outras ${others} partes…`,
      title: 'Ver o que muda nas repetições antes de copiar as notas',
      disabled,
      onSelect: () => onApply(part),
    });
  }

  const name: MenuAction[] = editing
    ? [
        {
          label: part ? 'Renomear…' : `Marcar ${rangeLabel(range)} como parte…`,
          disabled,
          keepsOpen: true,
          onSelect: () => setIsNaming(true),
        },
      ]
    : [];
  if (editing && part) {
    name.push({
      label: 'Desmarcar',
      title: 'Tirar o nome da parte; as notas ficam',
      disabled,
      onSelect: () => editing.onMark(part, null),
    });
  }

  return show(part ? `${part.name} · ${where}` : `Sem nome · ${where}`, [play, review, copy, name]);
};
