import {
  MeasureEditError,
  replaceMeasures,
  validateEpartYaml,
  type ValidationIssue,
} from '@epart/core';
import { converseUntilValid, reviewValidation, splitReply, type SendMessage } from './study-generator';

export const MAX_HISTORY_TURNS = 12;
const MAX_TURN_CHARS = 4000;

export interface ChatTurn {
  role: 'user' | 'assistant';
  text: string;
}

/** Measures being edited, 0-based and inclusive. */
export interface MeasureRange {
  start: number;
  end: number;
}

export interface StudyEdit {
  /** What to tell the player. */
  reply: string;
  /** The whole study after the change; absent when the reply only answers a question. */
  yaml?: string;
}

export function buildEditSystemPrompt(guides: readonly string[]): string {
  return [
    'Você é professor de música e conversa com um aluno sobre um estudo no formato `.epart.yaml`.',
    'Responda em português do Brasil, em texto simples e sem títulos, com no máximo quatro frases.',
    'Se o aluno pedir uma mudança, diga o que mudou e inclua um único bloco ```yaml com o que for pedido em cada mensagem.',
    'Se for só uma dúvida, responda sem nenhum bloco de código.',
    'Mude apenas o necessário para atender ao pedido e preserve o resto como está.',
    'Os guias abaixo definem a sintaxe, a ergonomia e o vocabulário musical.',
    ...guides,
  ].join('\n\n');
}

function describeRange({ start, end }: MeasureRange): string {
  return start === end ? `o compasso ${start + 1}` : `os compassos ${start + 1} a ${end + 1}`;
}

export function buildEditRequest(yaml: string, request: string, range?: MeasureRange): string {
  const count = range ? range.end - range.start + 1 : 0;
  const scope = range
    ? `Altere somente ${describeRange(range)}. No bloco YAML, devolva só ${
        count === 1 ? 'esse compasso' : `esses ${count} compassos`
      }, como uma lista (\`- chord: ...\`), sem o resto do documento.`
    : 'No bloco YAML, devolva o documento completo.';
  return `Estudo atual:\n\`\`\`yaml\n${yaml.trim()}\n\`\`\`\n\n${scope}\n\nMensagem do aluno:\n${request}`;
}

/** Keeps the latest turns, alternating and starting with the player, as the API expects. */
export function sanitizeHistory(raw: unknown): ChatTurn[] {
  if (!Array.isArray(raw)) return [];
  const turns: ChatTurn[] = [];
  for (const item of raw as Array<Partial<ChatTurn> | null>) {
    const expected = turns.length % 2 === 0 ? 'user' : 'assistant';
    if (item?.role !== expected || typeof item.text !== 'string' || !item.text.trim()) return [];
    turns.push({ role: expected, text: item.text.slice(0, MAX_TURN_CHARS) });
  }
  return turns.length % 2 === 0 ? turns.slice(-MAX_HISTORY_TURNS) : [];
}

/** Answers a message about a study, applying the change it asks for when there is one. */
export async function editStudy(
  yaml: string,
  request: string,
  range: MeasureRange | undefined,
  send: SendMessage,
): Promise<StudyEdit> {
  let explanation: string | undefined;
  const isInRange = ({ measure }: ValidationIssue) =>
    !range || measure === undefined || (measure > range.start && measure <= range.end + 1);

  const { result } = await converseUntilValid<StudyEdit>(
    buildEditRequest(yaml, request, range),
    send,
    (raw) => {
      const { yaml: block, text } = splitReply(raw);
      if (!block) {
        return explanation === undefined
          ? { problems: [], warnings: [], result: { reply: text } }
          : { problems: ['- Faltou o bloco ```yaml.'], warnings: [] };
      }
      // Later replies talk about validator problems, which the player never saw
      explanation ??= text || 'Pronto, alterei o estudo.';

      let next = block;
      if (range) {
        try {
          next = replaceMeasures(yaml, range.start, range.end, block);
        } catch (error) {
          if (!(error instanceof MeasureEditError)) throw error;
          return { problems: [`- ${error.message}`], warnings: [] };
        }
      }
      const validation = validateEpartYaml(next);
      return reviewValidation(
        // Discomfort elsewhere in the study is not this edit's business
        { ...validation, warnings: validation.warnings.filter(isInRange) },
        { reply: explanation, yaml: next },
      );
    },
  );
  return result;
}
