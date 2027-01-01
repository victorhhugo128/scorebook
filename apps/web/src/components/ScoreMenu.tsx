import React, { useState } from 'react';
import type { EpartDocument, NoteEdit, Part } from '@epart/core';
import type { NoteReview } from '../hooks/useNoteReview';
import { rangeLabel, suggestedNames, type MeasureRange } from '../parts';
import { ATTACKS, attackOf, selectionLabel } from '../review-text';
import { ContextMenu, type MenuAction } from './ContextMenu';
import type { ScorePlace } from './ScoreView';

/** What the menu does with the parts of a study. */
export interface ScoreMenuParts {
  all: readonly Part[];
  /** The stretch that can become a part. */
  markable: MeasureRange | null;
  onMark: (range: MeasureRange, name: string) => void;
  /** The part of the measure, to be copied. Null when there is none, or it cannot be. */
  part: Part | null;
  onCopy: (part: Part) => void;
  /** A part that was copied and where it would go from here. */
  paste: { name: string; range: MeasureRange; problem: string | null } | null;
  onPaste: (start: number) => void;
}

export interface ScoreMenuProps {
  document: EpartDocument;
  place: ScorePlace;
  byKeyboard?: boolean;
  /** Undefined when the notes are not under review. */
  review?: { notes: NoteReview; onListen: () => void };
  /** The measures being repeated, when they are not the whole piece. */
  loop: MeasureRange | null;
  /** The music cannot be moved or changed now. */
  locked: boolean;
  /** Undefined where the music has no parts. */
  parts?: ScoreMenuParts;
  /** Undefined where chords cannot be compared. */
  compare?: {
    /** The chords of the measure. */
    chords: readonly string[];
    /** Why it cannot be done now. */
    problem: string | null;
    onSelect: (chord: number) => void;
  };
  onPlayFrom: (measure: number) => void;
  onToggleLoop: (measure: number) => void;
  onClose: () => void;
}

function noteActions(review: NoteReview, locked: boolean, onListen: () => void): MenuAction[][] {
  const { notes, rest, copied } = review;
  const disabled = locked || review.busy;
  const edit = (change: NoteEdit) => () => void review.apply(change);
  const listen: MenuAction = {
    label: 'Ouvir trecho',
    icon: 'play',
    disabled: locked,
    onSelect: onListen,
  };
  const paste: MenuAction[] =
    copied.length === 0
      ? []
      : [
          {
            label: copied.length === 1 ? 'Colar nota aqui' : `Colar ${copied.length} notas aqui`,
            hint: 'Ctrl + V',
            disabled,
            onSelect: () => void review.paste(),
          },
        ];
  if (rest) {
    return [
      [
        { label: 'Adicionar nota', hint: 'Enter', disabled, onSelect: () => void review.add() },
        listen,
      ],
      paste,
    ];
  }

  const several = notes.length > 1;
  const isDead = notes.every((note) => note.kind === 'ghost');
  return [
    [
      {
        label: several ? 'Estão certas' : 'Está certa',
        hint: 'Enter',
        disabled,
        onSelect: edit({ type: 'confirm' }),
      },
      listen,
    ],
    [
      ...ATTACKS.map(([label, title, attack]): MenuAction => {
        const checked = notes.every((note) => attackOf(note) === attack);
        const technique = checked ? null : attack;
        return { label, title, checked, disabled, onSelect: edit({ type: 'technique', technique }) };
      }),
      {
        label: 'Nota morta',
        title: 'Corda abafada, sem altura',
        checked: isDead,
        disabled,
        onSelect: edit({ type: 'ghost', dead: !isDead }),
      },
    ],
    [
      {
        label: several ? 'Juntar em uma só' : 'Juntar à anterior',
        disabled,
        onSelect: edit({ type: 'join' }),
      },
      { label: 'Dividir ao meio', disabled, onSelect: edit({ type: 'split' }) },
    ],
    [
      { label: 'Copiar', hint: 'Ctrl + C', onSelect: review.copy },
      ...paste,
      {
        label: several ? `Apagar ${notes.length} notas` : 'Apagar nota',
        hint: 'Delete',
        icon: 'trash',
        disabled,
        onSelect: edit({ type: 'remove' }),
      },
    ],
  ];
}

/** What can be done with the note, the rest or the measure under the pointer. */
export const ScoreMenu: React.FC<ScoreMenuProps> = ({
  document: doc,
  place: { measure, tick, x, y },
  byKeyboard,
  review,
  loop,
  locked,
  parts,
  compare,
  onPlayFrom,
  onToggleLoop,
  onClose,
}) => {
  const notes = review?.notes;
  /** The stretch being named, in a second list. */
  const [naming, setNaming] = useState<MeasureRange | null>(null);
  const common = { x, y, byKeyboard, onClose };

  if (naming && parts) {
    const names = suggestedNames(parts.all).map(
      (name): MenuAction => ({ label: name, onSelect: () => parts.onMark(naming, name) }),
    );
    return <ContextMenu {...common} label={`Marcar ${rangeLabel(naming)} como`} groups={[names]} />;
  }

  const paste = parts?.paste;
  const pasteAction: MenuAction[] = paste
    ? [
        {
          label: `Colar parte ${paste.name} em ${rangeLabel(paste.range)}`,
          title: paste.problem ?? 'Trocar as notas destes compassos pelas da parte copiada',
          disabled: locked || notes?.busy || paste.problem !== null,
          onSelect: () => parts.onPaste(paste.range.start),
        },
      ]
    : [];

  if (review && tick !== null && review.notes.spans.length > 0) {
    return (
      <ContextMenu
        {...common}
        label={selectionLabel(doc, review.notes)}
        groups={[...noteActions(review.notes, locked, review.onListen), pasteAction]}
      />
    );
  }

  const isOnlyThis = loop?.start === measure && loop.end === measure;
  const markable = parts?.markable;
  const part = parts?.part;
  const canMark = markable && measure >= markable.start && measure <= markable.end;
  const groups: MenuAction[][] = [
    [
      {
        label: 'Tocar daqui',
        icon: 'play',
        disabled: locked,
        onSelect: () => onPlayFrom(measure),
      },
      {
        label: isOnlyThis ? 'Repetir a música toda' : 'Repetir este compasso',
        icon: 'loop',
        disabled: locked,
        onSelect: () => onToggleLoop(measure),
      },
    ],
    (compare?.chords ?? []).map((symbol, index, all): MenuAction => {
      const which = all.indexOf(symbol) === all.lastIndexOf(symbol) ? '' : ` (${index + 1}º)`;
      return {
        label: `Comparar ${symbol}${which} com…`,
        title: compare?.problem ?? 'Ouvir a progressão com outro acorde neste lugar',
        disabled: locked || Boolean(compare?.problem),
        onSelect: () => compare?.onSelect(index),
      };
    }),
    [
      ...(canMark
        ? [
            {
              label: `Marcar ${rangeLabel(markable)} como parte…`,
              disabled: locked,
              keepsOpen: true,
              onSelect: () => setNaming(markable),
            },
          ]
        : []),
      ...(part ? [{ label: `Copiar parte ${part.name}`, onSelect: () => parts.onCopy(part) }] : []),
      ...pasteAction,
    ],
    notes
      ? [
          {
            label: 'Apagar compasso',
            icon: 'trash',
            title: 'Tirar da música; os compassos seguintes vêm para o lugar',
            danger: true,
            disabled: locked || notes.busy || !notes.dropMeasure,
            onSelect: () => void notes.dropMeasure?.(measure),
          },
        ]
      : [],
  ];
  return <ContextMenu {...common} label={`Compasso ${measure + 1}`} groups={groups} />;
};
