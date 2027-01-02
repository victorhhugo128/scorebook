import {
  EAR_MODE_LABELS,
  earChordNames,
  earNoteNames,
  getEarItem,
  maxEarLevel,
  type EarQuestion,
  type EarSkill,
} from '@epart/core';
import { LEVEL_ACCURACY, LEVEL_ANSWERS, type EarLevelProgress } from './ear-review';
import type { EarSessionMode, EarTimbre } from './ear-session';

export const toReview = (count: number) =>
  count === 1 ? '1 item para rever' : `${count} itens para rever`;

export const EAR_SKILL_INFO: Record<EarSkill, { title: string; description: string }> = {
  intervals: { title: 'Intervalos', description: 'A distância entre duas notas.' },
  degrees: { title: 'Graus no tom', description: 'O papel de uma nota depois de ouvir o tom.' },
  chords: { title: 'Acordes', description: 'O tipo do acorde, só pelo som.' },
  progressions: { title: 'Progressões', description: 'Quatro acordes, com o baixo em destaque.' },
  phrases: { title: 'Tirar de ouvido', description: 'Frases curtas, respondidas no instrumento.' },
  rhythm: { title: 'Ritmo', description: 'Um compasso, montado tempo a tempo.' },
};

export const EAR_TIMBRES: Record<EarTimbre, string> = {
  rhodes: 'Piano elétrico',
  piano: 'Piano',
  acoustic_guitar: 'Violão',
  guitar: 'Guitarra',
};

export const sessionTitle = (mode: EarSessionMode): string =>
  mode === 'mixed' ? 'Rodada do dia' : EAR_SKILL_INFO[mode].title;

export function questionPrompt(question: EarQuestion): string {
  switch (question.skill) {
    case 'intervals':
      return {
        up: 'Que intervalo é este, subindo?',
        down: 'Que intervalo é este, descendo?',
        both: 'Que intervalo soa, com as duas notas juntas?',
      }[question.direction];
    case 'degrees':
      return `Que grau do ${EAR_MODE_LABELS[question.mode]} soa depois da cadência?`;
    case 'chords':
      return 'Que tipo de acorde é este?';
    case 'progressions':
      return `Em ${EAR_MODE_LABELS[question.mode]}: a tônica soa sozinha, para dar o tom. Quais são os quatro acordes seguintes?`;
    case 'phrases':
      return question.answer.length === 1
        ? 'A primeira nota está marcada. Qual é a segunda?'
        : `A primeira nota está marcada. Quais são as ${question.answer.length} seguintes?`;
    case 'rhythm':
      return 'Depois de quatro cliques de contagem, soa um compasso. O que há em cada tempo?';
  }
}

/** What the button that leaves out the rest is called, where there is something to leave out. */
export function focusLabel({ skill }: EarQuestion): string | null {
  if (skill === 'degrees') return 'Só a nota';
  if (skill === 'progressions') return 'Só o baixo';
  if (skill === 'rhythm') return 'Sem a contagem';
  return null;
}

/** "3ª maior (C → E)" */
export function describeAnswer(question: EarQuestion, answer: readonly string[]): string {
  const { skill } = question;
  if (skill === 'progressions') {
    const labels = answer.map((id) => getEarItem(skill, id).label);
    return `${labels.join(' – ')} (${earChordNames(question, answer).join(' – ')})`;
  }
  if (skill === 'rhythm') return answer.map((id) => getEarItem(skill, id).label).join(' | ');
  const notes = earNoteNames(question, answer);
  if (skill === 'phrases') return notes.join(' → ');
  const { label } = getEarItem(skill, answer[0]);
  if (skill === 'degrees') return `${label} (${notes[1]}, em ${notes[0]})`;
  return `${label} (${notes.join(skill === 'chords' ? ' – ' : ' → ')})`;
}

export const percent = (right: number, asked: number): string =>
  asked > 0 ? `${Math.round((right / asked) * 100)}%` : '–';

/** The rule of the levels, the same for every exercise. */
export const LEVEL_RULE = `O nível sobe com ${Math.round(LEVEL_ACCURACY * 100)}% de acerto nas últimas ${LEVEL_ANSWERS} respostas.`;

/** What is left to go up from the level. */
export function levelHint(skill: EarSkill, { level, asked, right, missing }: EarLevelProgress): string {
  if (level >= maxEarLevel(skill)) return 'Último nível: agora é manter.';
  if (asked === 0) return 'Nenhuma resposta neste nível.';
  if (asked < LEVEL_ANSWERS) {
    return `${asked} de ${LEVEL_ANSWERS} respostas, ${percent(right, asked)} certas.`;
  }
  if (right / asked >= LEVEL_ACCURACY && missing.length > 0) {
    return `Falta acertar: ${missing.map((id) => getEarItem(skill, id).name).join(', ')}.`;
  }
  // Rounded up, it could look like the goal was already met
  return `${Math.floor((right * 100) / asked)}% de acerto nas últimas respostas.`;
}

/** Keys that pick each option, in the order they are shown. */
export const OPTION_KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '0', '-', '='];
