import type { NoteEdit, NoteStep } from '@epart/core';

/** What the list of shortcuts shows while notes are under review. */
export const REVIEW_SHORTCUTS: ReadonlyArray<readonly [keys: string, action: string]> = [
  ['Enter', 'Confirmar ou adicionar nota'],
  ['↑ / ↓', 'Meio tom acima ou abaixo'],
  ['Shift + ↑ / ↓', 'Uma oitava acima ou abaixo'],
  ['← / →', 'Mover a nota um passo'],
  ['Arrastar a nota', 'Levar para outro tempo (Esc cancela)'],
  ['T', 'Trocar ligada por slide, ou slide por ligada'],
  ['Delete', 'Apagar a nota'],
  ['Shift + Delete', 'Apagar o compasso inteiro'],
  ['Ctrl + C / V', 'Copiar e colar notas'],
  ['Ctrl + Z', 'Desfazer'],
  ['Ctrl + clique', 'Selecionar mais uma nota'],
  ['Shift + clique', 'Selecionar até a nota'],
  ['Botão direito ou Shift + F10', 'Menu da nota'],
];

/** What a key does to the notes under review; `by` is how far the arrows take them in time. */
export function shortcutEdit(key: string, shiftKey: boolean, by: NoteStep): NoteEdit | null {
  switch (key) {
    case 'ArrowUp':
      return { type: 'pitch', semitones: shiftKey ? 12 : 1 };
    case 'ArrowDown':
      return { type: 'pitch', semitones: shiftKey ? -12 : -1 };
  }
  if (shiftKey) return null;
  switch (key) {
    case 'ArrowLeft':
      return { type: 'move', steps: -1, by };
    case 'ArrowRight':
      return { type: 'move', steps: 1, by };
    case 'Enter':
      return { type: 'confirm' };
    case 't':
    case 'T':
      return { type: 'swapLegato' };
    case 'Delete':
    case 'Backspace':
      return { type: 'remove' };
    default:
      return null;
  }
}
